import type { Query } from './db.ts';
import { money } from './money.ts';
import { BadRequest, cancelDrafts, loadInvoice, log, today, type Workspace } from './store.ts';

export async function recordPayment(q: Query, w: Workspace, invoiceId: number, cents: number, from: { bankPaymentId?: number; fee?: number; on?: string; actor?: 'agent' | 'owner' } = {}) {
  const fee = from.fee ?? 0, credit = cents + fee, on = from.on && from.on < today(w) ? from.on : today(w);
  await q('select id from invoices where id = $1 for update', [invoiceId]);
  const inv = await loadInvoice(q, w, invoiceId);
  if (credit > inv.balance) throw new BadRequest(`The unpaid balance is only ${money(inv.balance, inv.currency)}`);
  await q(`update invoices set paid_cents = paid_cents + $2, hold = case when hold = 'claimed_paid' or $3::boolean then null else hold end where id = $1`, [inv.id, credit, credit === inv.balance]);
  await q('insert into payments (invoice_id, amount_cents, on_date, after_contact, bank_payment_id, fee_cents) values ($1,$2,$3,$4,$5,$6)', [inv.id, cents, on, inv.lastContact !== null, from.bankPaymentId ?? null, fee]);
  await cancelDrafts(q, inv.id);

  // Match the money to promises, oldest first.
  let left = credit;
  for (const p of inv.promises.filter((x) => ['active', 'missed'].includes(x.state))) {
    const part = Math.min(left, p.amount_cents - p.paid_cents);
    if (part <= 0) continue;
    left -= part;
    const full = p.paid_cents + part >= p.amount_cents;
    const state = full ? (p.state === 'missed' ? 'late' : 'kept') : p.state;
    await q('update promises set paid_cents = paid_cents + $2, state = $3 where id = $1', [p.id, part, state]);
    if (full) await log(q, w, inv.id, 'agent', state === 'kept' ? `${inv.client} kept a promise` : `${inv.client} paid a missed promise late`, `${money(p.amount_cents, inv.currency)} promised, payment confirmed`);
  }
  // Any plan still on offer was for the old balance.
  await q(`update plans set state = 'closed' where invoice_id = $1 and state in ('draft','offered')`, [inv.id]);
  const notes = [from.bankPaymentId ? 'Matched from the bank statement' : '', fee ? `${money(fee, inv.currency)} written off as a transfer fee` : '', credit === inv.balance ? 'Invoice fully paid' : ''].filter(Boolean);
  await log(q, w, inv.id, from.actor ?? 'owner', `Recorded a payment of ${money(cents, inv.currency)}`, notes.join('. ') || undefined);
}
