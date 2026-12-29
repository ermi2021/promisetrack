// Eight weeks of expected cash, from promised dates and each client's own habits.
import { addDays, daysBetween } from './dates.ts';
import { ENOUGH_HISTORY, median } from './habits.ts';

export interface Expected { client_id: number; due_on: string; collectible: number; promises: { cents: number; due_on: string }[]; keepRate: number }
export interface PaidInvoice { client_id: number; due_on: string; paid_on: string }
export interface Week { from: string; low: number; expected: number; high: number }
export const WEEKS = 8;
const RUNS = 600, SLIP_DAYS = 14;

// A small fixed random generator, so the same data always gives the same forecast.
function dice(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const lateness = (p: PaidInvoice) => daysBetween(p.due_on, p.paid_on);

/** The client's own delays when there are enough of them, and everyone's when there are not. */
export function delaysFor(client: number, history: PaidInvoice[]) {
  const own = history.filter((h) => h.client_id === client).map(lateness);
  return own.length >= ENOUGH_HISTORY ? own : history.map(lateness);
}

export function forecast(invoices: Expected[], history: PaidInvoice[], today: string): Week[] {
  const roll = dice(7);
  const weeks = Array.from({ length: WEEKS }, () => [] as number[]);
  const plans = invoices.map((i) => ({ ...i, delays: delaysFor(i.client_id, history), late: daysBetween(i.due_on, today) }));

  for (let run = 0; run < RUNS; run++) {
    const sums = new Array(WEEKS).fill(0);
    const add = (inDays: number, cents: number) => { const w = Math.floor(Math.max(0, inDays) / 7); if (w < WEEKS) sums[w] += cents; };
    for (const p of plans) {
      let rest = p.collectible;
      for (const pr of p.promises) {
        const cents = Math.min(rest, pr.cents), inDays = daysBetween(today, pr.due_on);
        rest -= cents;
        add(roll() < p.keepRate ? inDays : Math.max(inDays, 0) + SLIP_DAYS, cents);
      }
      if (rest <= 0) continue;
      // Only delays longer than what has already passed are still possible.
      const possible = p.delays.filter((d) => d > p.late);
      const delay = possible.length ? possible[Math.floor(roll() * possible.length)] : Math.max(p.late, 0) + 7 + Math.floor(roll() * 21);
      add(delay - p.late, rest);
    }
    sums.forEach((s, w) => weeks[w].push(s));
  }
  return weeks.map((list, w) => {
    list.sort((a, b) => a - b);
    const at = (share: number) => list[Math.floor(share * (RUNS - 1))];
    return { from: addDays(today, w * 7), low: at(0.1), high: at(0.9), expected: Math.round(list.reduce((n, x) => n + x, 0) / RUNS) };
  });
}

/** Predicts each past payment using only what was known when it was sent, then compares it with what happened. */
export function backtest(history: PaidInvoice[]) {
  const errors: number[] = [], simple: number[] = [];
  for (const h of history) {
    const known = history.filter((x) => x.paid_on < h.due_on);
    if (known.length < ENOUGH_HISTORY) continue;
    const actual = lateness(h);
    errors.push(Math.abs(actual - median(delaysFor(h.client_id, known))));
    simple.push(Math.abs(actual)); // what you get by assuming everyone pays on the due date
  }
  const mean = (l: number[]) => Math.round((l.reduce((n, x) => n + x, 0) / l.length) * 10) / 10;
  return errors.length ? { invoices: errors.length, daysOff: mean(errors), simpleDaysOff: mean(simple) } : null;
}
