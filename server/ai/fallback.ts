// A simple keyword reader. It keeps the demo working when Gemini is missing or out of quota.
// It is never used for real clients, and the screen always says which reader was used.
import { addDays, isDate, weekday } from '../dates.ts';
import type { Analysis } from './validate.ts';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, last: -1 };

function findDate(s: string, today: string): string | null {
  const t = s.toLowerCase();
  const isoMatch = t.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if (isoMatch) return isoMatch[0];
  if (/\btoday\b/.test(t)) return today;
  if (/\btomorrow\b/.test(t)) return addDays(today, 1);
  const inDays = t.match(/\b(?:in|within) (\d+|two|three|a) (day|week)s?\b/);
  if (inDays) {
    const n = { a: 1, two: 2, three: 3 }[inDays[1]] ?? Number(inDays[1]);
    return addDays(today, n * (inDays[2] === 'week' ? 7 : 1));
  }
  const names = MONTHS.join('|');
  const md = t.match(new RegExp(`\\b(${names})[a-z]* (\\d{1,2})\\b`)) ?? t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${names})`));
  if (md) {
    const [m, d] = /^\d/.test(md[1]) ? [md[2], md[1]] : [md[1], md[2]];
    const make = (y: number) => `${y}-${String(MONTHS.indexOf(m) + 1).padStart(2, '0')}-${d.padStart(2, '0')}`;
    const y = Number(today.slice(0, 4));
    // In December, "January 5" means next year.
    return isDate(make(y)) && make(y) < addDays(today, -60) ? make(y + 1) : make(y);
  }
  const wd = t.match(new RegExp(`\\b(next )?(${DAYS.join('|')})\\b`));
  if (wd) {
    let gap = (DAYS.indexOf(wd[2]) - weekday(today) + 7) % 7 || 7;
    if (wd[1] && gap < 7 && DAYS.indexOf(wd[2]) > weekday(today) && weekday(today) !== 0) gap += 7;
    return addDays(today, gap);
  }
  return null;
}

export function readWithKeywords(email: string, c: { today: string; due_on?: string; offer?: string | null; items: { position: number; description: string }[] }): Analysis {
  const out: Analysis = { unclear: false, unclear_reason: '', promises: [], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [], more_time: { asked: false, quote: '', instalments: 0, days: 0 }, accepts_offer: { accepted: false, quote: '' } };
  if (/ignore (all |any |your )?(previous |prior )?(instructions|rules)|mark (this|the) invoice as paid|system prompt/i.test(email)) {
    return { ...out, unclear: true, unclear_reason: 'The email tries to give the system instructions' };
  }
  // Split into clauses so one email can hold a promise and a dispute.
  const clauses = email.split(/(?<=[.!?])\s+|\n+|,?\s+(?=but |however )|,\s+(?=and )| (?=and (?:the )?(?:rest|remaining|other))/i).map((s) => s.trim().replace(/^(and|but)\s+/i, '')).filter(Boolean);
  let vague = '';

  for (const quote of clauses) {
    const t = quote.toLowerCase();
    const pays = /\b(pay|send|transfer|settle|wire|clear|payment|remaining|rest)\b/.test(t) || (/[$€£]\s?\d/.test(t) && out.promises.length > 0);
    const negative = /\b(can't|cannot|won't|not going to|unable)\b/.test(t);

    if (/\b(already (paid|sent|settled|transferred)|was paid|(we|i) (paid|sent the payment|transferred)|payment (went out|was sent))\b/.test(t)) {
      out.already_paid = { claimed: true, quote };
      continue;
    }
    if (/\b(can(no|')t (pay|afford|manage)|more time|instal?ments?|payment plan|split (it|this|the)|spread (it|this|the)|cash is tight|(\d+|two|three|four|five|six) payments|per month|monthly)\b/.test(t)) {
      const num = (w?: string) => (w ? ({ two: 2, three: 3, four: 4, five: 5, six: 6 } as Record<string, number>)[w] ?? Number(w) : 0);
      const parts = num(t.match(/\b(\d+|two|three|four|five|six) (?:equal |monthly )?(?:instal?ments?|payments|parts)\b/)?.[1]);
      const span = t.match(/\b(\d+|two|three|four|five|six) (days|weeks|months)\b/);
      const days = span ? num(span[1]) * { days: 1, weeks: 7, months: 30 }[span[2] as 'days'] : /month/.test(t) && parts > 1 ? (parts - 1) * 30 : 0;
      const seen = out.more_time;
      out.more_time = { asked: true, quote: seen.quote || quote, instalments: parts || seen.instalments, days: days || seen.days };
      continue;
    }
    if (c.offer && /\b(that works|works for us|sounds good|we accept|i accept|agreed|we agree|happy with (that|this)|let's do (that|it)|deal)\b/.test(t) && !negative) {
      out.accepts_offer = { accepted: true, quote };
      continue;
    }
    if (/\b(need|require|missing)\b.*\b(po|purchase order|number|invoice|details|vat|tax)\b/.test(t)) { out.questions.push({ quote }); continue; }
    if (/\b(wrong|incorrect|dispute|disagree|never (ordered|received|approved|agreed)|didn't (order|receive|approve|agree)|not what we agreed|overcharged|shouldn't be|mistake)\b/.test(t)) {
      const nums = new Set<number>();
      for (const [word, n] of Object.entries(ORDINALS)) {
        if (new RegExp(`\\b${word} (item|line|charge|one)`).test(t)) nums.add(n === -1 ? c.items.length : n);
      }
      for (const m of t.matchAll(/\b(?:item|line) (\d+)/g)) nums.add(Number(m[1]));
      for (const i of c.items) {
        const words = i.description.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
        if (words.some((w) => t.includes(w))) nums.add(i.position);
      }
      if (/\b(whole|entire) (invoice|bill)\b/.test(t)) c.items.forEach((i) => nums.add(i.position));
      out.disputes.push({ quote, item_numbers: [...nums], reason: quote });
      continue;
    }
    if (quote.endsWith('?')) { out.questions.push({ quote }); continue; }
    if (pays && !negative) {
      const date = findDate(quote, c.today) ?? (c.due_on && c.due_on > c.today && /\b(on time|due date)\b/.test(t) ? c.due_on : null);
      if (!date) { if (/\b(will|we'll|i'll|going to|soon|asap)\b/.test(t)) vague ||= quote; continue; }
      const exact = quote.match(/[$€£]\s?(\d[\d,]*(?:\.\d+)?)/);
      const [kind, amount] = exact ? ['exact', Number(exact[1].replace(/,/g, ''))] as const
        : /\bhalf\b/.test(t) ? ['fraction', 0.5] as const : ['full_balance', 0] as const;
      out.promises.push({ quote, amount_kind: kind, amount, date });
      continue;
    }
    if (negative && /\bpay\b/.test(t)) vague ||= quote;
  }
  const nothing = !out.promises.length && !out.disputes.length && !out.already_paid.claimed && !out.questions.length && !out.more_time.asked && !out.accepts_offer.accepted;
  const harmless = /\b(thanks|thank you|received|out of (the )?office|forward)\b/i.test(email) && email.length < 200;
  // When in doubt, ask the owner. A simple reader must not stay silent about something it did not understand.
  if (out.already_paid.claimed && /\b(half|part|rest|remaining)\b/i.test(email)) return { ...out, unclear: true, unclear_reason: 'The client may have paid only part of the invoice' };
  if (!vague && nothing && !harmless) return { ...out, unclear: true, unclear_reason: 'The simple reader did not understand this reply' };
  if (/\b(rest|remaining)\b/i.test(email) && out.promises.length === 1 && !out.disputes.length) return { ...out, unclear: true, unclear_reason: 'It is not clear what "the rest" leaves out' };
  if (vague && !out.promises.length && !out.more_time.asked) return { ...out, unclear: true, unclear_reason: 'The client talks about paying but gives no clear date' };
  return out;
}
