// The AI only proposes. This file decides whether its reading of an email can be trusted.
import { z } from 'zod';
import { addDays, isDate } from '../dates.ts';

export const Analysis = z.object({
  unclear: z.boolean(),
  unclear_reason: z.string(),
  promises: z.array(z.object({
    quote: z.string(),
    amount_kind: z.enum(['exact', 'fraction', 'full_balance']),
    amount: z.number(),
    date: z.string(),
  })),
  disputes: z.array(z.object({ quote: z.string(), item_numbers: z.array(z.number().int()), reason: z.string() })),
  already_paid: z.object({ claimed: z.boolean(), quote: z.string() }),
  questions: z.array(z.object({ quote: z.string() })),
  more_time: z.object({ asked: z.boolean(), quote: z.string(), instalments: z.number().int(), days: z.number().int() }),
  accepts_offer: z.object({ accepted: z.boolean(), quote: z.string() }),
});
export type Analysis = z.infer<typeof Analysis>;

export interface Reading {
  promises: { quote: string; amount_cents: number; due_on: string }[];
  disputes: { quote: string; items: number[]; reason: string }[];
  alreadyPaid: string | null;
  questions: string[];
  time: { quote: string; instalments: number; days: number } | null;
  accepted: string | null;
}
export interface Facts { balance: number; items: { position: number; amount_cents: number; state?: string }[]; today: string; openOffer?: boolean }

export const plain = (s: string) =>
  s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
const MAX_DAYS_AHEAD = 90;

// "Maybe Friday" is not a promise, whatever the model says. Looks at the whole sentence around the quote.
const NOT_CERTAIN = /\b(maybe|perhaps|possibly|probably|might|may be able|hopefully|hope to|try to|depends|depending|unless|if (we|our|my|the|they))\b/;
const isUncertain = (quote: string, text: string) =>
  text.split(/(?<=[.!?])\s+/).some((s) => (s.includes(plain(quote)) || plain(quote).includes(s)) && NOT_CERTAIN.test(s));

export function check(a: Analysis, email: string, facts: Facts): { reading: Reading; problems: string[] } {
  const problems: string[] = [];
  if (a.unclear) problems.push(a.unclear_reason || 'The reply is unclear');

  const text = plain(email);
  const quotes = [...a.promises, ...a.disputes, ...a.questions].map((x) => x.quote);
  if (a.already_paid.claimed) quotes.push(a.already_paid.quote);
  if (a.more_time.asked) quotes.push(a.more_time.quote);
  if (a.accepts_offer.accepted) quotes.push(a.accepts_offer.quote);
  if (quotes.some((q) => !q.trim() || !text.includes(plain(q)))) {
    problems.push('The evidence quoted by the AI is not in the email');
  }

  // Code does the arithmetic, not the model.
  // "The rest" never includes a line the client disputes.
  const contested = new Set(a.disputes.flatMap((d) => d.item_numbers));
  const disputed = facts.items.filter((i) => i.state === 'disputed' || (contested.has(i.position) && i.state !== 'credited')).reduce((n, i) => n + i.amount_cents, 0);
  let promised = 0;
  const promises = a.promises.map((p) => {
    const cents =
      p.amount_kind === 'exact' ? Math.round(p.amount * 100)
      : p.amount_kind === 'fraction' ? Math.round(facts.balance * p.amount)
      : facts.balance - disputed - promised;
    promised += cents;
    if (isUncertain(p.quote, text)) problems.push('The client is not certain about paying');
    if (!(cents > 0)) problems.push('The promised amount is not valid');
    if (!isDate(p.date)) problems.push('The promised date is not valid');
    else if (p.date <= facts.today) problems.push('The promised date is not in the future');
    else if (p.date > addDays(facts.today, MAX_DAYS_AHEAD)) problems.push(`The promised date is more than ${MAX_DAYS_AHEAD} days away`);
    return { quote: p.quote, amount_cents: cents, due_on: p.date };
  });
  if (promised > facts.balance) problems.push('The client promised more than the unpaid balance');

  const disputes = a.disputes.map((d) => {
    if (!d.item_numbers.length) problems.push('It is not clear which invoice line is disputed');
    if (d.item_numbers.some((n) => !facts.items.some((i) => i.position === n))) problems.push('The disputed line is not on the invoice');
    return { quote: d.quote, items: d.item_numbers, reason: d.reason };
  });
  if (a.already_paid.claimed && promises.length) {
    problems.push('The client says they paid and also promises a payment');
  }

  // Mixed messages about how to pay are for a person to sort out.
  if (a.more_time.asked && promises.length) problems.push('The client promises part of the money and asks for more time');
  if (a.accepts_offer.accepted) {
    if (!facts.openOffer) problems.push('The client agrees to something, but no payment plan is on offer');
    if (promises.length || disputes.length || a.already_paid.claimed || a.more_time.asked) problems.push('The client accepts the plan but adds something else');
  }
  const whole = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));

  return {
    reading: {
      time: a.more_time.asked ? { quote: a.more_time.quote, instalments: whole(a.more_time.instalments, 60), days: whole(a.more_time.days, 730) } : null,
      accepted: a.accepts_offer.accepted ? a.accepts_offer.quote : null,
      promises, disputes,
      alreadyPaid: a.already_paid.claimed ? a.already_paid.quote : null,
      questions: a.questions.map((q) => q.quote),
    },
    problems: [...new Set(problems)],
  };
}

// A drafted email may only mention amounts we gave it, and may not contain links.
export function draftIsSafe(body: string, allowedCents: number[]) {
  if (body.length < 40 || body.length > 1800 || /https?:|www\./i.test(body)) return false;
  const amounts = body.match(/(?:[$€£]|\b(?:USD|EUR|GBP)\s?)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|dollars|euros|pounds)\b/gi) ?? [];
  return amounts.every((m) => allowedCents.includes(Math.round(Number(m.replace(/[^\d.]/g, '')) * 100)));
}

// Reminders can go out without approval, so they must also state the right amount and invoice.
export function reminderIsSafe(d: { subject: string; body: string }, number: string, cents: number, allowedCents: number[]) {
  const amounts = [...`${d.subject}\n${d.body}`.matchAll(/[$€£]\s?(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Math.round(Number(m[1].replace(/,/g, '')) * 100));
  return draftIsSafe(d.body, allowedCents) && draftIsSafe(d.subject.padEnd(40), allowedCents) && d.subject.length <= 120 && !/[\r\n]/.test(d.subject)
    && d.body.includes(number) && amounts.includes(cents)
    && !/\b(lawyer|legal action|court|sue|debt collector|collection agency|late fee|penalty|interest|discount)\b/i.test(d.body);
}
