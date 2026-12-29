// Plain versions of every email. Gemini writes the real wording. If its text breaks a rule, or it is
// not available, one of these is sent instead.
import { longDate } from './dates.ts';
import { money } from './money.ts';
import type { Group } from './habits.ts';
import type { Instalment } from './plans.ts';
import type { Stage } from './rules.ts';

export interface DraftFacts { agency: string; contact: string; number: string; currency: string; due_on: string }
const first = (name: string) => name.split(' ')[0];
const wrap = (f: DraftFacts, body: string) => `Hi ${first(f.contact)},\n\n${body}\n\nBest regards,\n${f.agency}`;

export function reminder(stage: Stage, f: DraftFacts, cents: number, disputedCents = 0, group: Group = 'mixed') {
  const amount = money(cents, f.currency);
  const due = longDate(f.due_on);
  const aside = disputedCents ? ` This does not include the ${money(disputedCents, f.currency)} you questioned, which we are looking at separately.` : '';
  // The check-in fits the client: short for those who pay on time, and a request for a date for those who do not.
  const checkin = `Invoice ${f.number} for ${amount} is due on ${due}.${aside} ` + (group === 'on_time'
    ? 'There is nothing you need to do now. If anything is missing, just let me know.'
    : group === 'late'
      ? 'To help us plan, could you reply with the date you expect to pay?\n\nIf you need anything from us first, such as a purchase order number, please tell me now so it does not cause a delay.'
      : 'I wanted to check that it reached the right person and has everything you need.\n\nIf anything is missing, such as a purchase order number, please tell me and I will sort it out.');
  const text = {
    checkin,
    friendly: `A quick reminder that ${amount} on invoice ${f.number} was due on ${due}.${aside}\n\nIf it is already on its way, thank you. If not, could you reply with the date you expect to pay?`,
    firm: `Invoice ${f.number} is still open. ${amount} was due on ${due}, and we have not received it.${aside}\n\nPlease arrange payment this week, or reply with a firm payment date. If something about the invoice is holding it up, tell us and we will sort it out.`,
    final: `This is our final notice for invoice ${f.number}. ${amount} was due on ${due} and remains unpaid after our earlier reminders.${aside}\n\nPlease pay within 7 days, or contact us before then to agree a plan. We value working with you and would like to settle this directly.`,
  }[stage];
  const subject = { checkin: `Invoice ${f.number}: due on ${due}`, friendly: `Invoice ${f.number}: payment reminder`, firm: `Invoice ${f.number} is overdue`, final: `Final notice for invoice ${f.number}` }[stage];
  return { subject, body: wrap(f, text) };
}

export function followup(f: DraftFacts, cents: number, promisedFor: string) {
  return {
    subject: `Invoice ${f.number}: the payment planned for ${longDate(promisedFor)}`,
    body: wrap(f, `You told us to expect ${money(cents, f.currency)} for invoice ${f.number} on ${longDate(promisedFor)}. It has not reached us yet.\n\nHas it been sent? If the plan has changed, please reply with a new date.`),
  };
}

export function replyFromPoints(f: DraftFacts, points: string[]) {
  return wrap(f, `Thank you for getting back to us about invoice ${f.number}.\n\n${points.join('\n\n')}`);
}

export const schedule = (list: Instalment[], currency: string) => list.map((p) => `${money(p.amount_cents, currency)} on ${longDate(p.due_on)}`).join('\n');

/** Applies confirmed preferences to the plain versions. Gemini gets the same list in its instructions. */
export function withStyle(body: string, style: string[]) {
  const wants = (words: RegExp) => style.some((s) => words.test(s));
  const [hello, ...rest] = body.split('\n\n'), sign = rest.pop()!;
  let middle = rest;
  if (wants(/short|brief|concise/i) && middle.length > 1 && middle.every((p) => !p.includes('\n'))) middle = middle.slice(0, 1).concat(middle.filter((p, i) => i > 0 && /\?/.test(p)).slice(0, 1));
  if (wants(/soft|warm|friendl|gentl|polite/i)) middle = ['I hope you are well.', ...middle];
  return [hello, ...middle, sign].join('\n\n');
}
