// Fixed email templates. Reminders always use these, so an amount in a reminder can never be made up.
import { longDate } from './dates.ts';
import { money } from './money.ts';
import type { Stage } from './rules.ts';

export interface DraftFacts { agency: string; contact: string; number: string; currency: string; due_on: string }
const first = (name: string) => name.split(' ')[0];
const wrap = (f: DraftFacts, body: string) => `Hi ${first(f.contact)},\n\n${body}\n\nBest regards,\n${f.agency}`;

export function reminder(stage: Stage, f: DraftFacts, cents: number, disputedCents = 0) {
  const amount = money(cents, f.currency);
  const due = longDate(f.due_on);
  const aside = disputedCents ? ` This does not include the ${money(disputedCents, f.currency)} you questioned, which we are looking at separately.` : '';
  const text = {
    friendly: `A quick reminder that ${amount} on invoice ${f.number} was due on ${due}.${aside}\n\nIf it is already on its way, thank you. If not, could you reply with the date you expect to pay?`,
    firm: `Invoice ${f.number} is still open. ${amount} was due on ${due}, and we have not received it.${aside}\n\nPlease arrange payment this week, or reply with a firm payment date. If something about the invoice is holding it up, tell us and we will sort it out.`,
    final: `This is our final notice for invoice ${f.number}. ${amount} was due on ${due} and remains unpaid after our earlier reminders.${aside}\n\nPlease pay within 7 days, or contact us before then to agree a plan. We value working with you and would like to settle this directly.`,
  }[stage];
  const subject = { friendly: `Invoice ${f.number}: payment reminder`, firm: `Invoice ${f.number} is overdue`, final: `Final notice for invoice ${f.number}` }[stage];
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
