// The rules engine. Pure functions only: no AI, no database, no clock.
// Everything the agent is allowed to do on its own is decided here.
import { addBusinessDays, daysBetween, longDate } from './dates.ts';

export type Stage = 'friendly' | 'firm' | 'final';
export type Mode = 'manual' | 'autopilot';
export interface PromiseFacts { id: number; amount_cents: number; paid_cents: number; due_on: string; state: string }
export interface InvoiceFacts {
  due_on: string;
  collectible: number; // unpaid and not disputed, in cents
  hold: 'claimed_paid' | 'review' | null;
  promises: PromiseFacts[];
  lastContact: string | null;
  waitingDraft: boolean;
  usedStages: string[];
  usedFollowups: number[];
}
export type Decision =
  | { do: 'nothing'; why: string }
  | { do: 'reminder'; stage: Stage; why: string }
  | { do: 'followup'; promise: PromiseFacts; why: string };

export const MIN_DAYS_BETWEEN_REMINDERS = 3;
const nothing = (why: string): Decision => ({ do: 'nothing', why });
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

export function stageFor(daysOverdue: number): Stage | null {
  if (daysOverdue < 1) return null;
  if (daysOverdue <= 7) return 'friendly';
  if (daysOverdue <= 21) return 'firm';
  return 'final';
}

export function isMissed(p: PromiseFacts, today: string, graceDays: number) {
  return p.state === 'active' && p.paid_cents < p.amount_cents && today > addBusinessDays(p.due_on, graceDays);
}

export function decide(inv: InvoiceFacts, today: string, graceDays: number): Decision {
  if (inv.collectible <= 0) return nothing('Nothing left to collect');
  if (inv.hold === 'claimed_paid') return nothing('Client says it is paid. Waiting for the owner to check');
  if (inv.hold === 'review') return nothing('A reply needs the owner first');
  if (inv.waitingDraft) return nothing('A draft is already waiting for approval');

  // A missed promise comes first, and is the one case allowed inside the 3-day gap.
  const missed = inv.promises.find(
    (p) => (p.state === 'missed' || isMissed(p, today, graceDays)) && p.paid_cents < p.amount_cents && !inv.usedFollowups.includes(p.id),
  );
  if (missed) {
    return { do: 'followup', promise: missed, why: `Payment promised for ${longDate(missed.due_on)} did not arrive` };
  }
  const active = inv.promises.find((p) => p.state === 'active' && !isMissed(p, today, graceDays));
  if (active) return nothing(`Waiting for the payment promised for ${longDate(active.due_on)}`);

  const overdue = daysBetween(inv.due_on, today);
  const stage = stageFor(overdue);
  if (!stage) return nothing('Not due yet');
  if (inv.lastContact && daysBetween(inv.lastContact, today) < MIN_DAYS_BETWEEN_REMINDERS) {
    return nothing(`Contacted in the last ${MIN_DAYS_BETWEEN_REMINDERS} days`);
  }
  if (inv.usedStages.includes(stage)) {
    return nothing(stage === 'final' ? 'Final notice done. The owner takes over' : `The ${stage} reminder is already done`);
  }
  return { do: 'reminder', stage, why: `${days(overdue)} overdue` };
}

// What the agent may send without asking. Everything else waits for the owner.
export function maySendAlone(mode: Mode, d: Decision) {
  if (mode !== 'autopilot') return false;
  return d.do === 'followup' || (d.do === 'reminder' && d.stage !== 'final');
}
