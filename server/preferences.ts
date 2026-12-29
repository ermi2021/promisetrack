// Learning from the owner. The agent suggests, and nothing is used until the owner confirms it.
import type { Db, Query } from './db.ts';
import { geminiReady, preferenceWithGemini } from './ai/gemini.ts';
import type { Workspace } from './store.ts';

export async function styleFor(q: Query, w: Workspace, clientId: number): Promise<string[]> {
  return (await q(`select body from preferences where workspace = $1 and state = 'active' and (client_id is null or client_id = $2) order by id limit 10`, [w.id, clientId])).map((p) => p.body);
}

/** A preference may only be about wording. Anything about money, dates or rules is refused. */
export const isStyleOnly = (s: string) => s.length >= 5 && s.length <= 200 && !/\d|[$€£%]|https?:|discount|refund|waive|instalment|deadline|approve|without asking/i.test(s);

export async function learnFromEdit(db: Db, w: Workspace, actionId: number, note?: string) {
  const [a] = await db.q(
    `select a.id, a.body, a.draft_body, a.verdict, i.client_id, c.name from actions a join invoices i on i.id = a.invoice_id join clients c on c.id = i.client_id where a.id = $1 and a.workspace = $2`, [actionId, w.id]);
  if (!a) return;
  let text = note?.trim() ?? '';
  if (!text && a.verdict === 'edited') {
    if (geminiReady()) { try { text = await preferenceWithGemini(a.draft_body, a.body, a.name); } catch (e: any) { console.error('Gemini could not suggest a preference:', e.message); } }
    else text = guess(a.draft_body, a.body, a.name);
  }
  if (!text || !isStyleOnly(text)) return;
  const [same] = await db.q(`select 1 from preferences where workspace = $1 and client_id = $2 and lower(body) = lower($3)`, [w.id, a.client_id, text]);
  if (!same) await db.q('insert into preferences (workspace, client_id, body, action_id) values ($1,$2,$3,$4)', [w.id, a.client_id, text, a.id]);
}

function guess(before: string, after: string, client: string) {
  if (/\b(hope|please|thank|appreciate|happy|understand)\b/i.test(after) && !/\b(hope|appreciate|understand)\b/i.test(before)) return `Use a softer tone with ${client}`;
  if (after.length < before.length * 0.75) return `Keep emails to ${client} shorter`;
  return '';
}
