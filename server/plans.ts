// Payment plans. Code works out every amount and date, and never goes past the owner's limits.
import { addBusinessDays, addDays, daysBetween, weekdayOnOrBefore } from './dates.ts';

export interface Limits { maxInstalments: number; maxDays: number; minFirstPct: number }
export interface Instalment { amount_cents: number; due_on: string }
/** What the client asked for. 0 means they did not say. */
export interface Ask { instalments: number; days: number }
export interface Offer { instalments: Instalment[]; withinLimits: boolean; notes: string[] }

export const MAX_ROUNDS = 3;
const FIRST_PAYMENT_AFTER = 3; // business days

export function makeOffer(total: number, today: string, ask: Ask, limits: Limits, round: number): Offer {
  const notes: string[] = [];
  let withinLimits = true;

  let count = ask.instalments || limits.maxInstalments;
  if (count > limits.maxInstalments) {
    withinLimits = false;
    notes.push(`The client asked for ${count} instalments. The limit is ${limits.maxInstalments}`);
    count = limits.maxInstalments;
  }
  // Without a request, start with a shorter plan and give more time in each round.
  let span = ask.days || Math.round((limits.maxDays * Math.min(round + 1, MAX_ROUNDS + 1)) / (MAX_ROUNDS + 1));
  if (span > limits.maxDays) {
    withinLimits = false;
    notes.push(`The client asked for ${span} days. The limit is ${limits.maxDays}`);
    span = limits.maxDays;
  }
  count = Math.max(1, Math.min(count, Math.floor(total / 100) || 1));

  // The first payment is never below the owner's minimum. The rest is split evenly, to the cent.
  const first = count === 1 ? total : Math.max(Math.ceil(total / count), Math.ceil((total * limits.minFirstPct) / 100));
  const others = count - 1, each = others ? Math.floor((total - first) / others) : 0;
  const start = count === 1 ? weekdayOnOrBefore(addDays(today, span)) : addBusinessDays(today, FIRST_PAYMENT_AFTER);
  const end = addDays(today, span);
  const gap = others ? Math.max(1, Math.floor(daysBetween(start, end) / others)) : 0;
  const instalments = Array.from({ length: count }, (_, i) => ({
    amount_cents: i === 0 ? first : i === others ? total - first - each * (others - 1) : each,
    due_on: i === 0 ? start : weekdayOnOrBefore(addDays(start, gap * i)),
  }));
  return { instalments, withinLimits, notes };
}

/** Checked again just before sending. A plan that fails is never sent by the agent. */
export function planIsAllowed(list: Instalment[], total: number, today: string, limits: Limits) {
  return list.length >= 1 && list.length <= limits.maxInstalments
    && list.every((p) => p.amount_cents > 0 && p.due_on >= today && daysBetween(today, p.due_on) <= limits.maxDays)
    && list.reduce((n, p) => n + p.amount_cents, 0) === total
    && (list.length === 1 || list[0].amount_cents * 100 >= total * limits.minFirstPct);
}
