// Turning a client's email into recorded promises, disputes and a drafted answer.
import type { Db, Query } from './db.ts';
import { readWithKeywords } from './ai/fallback.ts';
import { geminiReady, readWithGemini, writeWithGemini, type InvoiceContext } from './ai/gemini.ts';
import { check, draftIsSafe, type Analysis, type Reading } from './ai/validate.ts';
import { createAction } from './actions.ts';
import { longDate } from './dates.ts';
import { replyFromPoints } from './drafts.ts';
import { addReminder, removeReminder } from './google/calendar.ts';
import { money } from './money.ts';
import { cancelDrafts, loadInvoice, log, today, type Invoice, type Workspace } from './store.ts';

const context = (w: Workspace, inv: Invoice, on: string): InvoiceContext => ({
  agency: w.agency, client: inv.client, contact: inv.contact, number: inv.number, currency: inv.currency,
  due_on: inv.due_on, today: on, balance: inv.balance, items: inv.items.filter((i) => i.state !== 'credited'),
});

async function readEmail(w: Workspace, body: string, c: InvoiceContext): Promise<{ analysis: Analysis; by: string }> {
  if (geminiReady()) {
    try { return { analysis: await readWithGemini(body, c), by: 'gemini' }; }
    catch (e: any) { console.error('Gemini could not read the reply:', e.message); }
  }
  if (w.kind === 'demo') return { analysis: readWithKeywords(body, c), by: 'keywords' };
  // For real clients there is no guessing: without Gemini the owner reads it.
  return { by: 'nobody', analysis: { unclear: true, unclear_reason: 'Gemini was not available to read this reply', promises: [], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [] } };
}

export async function processReply(db: Db, w: Workspace, messageId: number) {
  const [msg] = await db.q('select * from messages where id = $1 and workspace = $2 and not processed', [messageId, w.id]);
  if (!msg) return;
  const before = await loadInvoice(db.q, w, msg.invoice_id);
  const c = context(w, before, msg.on_date);
  const { analysis, by } = await readEmail(w, msg.body, c); // slow call, so it stays outside the transaction

  const outcome = await db.tx(async (q) => {
    await q('select id from invoices where id = $1 for update', [msg.invoice_id]);
    const inv = await loadInvoice(q, w, msg.invoice_id);
    const { reading, problems } = check(analysis, msg.body, { balance: inv.balance, items: inv.items, today: msg.on_date });
    if (msg.from_email && msg.from_email !== inv.email.toLowerCase()) problems.push(`The reply came from a different address (${msg.from_email})`);
    const [done] = await q(`update messages set processed = true, analysis = $2, read_by = $3, problems = $4 where id = $1 and not processed returning id`,
      [msg.id, JSON.stringify(analysis), by, JSON.stringify(problems)]);
    if (!done) return null;
    await cancelDrafts(q, inv.id);

    let replaced: string[] = [];
    if (problems.length) {
      await q(`update invoices set hold = 'review' where id = $1 and hold is null`, [inv.id]);
      await log(q, w, inv.id, 'agent', `Asked the owner to review ${inv.client}'s reply`, problems.join('. '));
    } else {
      replaced = await apply(q, w, inv, msg.id, reading);
    }
    // The draft is saved together with the promise, so a crash can never lose one of them.
    const now = await loadInvoice(q, w, inv.id);
    const plan = planReply(now, problems.length ? null : reading);
    const actionId = plan && await createAction(q, w, {
      invoiceId: inv.id, kind: 'reply', messageId: msg.id, subject: `Re: ${msg.subject.replace(/^(re:\s*)+/i, '')}`,
      body: replyFromPoints({ ...now, agency: w.agency }, plan.points), reason: plan.why.join('. '), warning: problems.join('. ') || undefined,
    });
    return { inv: now, plan, actionId, replaced, trusted: !problems.length };
  });
  if (!outcome) return;

  await syncCalendar(db, w, outcome.inv, outcome.replaced);
  if (outcome.plan && outcome.actionId && outcome.trusted && geminiReady()) await improveDraft(db, outcome.actionId, msg.body, { ...c, balance: outcome.inv.balance }, outcome.plan);
}

async function apply(q: Query, w: Workspace, inv: Invoice, messageId: number, r: Reading): Promise<string[]> {
  const replaced: string[] = [];
  if (r.promises.length) {
    // A new promise replaces the old plan.
    const old = await q(`update promises set state = 'replaced' where invoice_id = $1 and state = 'active' returning calendar_event_id`, [inv.id]);
    replaced.push(...old.map((o) => o.calendar_event_id).filter(Boolean));
    for (const p of r.promises) {
      await q('insert into promises (invoice_id, message_id, amount_cents, due_on, quote) values ($1,$2,$3,$4,$5)', [inv.id, messageId, p.amount_cents, p.due_on, p.quote]);
      await log(q, w, inv.id, 'agent', `Recorded a promise of ${money(p.amount_cents, inv.currency)} for ${longDate(p.due_on)}`, `"${p.quote}"`);
    }
  }
  for (const d of r.disputes) {
    const lines = await q(`update invoice_items set state = 'disputed', dispute_note = $3 where invoice_id = $1 and position = any($2::int[]) and state = 'ok' returning *`, [inv.id, d.items, d.quote]);
    if (lines.length) {
      const sum = lines.reduce((n, l) => n + l.amount_cents, 0);
      await log(q, w, inv.id, 'agent', `Stopped chasing ${money(sum, inv.currency)} for ${lines.map((l) => l.description).join(', ')}`, `"${d.quote}"`);
    }
  }
  if (r.alreadyPaid) {
    await q(`update invoices set hold = 'claimed_paid' where id = $1`, [inv.id]);
    await log(q, w, inv.id, 'agent', `Paused reminders. ${inv.client} says this is paid`, `"${r.alreadyPaid}"`);
  }
  return replaced;
}

// Calendar problems must never lose a promise, so they are logged and the work continues.
export async function syncCalendar(db: Db, w: Workspace, inv: Invoice, removed: string[]) {
  if (w.kind !== 'live') return;
  try {
    for (const p of inv.promises.filter((x) => x.state === 'active' && !x.calendar_event_id)) {
      const id = await addReminder(db.q, w.id, {
        title: `${inv.client} should pay ${money(p.amount_cents, inv.currency)}`, notes: `Invoice ${inv.number}. They wrote: "${p.quote}"`, date: p.due_on,
      });
      await db.q('update promises set calendar_event_id = $2 where id = $1', [p.id, id]);
    }
    for (const id of removed) await removeReminder(db.q, w.id, id);
  } catch (e: any) {
    await log(db.q, w, inv.id, 'agent', 'Could not update Google Calendar', e.message);
  }
}

interface Plan { points: string[]; why: string[]; allowed: number[] }

// What the answer must say. Code writes these points, so the facts are always right.
function planReply(inv: Invoice, r: Reading | null): Plan | null {
  const points: string[] = [], why: string[] = [];
  const m = (n: number) => money(n, inv.currency);
  const allowed = [inv.total, inv.balance, inv.collectible, inv.disputed, ...inv.items.map((i) => i.amount_cents), ...(r?.promises.map((p) => p.amount_cents) ?? [])];

  if (!r) {
    return { allowed, points: ['I want to make sure I understand your message correctly, so I am looking into it and will come back to you shortly.'], why: ['This reply needs your judgement'] };
  }
  // A clear promise on its own needs no answer.
  if (r.promises.length && !r.disputes.length && !r.questions.length && !r.alreadyPaid) return null;
  for (const p of r.promises) points.push(`Thank you for confirming the payment of ${m(p.amount_cents)} on ${longDate(p.due_on)}.`);
  for (const d of r.disputes) {
    const lines = inv.items.filter((i) => d.items.includes(i.position));
    points.push(`We have paused ${lines.map((l) => `"${l.description}" (${m(l.amount_cents)})`).join(' and ')} while we check it. Could you tell us what does not look right?`);
    why.push('The client disputes part of the invoice');
  }
  if (r.alreadyPaid) {
    points.push('Thank you for letting us know about the payment. We are checking our account. Could you send the payment date and reference to help us find it?');
    why.push('The client says this is already paid');
  }
  if (r.questions.length) {
    points.push(`For reference, this invoice covers ${inv.items.map((i) => `${i.description} (${m(i.amount_cents)})`).join(', ')}. The unpaid balance is ${m(inv.balance)}.`);
    why.push('The client asked a question');
  }
  if (!points.length) { points.push('We have noted your message.'); why.push('The client wrote back'); }
  return { points, why: [...new Set(why)], allowed };
}

// Gemini may improve the wording. If its version breaks a rule, the plain draft stays.
async function improveDraft(db: Db, actionId: number, email: string, c: InvoiceContext, plan: Plan) {
  try {
    const draft = (await writeWithGemini(email, c, plan.points)).trim();
    if (draftIsSafe(draft, plan.allowed)) await db.q(`update actions set body = $2, drafted_by = 'gemini' where id = $1 and state = 'pending'`, [actionId, draft]);
  } catch (e: any) { console.error('Gemini could not draft a reply:', e.message); }
}

export async function addIncoming(q: Query, w: Workspace, inv: Invoice, m: { subject: string; body: string; from?: string; gmailId?: string; headerId?: string | null; on?: string }) {
  const [row] = await q(
    `insert into messages (workspace, invoice_id, direction, from_email, subject, body, on_date, gmail_id, header_id) values ($1,$2,'in',$3,$4,$5,$6,$7,$8)
     on conflict (workspace, gmail_id) do nothing returning id`,
    [w.id, inv.id, m.from ?? inv.email.toLowerCase(), m.subject, m.body, m.on ?? today(w), m.gmailId ?? null, m.headerId ?? null]);
  if (row) await log(q, w, inv.id, 'client', `${inv.contact} replied`);
  return row?.id as number | undefined;
}
