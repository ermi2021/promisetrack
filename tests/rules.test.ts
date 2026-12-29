import { describe, expect, it } from 'vitest';
import { addBusinessDays } from '../server/dates.ts';
import { decide, isMissed, maySendAlone, stageFor, type InvoiceFacts } from '../server/rules.ts';

const TODAY = '2027-01-12'; // a Tuesday
const invoice = (over: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  due_on: '2027-01-07', collectible: 100_00, hold: null, promises: [], lastContact: null, waitingDraft: false, usedStages: [], usedFollowups: [], offeredOn: null, group: 'mixed', ...over,
});
const promise = (due_on: string, over = {}) => ({ id: 1, amount_cents: 50_00, paid_cents: 0, due_on, state: 'active', ...over });

describe('reminder stages', () => {
  it.each([[-8, null], [-7, 'checkin'], [0, 'checkin'], [1, 'friendly'], [7, 'friendly'], [8, 'firm'], [21, 'firm'], [22, 'final']])('%i days overdue is %s', (d, s) => expect(stageFor(d)).toBe(s));
});

describe('grace period', () => {
  it('skips the weekend', () => expect(addBusinessDays('2027-01-08', 1)).toBe('2027-01-11'));
  it('a Friday promise is missed on Tuesday, not Monday', () => {
    expect(isMissed(promise('2027-01-08'), '2027-01-11', 1)).toBe(false);
    expect(isMissed(promise('2027-01-08'), '2027-01-12', 1)).toBe(true);
  });
  it('a paid promise is never missed', () => expect(isMissed(promise('2027-01-01', { paid_cents: 50_00 }), TODAY, 1)).toBe(false));
});

describe('decide', () => {
  const act = (over: Partial<InvoiceFacts>) => decide(invoice(over), TODAY, 1).do;
  it('reminds about an overdue invoice', () => expect(decide(invoice(), TODAY, 1)).toMatchObject({ do: 'reminder', stage: 'friendly' }));
  it('never chases a paid or fully disputed invoice', () => expect(act({ collectible: 0 })).toBe('nothing'));
  it('waits when the client says it is paid', () => expect(act({ hold: 'claimed_paid' })).toBe('nothing'));
  it('waits when a reply needs review', () => expect(act({ hold: 'review' })).toBe('nothing'));
  it('waits during an active promise', () => expect(act({ promises: [promise('2027-01-15')] })).toBe('nothing'));
  it('leaves 3 days between reminders', () => {
    expect(act({ lastContact: '2027-01-10' })).toBe('nothing');
    expect(act({ lastContact: '2027-01-09' })).toBe('reminder');
  });
  it('never repeats a stage', () => expect(act({ usedStages: ['friendly'] })).toBe('nothing'));
  it('follows up a missed promise even inside the 3-day gap', () => expect(act({ promises: [promise('2027-01-08')], lastContact: '2027-01-11' })).toBe('followup'));
  it('follows up once per promise, so a second missed promise still counts', () => {
    const both = [promise('2027-01-05', { state: 'missed' }), promise('2027-01-08', { id: 2 })];
    expect(decide(invoice({ promises: both, usedFollowups: [1] }), TODAY, 1)).toMatchObject({ do: 'followup', promise: { id: 2 } });
  });
});

describe('what may be sent alone', () => {
  const reminder = (stage: any) => ({ do: 'reminder' as const, stage, why: '' });
  it('manual mode sends nothing', () => expect(maySendAlone('manual', reminder('friendly'))).toBe(false));
  it('autopilot sends friendly and firm', () => expect(['friendly', 'firm'].every((s) => maySendAlone('autopilot', reminder(s)))).toBe(true));
  it('a final notice always waits for the owner', () => expect(maySendAlone('autopilot', reminder('final'))).toBe(false));
});
