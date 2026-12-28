import type { Query } from './db.ts';
import { money } from './money.ts';
import { BadRequest, cancelDrafts, loadInvoice, log, today, type Workspace } from './store.ts';

export async function recordPayment(q: Query, w: Workspace, invoiceId: number, cents: number) {
  await q('select id from invoices where id = $1 for update', [invoiceId]);
  const inv = await loadInvoice(q, w, invoiceId);
  if (cents > inv.balance) throw new BadRequest(`The unpaid balance is only ${money(inv.balance, inv.currency)}`);
  await q('update invoices set paid_cents = paid_cents + $2, hold = null where id = $1', [inv.id, cents]);
  await q('insert into payments (invoice_id, amount_cents, on_date, after_contact) values ($1,$2,$3,$4)', [inv.id, cents, today(w), inv.lastContact !== null]);
  await cancelDrafts(q, inv.id);

  // Match the money to promises, oldest first.
  let left = cents;
  for (const p of inv.promises.filter((x) => ['active', 'missed'].includes(x.state))) {
    const part = Math.min(left, p.amount_cents - p.paid_cents);
    if (part <= 0) continue;
    left -= part;
    const full = p.paid_cents + part >= p.amount_cents;
    const state = full ? (p.state === 'missed' ? 'late' : 'kept') : p.state;
    await q('update promises set paid_cents = paid_cents + $2, state = $3 where id = $1', [p.id, part, state]);
    if (full) await log(q, w, inv.id, 'agent', state === 'kept' ? `${inv.client} kept a promise` : `${inv.client} paid a missed promise late`, `${money(p.amount_cents, inv.currency)} promised, payment confirmed`);
  }
  await log(q, w, inv.id, 'owner', `Recorded a payment of ${money(cents, inv.currency)}`, cents === inv.balance ? 'Invoice fully paid' : undefined);
}
