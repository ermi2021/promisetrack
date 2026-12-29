// Finds what the contract and past emails say about a disputed line.
import type { Query } from './db.ts';
import { geminiReady, judgeWithGemini, type Passage, type Verdict } from './ai/gemini.ts';
import { plain } from './ai/validate.ts';
import { longDate } from './dates.ts';
import type { Item, Workspace } from './store.ts';

export interface Quote { source: string; quote: string }
export interface Finding { item_id: number; advice: 'keep' | 'credit' | 'ask'; reason: string; quotes: Quote[]; found_by: string; searched: number }

export async function addDocument(q: Query, w: Workspace, invoiceId: number, d: { kind: 'contract' | 'email' | 'note'; title: string; body: string }) {
  const [doc] = await q('insert into documents (workspace, invoice_id, kind, title, body) values ($1,$2,$3,$4,$5) returning id', [w.id, invoiceId, d.kind, d.title, d.body]);
  for (const [i, text] of split(d.body).entries()) await q('insert into passages (document_id, position, body) values ($1,$2,$3)', [doc.id, i, text]);
  return doc.id as number;
}

/** One passage per paragraph. Very long paragraphs are cut between sentences. */
export function split(text: string) {
  return text.replace(/\r/g, '').split(/\n\s*\n|\n(?=\s*\d+[.)]\s)/).flatMap((p) => {
    const out: string[] = [];
    let part = '';
    for (const sentence of p.trim().split(/(?<=[.!?])\s+/)) {
      if (part && part.length + sentence.length > 700) { out.push(part); part = ''; }
      part = part ? `${part} ${sentence}` : sentence;
    }
    return part ? [...out, part] : out;
  });
}

const keywords = (s: string) => [...new Set(s.toLowerCase().match(/[a-z][a-z0-9]{3,}/g) ?? [])].filter((w) => !/^(this|that|with|from|have|were|never|agreed|wrong|item|line|invoice|second|first|third|didn|your|they|them|what|which|about|part)$/.test(w));

export async function findPassages(q: Query, invoiceId: number, item: Item, complaint: string, exceptMessage: number): Promise<Passage[]> {
  for (const terms of [keywords(item.description), keywords(complaint)]) {
    if (!terms.length) continue;
    const found = await q(
      `with query as (select to_tsquery('english', $2) as q)
       select d.title as source, p.body as text, d.id as document_id, ts_rank(p.search, query.q) as rank, d.created_at as at
         from passages p join documents d on d.id = p.document_id, query where d.invoice_id = $1 and p.search @@ query.q
       union all
       select (case when m.direction = 'in' then 'Client email, ' else 'Our email, ' end) || m.on_date::text, m.body, null, ts_rank(to_tsvector('english', m.body), query.q) * 0.5, m.created_at
         from messages m, query where m.invoice_id = $1 and m.id <> $3 and to_tsvector('english', m.body) @@ query.q
       order by rank desc, at limit 6`, [invoiceId, terms.join(' | '), exceptMessage]);
    if (found.length) return found.map((f) => ({ source: f.source.replace(/\d{4}-\d{2}-\d{2}/, (d: string) => longDate(d)), text: f.text, document_id: f.document_id }));
  }
  return [];
}

export async function investigate(q: Query, w: Workspace, invoiceId: number, item: Item, complaint: string, messageId: number): Promise<Finding> {
  const passages = await findPassages(q, invoiceId, item, complaint, messageId);
  const base = { item_id: item.id, searched: passages.length };
  if (!passages.length) return { ...base, advice: 'ask', reason: 'Nothing in the contract or emails mentions this line', quotes: [], found_by: 'search' };
  let verdict: Verdict | null = null, by = 'gemini';
  if (geminiReady()) {
    try { verdict = await judgeWithGemini(item.description, complaint, passages); } catch (e: any) { console.error('Gemini could not weigh the evidence:', e.message); }
  }
  if (!verdict && w.kind === 'demo') { verdict = judgeWithKeywords(item, passages); by = 'keywords'; }
  if (!verdict) return { ...base, advice: 'ask', reason: 'Gemini was not available to weigh the evidence', quotes: [], found_by: 'search' };
  return { ...base, ...checkVerdict(verdict, passages), found_by: by };
}

/** A recommendation without a real quote is not a recommendation. */
export function checkVerdict(v: Verdict, passages: Passage[]): Pick<Finding, 'advice' | 'reason' | 'quotes'> {
  if (v.advice === 'ask') return { advice: 'ask', reason: v.reason || 'The evidence does not settle it', quotes: [] };
  const real = v.quotes.length > 0 && v.quotes.every((x) => x.quote.trim().length > 8 && plain(passages[x.passage - 1]?.text ?? '').includes(plain(x.quote)));
  if (!real) return { advice: 'ask', reason: 'The quote given as evidence is not in the documents, so it was not used', quotes: [] };
  return { advice: v.advice, reason: v.reason, quotes: v.quotes.map((x) => ({ source: passages[x.passage - 1].source, quote: x.quote.trim() })) };
}

// The demo's backup when there is no Gemini key. It only understands plain wording.
function judgeWithKeywords(item: Item, passages: Passage[]): Verdict {
  const stems = keywords(item.description).map((w) => w.slice(0, 6));
  const hits = passages.flatMap((p, i) => p.text.split(/(?<=[.!?])\s+/).filter((s) => stems.some((w) => s.toLowerCase().includes(w))).map((quote) => ({ passage: i + 1, quote })));
  const against = hits.find((h) => /\b(cancel\w*|remove\w*|not (needed|required|included)|no longer|out of scope|skip|drop\w*|without)\b/i.test(h.quote));
  if (against) return { advice: 'credit', reason: `The client is right: ${item.description} was taken out`, quotes: [against] };
  const support = hits.filter((h) => /\b(includ\w*|approv\w*|agree\w*|deliver\w*|accept\w*|confirm\w*|go ahead|love)\b/i.test(h.quote));
  if (support.length) return { advice: 'keep', reason: `The client agreed to ${item.description}`, quotes: support.slice(0, 2) };
  return { advice: 'ask', reason: 'The documents mention this line but do not settle it', quotes: [] };
}
