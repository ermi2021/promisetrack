// One run of the agent. Every step can safely run twice, so an interrupted job just starts again.
import type { Db } from './db.ts';
import { createAction, sendAction, sendUnfinished } from './actions.ts';
import { geminiReady, remindersWithGemini } from './ai/gemini.ts';
import { reminderIsSafe } from './ai/validate.ts';
import { longDate } from './dates.ts';
import { styleFor } from './preferences.ts';
import { fromChecks, saveTrace } from './trace.ts';
import * as drafts from './drafts.ts';
import { readThread } from './google/gmail.ts';
import { money } from './money.ts';
import { addIncoming, processReply, syncCalendar } from './replies.ts';
import { brokenPromises, decide, isMissed, MAX_BROKEN_PROMISES, maySendAlone, type Decision } from './rules.ts';
import { getWorkspace, loadInvoice, loadInvoices, log, today, type Invoice, type Workspace } from './store.ts';

export interface RunResult { checked: number; replies: number; sent: number; waiting: number; missed: number }

export async function runAgent(db: Db, workspaceId: string, kind: 'daily' | 'replies', progress: (text: string) => Promise<void>): Promise<RunResult> {
  const w = await getWorkspace(db.q, workspaceId);
  const result: RunResult = { checked: 0, replies: 0, sent: 0, waiting: 0, missed: 0 };

  if (w.kind === 'live') { await progress('Checking Gmail for replies'); await fetchReplies(db, w); }

  const unread = await db.q('select id from messages where workspace = $1 and not processed order by id', [w.id]);
  for (const [i, m] of unread.entries()) {
    await progress(`Reading reply ${i + 1} of ${unread.length}`);
    await processReply(db, w, m.id);
    result.replies++;
  }
  result.sent += await sendUnfinished(db, w);
  if (kind === 'replies') return result;

  await progress('Checking promised payments');
  result.missed = await markMissed(db, w);
  const [linked] = await db.q('select 1 from google_accounts where workspace = $1', [w.id]);

  const invoices = await loadInvoices(db.q, w);
  await progress('Writing reminders');
  const written = await writeReminders(db, w, invoices);
  for (const inv of invoices) {
    const { id, client, balance } = inv;
    if (!balance) continue;
    if (linked) await syncCalendar(db, w, inv, []); // retries reminders that failed earlier
    result.checked++;
    await progress(`Deciding what to do about ${client}`);
    const outcome = await actOn(db, w, id, written.get(id));
    if (outcome === 'sent') result.sent++;
    if (outcome === 'waiting') result.waiting++;
  }
  await log(db.q, w, null, 'agent', `Daily check finished: ${result.checked} open invoices`,
    `${result.sent} sent, ${result.waiting} waiting for approval, ${result.missed} missed promise${result.missed === 1 ? '' : 's'}`);
  return result;
}

async function fetchReplies(db: Db, w: Workspace) {
  const [connected] = await db.q('select 1 from google_accounts where workspace = $1', [w.id]);
  if (!connected) return;
  for (const inv of (await loadInvoices(db.q, w)).filter((i) => i.thread_id && i.balance > 0)) {
    const { me, messages } = await readThread(db.q, w.id, inv.thread_id!);
    for (const m of messages) {
      if (m.from === me) {
        // Gmail gives our own email its final id. Keep it so the next reply stays in the thread.
        await db.q('update messages set header_id = $3 where workspace = $1 and gmail_id = $2', [w.id, m.gmailId, m.headerId]);
        continue;
      }
      const on = new Intl.DateTimeFormat('en-CA', { timeZone: w.timezone }).format(m.receivedAt);
      await addIncoming(db.q, w, inv, { ...m, on });
    }
  }
}

async function markMissed(db: Db, w: Workspace) {
  let n = 0;
  for (const inv of await loadInvoices(db.q, w)) {
    for (const p of inv.promises.filter((x) => isMissed(x, today(w), w.grace_days))) {
      const [changed] = await db.q(`update promises set state = 'missed' where id = $1 and state = 'active' and paid_cents < amount_cents returning id`, [p.id]);
      if (!changed) continue;
      n++;
      await log(db.q, w, inv.id, 'agent', `${inv.client} missed a promised payment`, `${money(p.amount_cents - p.paid_cents, inv.currency)} was expected on ${longDate(p.due_on)}`);
      const now = await loadInvoice(db.q, w, inv.id);
      if (brokenPromises(now.promises) < MAX_BROKEN_PROMISES) continue;
      await db.q(`update invoices set hold = 'owner' where id = $1`, [inv.id]);
      await log(db.q, w, inv.id, 'agent', `Handed ${inv.client} to the owner`, `${MAX_BROKEN_PROMISES} promises on this invoice were broken`);
    }
  }
  return n;
}

type Due = Exclude<Decision, { do: 'nothing' }>;
interface Email { subject: string; body: string }

// The facts and the plain version of an email. Code works these out, never the AI.
async function prepare(db: Db, w: Workspace, inv: Invoice, d: Due) {
  const style = await styleFor(db.q, w, inv.client_id);
  const facts = { ...inv, agency: w.agency };
  const amount = d.do === 'followup' ? Math.min(inv.collectible, d.promise.amount_cents - d.promise.paid_cents) : inv.collectible;
  const plain: Email = d.do === 'followup' ? drafts.followup(facts, amount, d.promise.due_on) : drafts.reminder(d.stage, facts, amount, inv.disputed, inv.group);
  plain.body = drafts.withStyle(plain.body, style);
  return { amount, plain, style, allowed: [amount, inv.disputed].filter(Boolean) };
}

async function writeReminders(db: Db, w: Workspace, invoices: Invoice[]): Promise<Map<number, Email>> {
  const due = invoices.map((inv) => ({ inv, d: decide(inv, today(w), w.grace_days) })).filter((x): x is { inv: Invoice; d: Due } => x.d.do !== 'nothing');
  if (!due.length || !geminiReady()) return new Map();
  try {
    const emails = await remindersWithGemini(await Promise.all(due.map(async ({ inv, d }) => {
      const { amount, plain, style } = await prepare(db, w, inv, d);
      return { id: inv.id, kind: d.do === 'followup' ? 'followup' : d.stage, contact: inv.contact, agency: w.agency, style, facts: `Invoice ${inv.number}, ${money(amount, inv.currency)}, due ${longDate(inv.due_on)}. ${d.why}.`, example: `${plain.subject}\n\n${plain.body}` };
    })));
    return new Map(emails.map((e) => [e.id, { subject: e.subject.trim(), body: e.body.trim() }]));
  } catch (e: any) {
    console.error('Gemini could not write the reminders:', e.message);
    return new Map();
  }
}

async function actOn(db: Db, w: Workspace, invoiceId: number, written?: Email): Promise<'sent' | 'waiting' | 'nothing'> {
  const inv = await loadInvoice(db.q, w, invoiceId); // fresh facts for every decision
  const d = decide(inv, today(w), w.grace_days);
  const title = 'Daily check';
  if (d.do === 'nothing') {
    await saveTrace(db.q, w, inv.id, title, `Waited. ${d.why}`, fromChecks(d.checks));
    return 'nothing';
  }

  // Gemini's wording is used only if the invoice, the amount and every other rule check out.
  const { amount, plain, allowed } = await prepare(db, w, inv, d);
  const useGemini = written && reminderIsSafe(written, inv.number, amount, allowed);
  const alone = maySendAlone(w.mode, d), what = d.do === 'followup' ? 'missed-promise follow-up' : d.stage === 'checkin' ? 'check-in' : d.stage === 'final' ? 'final notice' : `${d.stage} reminder`;
  const id = await createAction(db.q, w, {
    invoiceId, kind: d.do, reason: d.why, amount, ...(useGemini ? written : plain), draftedBy: useGemini ? 'gemini' : 'template', auto: alone,
    ...(d.do === 'followup' ? { promiseId: d.promise.id } : { stage: d.stage }),
  });
  if (!id) return 'nothing'; // the database already has this email

  await saveTrace(db.q, w, inv.id, title, alone ? `Sent the ${what}` : `Drafted the ${what} for approval`, [
    ...fromChecks(d.checks),
    ...(written ? [{ kind: 'ai' as const, text: useGemini ? 'Gemini wrote the email. The invoice number and amount were checked' : 'Gemini wrote an email that failed the checks, so the plain version is used', ok: Boolean(useGemini) }] : []),
    { kind: 'result', text: alone ? 'Autopilot may send this' : w.mode === 'manual' ? 'Manual mode: the owner approves every email' : 'A final notice always needs the owner' },
  ]);
  if (alone) return (await sendAction(db, w, id, 'agent')) === 'sent' ? 'sent' : 'waiting';
  await log(db.q, w, invoiceId, 'agent', `Drafted a ${what} for approval`, d.why);
  return 'waiting';
}
