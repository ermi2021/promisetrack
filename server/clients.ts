// Reads each client's payment history and puts the client in a group.
import type { Query } from './db.ts';
import { daysBetween } from './dates.ts';
import type { PaidInvoice } from './forecast.ts';
import { type Group, habitsOf, type Habits } from './habits.ts';

export interface ClientHabits extends Habits { id: number; name: string; contact: string; email: string; override: Group | null; effective: Group; keepRate: number }

export async function paidHistory(q: Query, workspace: string): Promise<PaidInvoice[]> {
  return q<PaidInvoice>(
    `select i.client_id, i.due_on::text as due_on, max(p.on_date)::text as paid_on from invoices i join payments p on p.invoice_id = i.id
     where i.workspace = $1 and i.paid_cents >= (select coalesce(sum(amount_cents), 0) from invoice_items where invoice_id = i.id and state <> 'credited')
     group by i.id order by i.due_on`, [workspace]);
}

export async function loadClients(q: Query, workspace: string, history?: PaidInvoice[]): Promise<ClientHabits[]> {
  const clients = await q('select id, name, contact, email, group_override from clients where workspace = $1 order by name', [workspace]);
  const paid = history ?? await paidHistory(q, workspace);
  const promises = await q(
    `select i.client_id, count(*) filter (where p.state = 'kept')::int as kept, count(*) filter (where p.state in ('missed','late'))::int as broken
     from promises p join invoices i on i.id = p.invoice_id where i.workspace = $1 group by 1`, [workspace]);
  return clients.map((c) => {
    const { kept = 0, broken = 0 } = promises.find((p) => p.client_id === c.id) ?? {};
    const habits = habitsOf(paid.filter((h) => h.client_id === c.id).map((h) => daysBetween(h.due_on, h.paid_on)), kept, broken);
    // With no promises yet, assume most are kept. Each real promise moves the number.
    return { ...c, ...habits, override: c.group_override, effective: c.group_override ?? habits.group, keepRate: (kept + 4) / (kept + broken + 5) };
  });
}
