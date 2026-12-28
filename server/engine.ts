// One run of the agent. Every step can safely run twice, so an interrupted job just starts again.
import type { Db } from './db.ts';
import { createAction, sendAction } from './actions.ts';
import { longDate } from './dates.ts';
import * as drafts from './drafts.ts';
import { readThread } from './google/gmail.ts';
import { money } from './money.ts';
import { addIncoming, processReply, syncCalendar } from './replies.ts';
import { decide, isMissed, maySendAlone } from './rules.ts';
import { getWorkspace, loadInvoice, loadInvoices, log, today, type Workspace } from './store.ts';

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
  if (kind === 'replies') return result;

  await progress('Checking promised payments');
  result.missed = await markMissed(db, w);
  const [linked] = await db.q('select 1 from google_accounts where workspace = $1', [w.id]);

  const invoices = await loadInvoices(db.q, w);
  for (const inv of invoices) {
    const { id, client, balance } = inv;
    if (!balance) continue;
    if (linked) await syncCalendar(db, w, inv, []); // retries reminders that failed earlier
    result.checked++;
    await progress(`Deciding what to do about ${client}`);
    const outcome = await actOn(db, w, id);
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
    }
  }
  return n;
}

async function actOn(db: Db, w: Workspace, invoiceId: number): Promise<'sent' | 'waiting' | 'nothing'> {
  const inv = await loadInvoice(db.q, w, invoiceId); // fresh facts for every decision
  const d = decide(inv, today(w), w.grace_days);
  if (d.do === 'nothing') return 'nothing';

  const facts = { ...inv, agency: w.agency };
  const amount = d.do === 'followup' ? Math.min(inv.collectible, d.promise.amount_cents - d.promise.paid_cents) : inv.collectible;
  const email = d.do === 'followup' ? drafts.followup(facts, amount, d.promise.due_on) : drafts.reminder(d.stage, facts, amount, inv.disputed);
  const id = await createAction(db.q, w, {
    invoiceId, kind: d.do, reason: d.why, amount, ...email,
    ...(d.do === 'followup' ? { promiseId: d.promise.id } : { stage: d.stage }),
  });
  if (!id) return 'nothing'; // the database already has this email

  if (maySendAlone(w.mode, d)) return (await sendAction(db, w, id, 'agent')) === 'sent' ? 'sent' : 'waiting';
  await log(db.q, w, invoiceId, 'agent', `Drafted a ${d.do === 'followup' ? 'missed-promise follow-up' : `${d.stage} reminder`} for approval`, d.why);
  return 'waiting';
}
