import type { Query } from './db.ts';
import { loadClients } from './clients.ts';
import { daysBetween, todayIn } from './dates.ts';
import type { Instalment, Limits } from './plans.ts';
import type { InvoiceFacts, Mode } from './rules.ts';

export interface Workspace { id: string; kind: 'demo' | 'live'; agency: string; mode: Mode; grace_days: number; timezone: string; demo_date: string | null; max_instalments: number; max_plan_days: number; min_first_pct: number }
export const limitsOf = (w: Workspace): Limits => ({ maxInstalments: w.max_instalments, maxDays: w.max_plan_days, minFirstPct: w.min_first_pct });
export interface Item { id: number; position: number; description: string; amount_cents: number; state: 'ok' | 'disputed' | 'credited'; dispute_note: string | null }
export interface PromiseRow { id: number; invoice_id: number; amount_cents: number; paid_cents: number; due_on: string; state: string; quote: string; calendar_event_id: string | null; message_id: number | null; plan_id: number | null }
export interface Plan { id: number; invoice_id: number; round: number; state: 'draft' | 'offered' | 'agreed' | 'closed'; instalments: Instalment[]; total_cents: number; within_limits: boolean; offered_on: string | null }
export interface Invoice extends InvoiceFacts {
  id: number; client_id: number; number: string; currency: string; issued_on: string; due_on: string;
  client: string; contact: string; email: string; thread_id: string | null;
  total: number; paid: number; disputed: number; balance: number; promised: number; daysOverdue: number;
  items: Item[]; promises: PromiseRow[]; plans: Plan[]; clientContact: string | null;
}

export async function getWorkspace(q: Query, id: string): Promise<Workspace> {
  const [w] = await q<Workspace>('select * from workspaces where id = $1', [id]);
  if (!w) throw new Error('Workspace not found');
  return w;
}

// The demo has its own adjustable date. Only business rules use it, never the job system.
export const today = (w: Workspace) => (w.kind === 'demo' && w.demo_date ? w.demo_date : todayIn(w.timezone));

export async function loadInvoices(q: Query, w: Workspace, id?: number): Promise<Invoice[]> {
  const rows = await q(
    `select i.*, c.name as client, c.contact, c.email from invoices i join clients c on c.id = i.client_id
     where i.workspace = $1 and ($2::int is null or i.id = $2) order by i.due_on, i.id`, [w.id, id ?? null]);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = await q<Item & { invoice_id: number }>('select * from invoice_items where invoice_id = any($1::int[]) order by position', [ids]);
  const promises = await q<PromiseRow>('select * from promises where invoice_id = any($1::int[]) order by due_on, id', [ids]);
  const actions = await q('select invoice_id, kind, stage, promise_id, state from actions where invoice_id = any($1::int[])', [ids]);
  const plans = await q<Plan>('select * from plans where invoice_id = any($1::int[]) order by id', [ids]);
  const contact = await q(
    `select m.invoice_id, i.client_id, max(m.on_date)::text as last from messages m join invoices i on i.id = m.invoice_id
     where m.direction = 'out' and i.client_id = any($1::int[]) group by 1, 2`, [[...new Set(rows.map((r) => r.client_id))]]);
  const groups = new Map((await loadClients(q, w.id)).map((c) => [c.id, c.effective]));

  return rows.map((r) => {
    const mine = <T extends { invoice_id: number }>(list: T[]) => list.filter((x) => x.invoice_id === r.id);
    const its = mine(items), prs = mine(promises), acts = mine(actions).filter((a) => a.state !== 'cancelled'), pls = mine(plans);
    const sum = (state: string) => its.filter((i) => i.state === state).reduce((n, i) => n + i.amount_cents, 0);
    const total = its.reduce((n, i) => n + i.amount_cents, 0) - sum('credited');
    const balance = Math.max(0, total - r.paid_cents);
    const disputed = Math.min(balance, sum('disputed'));
    const collectible = balance - disputed;
    const open = prs.filter((p) => p.state === 'active').reduce((n, p) => n + p.amount_cents - p.paid_cents, 0);
    return {
      ...r, items: its, promises: prs, plans: pls, group: groups.get(r.client_id) ?? 'new',
      offeredOn: pls.findLast((p) => p.state === 'offered')?.offered_on ?? null,
      clientContact: contact.filter((c) => c.client_id === r.client_id && c.invoice_id !== r.id).map((c) => c.last).sort().at(-1) ?? null,
      total, paid: r.paid_cents, disputed, balance, collectible,
      promised: Math.min(collectible, open),
      daysOverdue: Math.max(0, daysBetween(r.due_on, today(w))),
      lastContact: contact.find((c) => c.invoice_id === r.id)?.last ?? null,
      waitingDraft: acts.some((a) => ['pending', 'sending', 'failed', 'needs_check'].includes(a.state)),
      usedStages: acts.filter((a) => a.kind === 'reminder').map((a) => a.stage),
      usedFollowups: acts.filter((a) => a.kind === 'followup').map((a) => a.promise_id),
    } as Invoice;
  });
}

export async function loadInvoice(q: Query, w: Workspace, id: number) {
  const [inv] = await loadInvoices(q, w, id);
  if (!inv) throw new NotFound('Invoice not found');
  return inv;
}

export class NotFound extends Error {}
export class BadRequest extends Error {}

export function log(q: Query, w: Workspace, invoiceId: number | null, actor: 'agent' | 'owner' | 'client', what: string, why?: string) {
  return q('insert into activity (workspace, invoice_id, on_date, actor, what, why) values ($1,$2,$3,$4,$5,$6)',
    [w.id, invoiceId, today(w), actor, what, why ?? null]);
}

// A waiting draft is out of date once the money changes. Cancelling frees its unique key so a correct one can be made.
export function cancelDrafts(q: Query, invoiceId: number) {
  return q(`update actions set state = 'cancelled', unique_key = unique_key || ':cancelled:' || id
            where invoice_id = $1 and state = 'pending' and kind in ('reminder','followup','plan')`, [invoiceId]);
}
