// Turning a client's email into recorded promises, plans, disputes and a drafted answer.
import type { Db, Query } from './db.ts';
import { readWithKeywords } from './ai/fallback.ts';
import { geminiReady, readWithGemini, writeWithGemini, type InvoiceContext } from './ai/gemini.ts';
import { check, draftIsSafe, plain, type Analysis, type Reading } from './ai/validate.ts';
import { createAction, sendAction } from './actions.ts';
import { longDate } from './dates.ts';
import { schedule } from './drafts.ts';
import { investigate, type Finding } from './evidence.ts';
import { addReminder, removeReminder } from './google/calendar.ts';
import { money } from './money.ts';
import { type Answer, writeAnswer } from './negotiate.ts';
import { styleFor } from './preferences.ts';
import { cancelDrafts, loadInvoice, log, today, type Invoice, type Workspace } from './store.ts';
import { saveTrace, type Step } from './trace.ts';

const openPlan = (inv: Invoice) => inv.plans.findLast((p) => p.state === 'offered');
const context = (w: Workspace, inv: Invoice, on: string, style: string[]): InvoiceContext => ({
  agency: w.agency, client: inv.client, contact: inv.contact, number: inv.number, currency: inv.currency, style,
  due_on: inv.due_on, today: on, balance: inv.balance, items: inv.items.filter((i) => i.state !== 'credited'),
  offer: openPlan(inv) ? schedule(openPlan(inv)!.instalments, inv.currency).replace(/\n/g, ', ') : null,
});

async function readEmail(w: Workspace, body: string, c: InvoiceContext): Promise<{ analysis: Analysis; by: string }> {
  if (geminiReady()) {
    try { return { analysis: await readWithGemini(body, c), by: 'gemini' }; }
    catch (e: any) { console.error('Gemini could not read the reply:', e.message); }
  }
  if (w.kind === 'demo') return { analysis: readWithKeywords(body, c), by: 'keywords' };
  // For real clients there is no guessing: without Gemini the owner reads it.
  return { by: 'nobody', analysis: { unclear: true, unclear_reason: 'Gemini was not available to read this reply', promises: [], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [], more_time: { asked: false, quote: '', instalments: 0, days: 0 }, accepts_offer: { accepted: false, quote: '' } } };
}
const READER: Record<string, string> = { gemini: 'Gemini', keywords: 'The backup reader', nobody: 'Nobody' };

export async function processReply(db: Db, w: Workspace, messageId: number) {
  const [msg] = await db.q('select * from messages where id = $1 and workspace = $2 and not processed', [messageId, w.id]);
  if (!msg) return;
  const before = await loadInvoice(db.q, w, msg.invoice_id);
  const c = context(w, before, msg.on_date, await styleFor(db.q, w, before.client_id));

  // The slow part, reading and looking for evidence, happens before anything is locked.
  const { analysis, by } = await readEmail(w, msg.body, c);
  const verify = (inv: Invoice) => {
    const r = check(analysis, msg.body, { balance: inv.balance, items: inv.items, today: msg.on_date, openOffer: Boolean(openPlan(inv)) });
    if (msg.from_email && msg.from_email !== inv.email.toLowerCase()) r.problems.push(`The reply came from a different address (${msg.from_email})`);
    const plan = openPlan(inv);
    if (r.reading.accepted && plan && plan.total_cents !== inv.collectible) r.problems.push('The balance changed after the plan was offered');
    return r;
  };
  const first = verify(before);
  const findings: Finding[] = [];
  if (!first.problems.length) {
    for (const dispute of first.reading.disputes) {
      for (const item of before.items.filter((i) => dispute.items.includes(i.position) && i.state === 'ok')) {
        if (!findings.some((f) => f.item_id === item.id)) findings.push(await investigate(db.q, w, before.id, item, dispute.quote, msg.id));
      }
    }
  }

  const outcome = await db.tx(async (q) => {
    await q('select id from invoices where id = $1 for update', [msg.invoice_id]);
    const inv = await loadInvoice(q, w, msg.invoice_id);
    const { reading, problems } = verify(inv);
    const [done] = await q(`update messages set processed = true, analysis = $2, read_by = $3, problems = $4 where id = $1 and not processed returning id`,
      [msg.id, JSON.stringify(analysis), by, JSON.stringify(problems)]);
    if (!done) return null;
    await cancelDrafts(q, inv.id);

    let replaced: string[] = [];
    if (problems.length) {
      await q(`update invoices set hold = 'review' where id = $1 and hold is null`, [inv.id]);
      await log(q, w, inv.id, 'agent', `Asked the owner to review ${inv.client}'s reply`, problems.join('. '));
    } else {
      replaced = await apply(q, w, inv, msg.id, reading, findings);
    }
    // The answer is saved together with the promise, so a crash can never lose one of them.
    const now = await loadInvoice(q, w, inv.id);
    const answer = await writeAnswer(q, w, now, msg, problems.length ? null : reading);
    if (answer?.ownerNotes.length && !answer.planId) await q(`update invoices set hold = 'review' where id = $1 and hold is null`, [inv.id]);
    const alone = Boolean(answer?.safeToSend && !problems.length && w.mode === 'autopilot');
    const actionId = answer && await createAction(q, w, {
      invoiceId: inv.id, kind: answer.kind, messageId: msg.id, planId: answer.planId, subject: `Re: ${msg.subject.replace(/^(re:\s*)+/i, '')}`,
      body: answer.body, reason: answer.why.join('. '), warning: [...problems, ...answer.ownerNotes].join('. ') || undefined, auto: alone,
    });
    await saveTrace(q, w, inv.id, `Read ${inv.contact}'s reply`, !answer ? 'Recorded. No answer needed' : alone ? 'Answered alone' : 'Wrote an answer for the owner to approve',
      explain(inv, by, reading, problems, findings, answer, alone, w));
    return { inv: now, answer, actionId, replaced, trusted: !problems.length, alone };
  });
  if (!outcome) return;

  await syncCalendar(db, w, outcome.inv, outcome.replaced);
  if (outcome.answer && outcome.actionId && outcome.trusted && geminiReady()) await improveDraft(db, outcome.actionId, msg.body, { ...c, balance: outcome.inv.balance }, outcome.answer);
  if (outcome.alone && outcome.actionId) await sendAction(db, w, outcome.actionId!, 'agent');
}

function explain(inv: Invoice, by: string, r: Reading, problems: string[], findings: Finding[], a: Answer | null, alone: boolean, w: Workspace): Step[] {
  const m = (n: number) => money(n, inv.currency);
  const steps: Step[] = [{ kind: 'ai', text: `${READER[by] ?? by} read the email` }];
  for (const p of r.promises) steps.push({ kind: 'read', text: `Promise: ${m(p.amount_cents)} on ${longDate(p.due_on)}, from "${p.quote}"` });
  for (const d of r.disputes) steps.push({ kind: 'read', text: `Dispute about line ${d.items.join(', ') || 'unknown'}, from "${d.quote}"` });
  if (r.time) steps.push({ kind: 'read', text: `Asks for more time${r.time.instalments ? `, ${r.time.instalments} instalments` : ''}${r.time.days ? `, ${r.time.days} days` : ''}, from "${r.time.quote}"` });
  if (r.accepted) steps.push({ kind: 'read', text: `Accepts the plan, from "${r.accepted}"` });
  if (r.alreadyPaid) steps.push({ kind: 'read', text: `Says it is paid, from "${r.alreadyPaid}"` });
  for (const x of r.questions) steps.push({ kind: 'read', text: `Question, from "${x}"` });
  if (problems.length) steps.push(...problems.map((text): Step => ({ kind: 'check', text, ok: false })));
  else steps.push({ kind: 'check', text: 'Every quote is in the email, and the dates and amounts are possible', ok: true });
  for (const f of findings) {
    const line = inv.items.find((i) => i.id === f.item_id)!.description;
    steps.push({ kind: 'evidence', text: `Searched the documents for ${line}: ${f.searched} passage${f.searched === 1 ? '' : 's'} found` });
    for (const x of f.quotes) steps.push({ kind: 'evidence', text: `${x.source}: "${x.quote}"` });
    steps.push({ kind: 'evidence', text: `Advice: ${{ keep: 'keep the charge', credit: 'remove the charge', ask: 'ask the client' }[f.advice]}. ${f.reason}` });
  }
  if (a?.planId && r.time) steps.push({ kind: 'check', text: a.ownerNotes.length ? a.ownerNotes.join('. ') : `The offer is inside the limits: ${w.max_instalments} instalments, ${w.max_plan_days} days, ${w.min_first_pct}% first`, ok: !a.ownerNotes.length });
  steps.push({ kind: 'result', text: !a ? 'A clear promise needs no answer' : alone ? 'Autopilot may send this' : w.mode === 'manual' ? 'Manual mode: the owner approves every email' : 'This kind of answer needs the owner' });
  return steps;
}

async function apply(q: Query, w: Workspace, inv: Invoice, messageId: number, r: Reading, findings: Finding[]): Promise<string[]> {
  const replaced: string[] = [];
  const plan = r.accepted ? openPlan(inv) : undefined;
  const promises = plan ? plan.instalments.map((p) => ({ ...p, quote: r.accepted! })) : r.promises;
  if (promises.length) {
    // A new promise replaces the old plan.
    const old = await q(`update promises set state = 'replaced' where invoice_id = $1 and state = 'active' returning calendar_event_id`, [inv.id]);
    replaced.push(...old.map((o) => o.calendar_event_id).filter(Boolean));
    await q(`update plans set state = case when id = $2 then 'agreed' else 'closed' end where invoice_id = $1 and (state = 'offered' or id = $2)`, [inv.id, plan?.id ?? null]);
    for (const p of promises) {
      await q('insert into promises (invoice_id, message_id, amount_cents, due_on, quote, plan_id) values ($1,$2,$3,$4,$5,$6)', [inv.id, messageId, p.amount_cents, p.due_on, p.quote, plan?.id ?? null]);
      if (!plan) await log(q, w, inv.id, 'agent', `Recorded a promise of ${money(p.amount_cents, inv.currency)} for ${longDate(p.due_on)}`, `"${p.quote}"`);
    }
    if (plan) await log(q, w, inv.id, 'agent', `Agreed a payment plan: ${plan.instalments.length} payment${plan.instalments.length === 1 ? '' : 's'}`, `"${r.accepted}"`);
  }
  for (const f of findings) {
    const reason = r.disputes.find((d) => d.items.includes(inv.items.find((i) => i.id === f.item_id)!.position))!.quote;
    const [line] = await q(`update invoice_items set state = 'disputed', dispute_note = $2 where id = $1 and state = 'ok' returning *`, [f.item_id, reason]);
    if (!line) continue;
    await q(`insert into findings (invoice_id, item_id, message_id, advice, choice, reason, quotes, found_by) values ($1,$2,$3,$4,$4,$5,$6,$7) on conflict (message_id, item_id) do nothing`,
      [inv.id, f.item_id, messageId, f.advice, f.reason, JSON.stringify(f.quotes), f.found_by]);
    await log(q, w, inv.id, 'agent', `Stopped chasing ${money(line.amount_cents, inv.currency)} for ${line.description}`, `"${reason}"`);
  }
  if (r.alreadyPaid) {
    await q(`update invoices set hold = 'claimed_paid' where id = $1`, [inv.id]);
    const [maybe] = await q(`select id from bank_payments where workspace = $1 and state = 'suggested' and parts @> $2::jsonb limit 1`, [w.id, JSON.stringify([{ invoice_id: inv.id }])]);
    await log(q, w, inv.id, 'agent', `Paused reminders. ${inv.client} says this is paid`, maybe ? 'A bank payment may match. See Payments' : `No bank payment matches yet. They wrote "${r.alreadyPaid}"`);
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

// Gemini may improve the wording. If its version breaks a rule or changes the evidence, the plain draft stays.
async function improveDraft(db: Db, actionId: number, email: string, c: InvoiceContext, a: Answer) {
  try {
    const draft = (await writeWithGemini(email, c, a.points)).trim();
    const complete = [...a.mustQuote, ...a.points.flatMap((p) => p.split('\n').filter((l) => /^\S+ on \w+ \d+ \w+$/.test(l)))].every((x) => plain(draft).includes(plain(x)));
    if (complete && draftIsSafe(draft, a.allowed)) await db.q(`update actions set body = $2, draft_body = $2, drafted_by = 'gemini' where id = $1 and state = 'pending'`, [actionId, draft]);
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
