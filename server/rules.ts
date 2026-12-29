// The rules engine. Pure functions only: no AI, no database, no clock.
// Everything the agent is allowed to do on its own is decided here.
import { addBusinessDays, daysBetween, longDate } from './dates.ts';
import type { Group } from './habits.ts';

export type Stage = 'checkin' | 'friendly' | 'firm' | 'final';
export type Mode = 'manual' | 'autopilot';
export type Hold = 'claimed_paid' | 'review' | 'owner' | null;
export interface PromiseFacts { id: number; amount_cents: number; paid_cents: number; due_on: string; state: string }
export interface InvoiceFacts {
  due_on: string;
  collectible: number; // unpaid and not disputed, in cents
  hold: Hold;
  promises: PromiseFacts[];
  lastContact: string | null;
  clientContact?: string | null; // last email to this client about a different invoice
  waitingDraft: boolean;
  usedStages: string[];
  usedFollowups: number[];
  offeredOn: string | null; // a payment plan the client has not answered yet
  group: Group;
}
export interface Check { text: string; ok: boolean }
export type Decision =
  | { do: 'nothing'; why: string; checks: Check[] }
  | { do: 'reminder'; stage: Stage; why: string; checks: Check[] }
  | { do: 'followup'; promise: PromiseFacts; why: string; checks: Check[] };

export const MIN_DAYS_BETWEEN_REMINDERS = 3;
export const CHECKIN_DAYS_BEFORE = 7;
export const MAX_BROKEN_PROMISES = 2;
const DAYS_TO_ANSWER_OFFER = 5;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

// Clients who usually pay on time get four extra days before the tone becomes firm.
export const firmFrom = (group: Group) => (group === 'on_time' ? 12 : 8);

export function stageFor(daysOverdue: number, group: Group = 'mixed'): Stage | null {
  if (daysOverdue < -CHECKIN_DAYS_BEFORE) return null;
  if (daysOverdue <= 0) return 'checkin';
  if (daysOverdue < firmFrom(group)) return 'friendly';
  if (daysOverdue <= 21) return 'firm';
  return 'final';
}

export function isMissed(p: PromiseFacts, today: string, graceDays: number) {
  return p.state === 'active' && p.paid_cents < p.amount_cents && today > addBusinessDays(p.due_on, graceDays);
}
export const brokenPromises = (list: PromiseFacts[]) => list.filter((p) => p.state === 'missed' || p.state === 'late').length;

/** Looks at one invoice and returns one action. `checks` lists every rule it went through, for the trace. */
export function decide(inv: InvoiceFacts, today: string, graceDays: number): Decision {
  const checks: Check[] = [];
  const pass = (text: string) => { checks.push({ text, ok: true }); };
  const stop = (text: string, why = text): Decision => { checks.push({ text, ok: false }); return { do: 'nothing', why, checks }; };

  if (inv.collectible <= 0) return stop('Nothing left to collect');
  pass('There is money to collect');
  if (inv.hold === 'claimed_paid') return stop('Client says it is paid. Waiting for the owner to check');
  if (inv.hold === 'review') return stop('A reply needs the owner first');
  if (inv.hold === 'owner') return stop('The owner has taken over this invoice');
  if (inv.waitingDraft) return stop('A draft is already waiting for approval');
  pass('Nothing is waiting for the owner');

  // A missed promise comes first, and is the one case allowed inside the 3-day gap.
  const missed = inv.promises.find(
    (p) => (p.state === 'missed' || isMissed(p, today, graceDays)) && p.paid_cents < p.amount_cents && !inv.usedFollowups.includes(p.id),
  );
  if (missed) {
    const why = `Payment promised for ${longDate(missed.due_on)} did not arrive`;
    pass(`${why}, and the grace period is over`);
    return { do: 'followup', promise: missed, why, checks };
  }
  const active = inv.promises.find((p) => p.state === 'active' && !isMissed(p, today, graceDays));
  if (active) return stop(`Waiting for the payment promised for ${longDate(active.due_on)}`);
  pass('No promise is still open');
  if (inv.offeredOn && daysBetween(inv.offeredOn, today) < DAYS_TO_ANSWER_OFFER) return stop('Waiting for an answer to the payment plan offer');

  const overdue = daysBetween(inv.due_on, today);
  const stage = stageFor(overdue, inv.group);
  if (!stage) return stop(`Not due for ${days(-overdue)}`, 'Not due yet');
  const when = overdue > 0 ? `${days(overdue)} overdue` : overdue === 0 ? 'Due today' : `Due in ${days(-overdue)}`;
  pass(`${when}, so the stage is ${stage === 'checkin' ? 'check-in' : stage}${stage === 'friendly' && overdue >= 8 ? ' (this client usually pays on time)' : ''}`);
  if (inv.lastContact && daysBetween(inv.lastContact, today) < MIN_DAYS_BETWEEN_REMINDERS) {
    return stop(`Contacted in the last ${MIN_DAYS_BETWEEN_REMINDERS} days`);
  }
  if (inv.clientContact === today) return stop('This client already got an email today about another invoice');
  pass(`Not contacted in the last ${MIN_DAYS_BETWEEN_REMINDERS} days`);
  if (inv.usedStages.includes(stage)) {
    return stop(stage === 'final' ? 'Final notice done. The owner takes over' : `The ${stage === 'checkin' ? 'check-in' : `${stage} reminder`} is already done`);
  }
  pass('This stage has not been used before');
  return { do: 'reminder', stage, why: when, checks };
}

// What the agent may send without asking. Everything else waits for the owner.
export function maySendAlone(mode: Mode, d: Pick<Decision, 'do'> & { stage?: Stage }) {
  if (mode !== 'autopilot') return false;
  return d.do === 'followup' || (d.do === 'reminder' && d.stage !== 'final');
}
