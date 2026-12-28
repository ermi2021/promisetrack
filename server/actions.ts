// Creating, sending and closing outgoing emails.
import type { Db, Query } from './db.ts';
import { recipientAllowed, sendEmail } from './google/gmail.ts';
import { GoogleError } from './google/client.ts';
import { BadRequest, cancelDrafts, loadInvoice, log, NotFound, today, type Workspace } from './store.ts';

export interface NewAction {
  invoiceId: number; kind: 'reminder' | 'followup' | 'reply'; stage?: string; promiseId?: number; messageId?: number;
  subject: string; body: string; amount?: number; reason: string; warning?: string; draftedBy?: string;
}

// The key depends on what triggered the email. The database refuses a second one.
export const uniqueKey = (a: Pick<NewAction, 'kind' | 'invoiceId' | 'stage' | 'promiseId' | 'messageId'>) =>
  a.kind === 'reminder' ? `reminder:${a.invoiceId}:${a.stage}` : a.kind === 'followup' ? `followup:${a.promiseId}` : `reply:${a.messageId}`;

export async function createAction(q: Query, w: Workspace, a: NewAction): Promise<number | null> {
  const [row] = await q(
    `insert into actions (workspace, invoice_id, kind, stage, promise_id, message_id, subject, body, amount_cents, reason, warning, drafted_by, unique_key, on_date)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict (workspace, unique_key) do nothing returning id`,
    [w.id, a.invoiceId, a.kind, a.stage ?? null, a.promiseId ?? null, a.messageId ?? null, a.subject, a.body, a.amount ?? null,
      a.reason, a.warning ?? null, a.draftedBy ?? 'template', uniqueKey(a), today(w)]);
  return row?.id ?? null;
}

const label = (a: any) => (a.kind === 'reminder' ? `${a.stage} reminder` : a.kind === 'followup' ? 'missed-promise follow-up' : 'reply');

// Sending happens in three steps so a crash can never cause a second email:
// 1. claim the action, 2. call Gmail, 3. record the result.
export async function sendAction(db: Db, w: Workspace, id: number, actor: 'agent' | 'owner'): Promise<'sent' | 'cancelled' | 'failed' | 'needs_check'> {
  const claimed = await db.tx(async (q) => {
    const [a] = await q(`select * from actions where id = $1 and workspace = $2`, [id, w.id]);
    if (!a) throw new NotFound('Email not found');
    await q('select id from invoices where id = $1 for update', [a.invoice_id]);
    const inv = await loadInvoice(q, w, a.invoice_id);
    // Last check before sending: has the money changed since this was drafted?
    if (a.kind !== 'reply' && inv.collectible <= 0) {
      await cancelDrafts(q, inv.id);
      return null;
    }
    const [mine] = await q(`update actions set state = 'sending', claimed_at = now(), error = null where id = $1 and state in ('pending','failed') returning *`, [id]);
    if (!mine) throw new BadRequest('This email was already handled');
    return { action: mine, inv };
  });
  if (!claimed) return 'cancelled';
  const { action, inv } = claimed;

  let gmailId: string | null = null, threadId = inv.thread_id;
  if (w.kind === 'live') {
    try {
      if (!recipientAllowed(inv.email)) throw new GoogleError(403, `${inv.email} is not in ALLOWED_RECIPIENTS, so nothing was sent.`);
      const [last] = await db.q(`select header_id from messages where invoice_id = $1 and header_id is not null order by id desc limit 1`, [inv.id]);
      ({ gmailId, threadId } = await sendEmail(db.q, w.id, { to: inv.email, subject: action.subject, body: action.body, threadId: inv.thread_id, replyTo: last?.header_id ?? null }));
    } catch (e: any) {
      // A clear refusal is safe to retry. A timeout or server error might have been sent, so a person checks.
      const state = e instanceof GoogleError && e.status < 500 ? 'failed' : 'needs_check';
      await db.q('update actions set state = $2, error = $3 where id = $1', [id, state, e.message]);
      await log(db.q, w, inv.id, 'agent', state === 'failed' ? 'Email could not be sent' : 'Email may or may not have been sent', e.message);
      return state;
    }
  }
  await db.tx((q) => recordSent(q, w, action, actor, gmailId, threadId));
  return 'sent';
}

async function recordSent(q: Query, w: Workspace, a: any, actor: 'agent' | 'owner', gmailId: string | null, threadId: string | null) {
  await q(`update actions set state = 'sent' where id = $1`, [a.id]);
  await q('update invoices set thread_id = coalesce($2, thread_id) where id = $1', [a.invoice_id, threadId]);
  await q(`insert into messages (workspace, invoice_id, direction, subject, body, on_date, gmail_id, processed) values ($1,$2,'out',$3,$4,$5,$6,true)`,
    [w.id, a.invoice_id, a.subject, a.body, today(w), gmailId]);
  if (a.kind === 'reply') await q(`update invoices set hold = null where id = $1 and hold = 'review'`, [a.invoice_id]);
  await log(q, w, a.invoice_id, actor, `Sent the ${label(a)}`, a.reason);
}

export async function rejectAction(db: Db, w: Workspace, id: number) {
  await db.tx(async (q) => {
    const [a] = await q(`update actions set state = 'rejected' where id = $1 and workspace = $2 and state in ('pending','failed') returning *`, [id, w.id]);
    if (!a) throw new BadRequest('This email was already handled');
    if (a.kind === 'reply') await q(`update invoices set hold = null where id = $1 and hold = 'review'`, [a.invoice_id]);
    await log(q, w, a.invoice_id, 'owner', `Rejected the ${label(a)}`);
  });
}

// The owner looked in their Sent folder and tells us what really happened.
export async function resolveUncertain(db: Db, w: Workspace, id: number, wasSent: boolean) {
  await db.tx(async (q) => {
    const [a] = await q(`update actions set state = 'failed' where id = $1 and workspace = $2 and state = 'needs_check' returning *`, [id, w.id]);
    if (!a) throw new BadRequest('This email was already handled');
    if (wasSent) await recordSent(q, w, a, 'owner', null, null);
  });
}

// After a crash, anything stuck in "sending" is uncertain. Flag it, never resend it.
export async function flagInterruptedSends(q: Query) {
  await q(`update actions set state = 'needs_check', error = 'The app stopped while sending. Check your Sent folder.'
           where state = 'sending' and claimed_at < now() - interval '3 minutes'`);
}
