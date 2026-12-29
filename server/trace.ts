// The decision trace: what the agent read, checked and decided, in order.
import type { Query } from './db.ts';
import type { Check } from './rules.ts';
import { today, type Workspace } from './store.ts';

export interface Step { kind: 'read' | 'ai' | 'evidence' | 'check' | 'result'; text: string; ok?: boolean }
export const fromChecks = (list: Check[]): Step[] => list.map((c) => ({ kind: 'check', ...c }));

export async function saveTrace(q: Query, w: Workspace, invoiceId: number | null, title: string, outcome: string, steps: Step[]) {
  const json = JSON.stringify(steps);
  // Waiting for the same reason every day is one trace, not thirty.
  const [last] = await q('select id, outcome, steps from traces where workspace = $1 and invoice_id is not distinct from $2::int and title = $3 order by id desc limit 1', [w.id, invoiceId, title]);
  if (last && last.outcome === outcome && JSON.stringify(last.steps.map((s: Step) => s.text)) === JSON.stringify(steps.map((s) => s.text))) {
    await q('update traces set on_date = $2, created_at = now() where id = $1', [last.id, today(w)]);
    return;
  }
  await q('insert into traces (workspace, invoice_id, on_date, title, outcome, steps) values ($1,$2,$3,$4,$5,$6)', [w.id, invoiceId, today(w), title, outcome, json]);
}
