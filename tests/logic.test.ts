import { describe, expect, it } from 'vitest';
import { daysBetween, weekday } from '../server/dates.ts';
import { backtest, forecast, type PaidInvoice } from '../server/forecast.ts';
import { habitsOf } from '../server/habits.ts';
import { matchPayment, type BankLine, type OpenInvoice } from '../server/matching.ts';
import { makeOffer, planIsAllowed } from '../server/plans.ts';

const TODAY = '2027-01-11'; // a Monday
const limits = { maxInstalments: 3, maxDays: 60, minFirstPct: 25 };

describe('client groups', () => {
  const group = (delays: number[], kept = 0, broken = 0) => habitsOf(delays, kept, broken).group;
  it('needs three invoices to judge', () => expect(group([30, 30])).toBe('new'));
  it('up to 3 days late is on time', () => { expect(group([0, 3, 9])).toBe('on_time'); expect(group([4, 4, 4])).toBe('mixed'); });
  it('more than 7 days late is often late', () => { expect(group([7, 7, 7])).toBe('mixed'); expect(group([8, 8, 8])).toBe('late'); });
  it('breaking half the promises is often late', () => { expect(group([0, 0, 0], 1, 1)).toBe('late'); expect(group([0, 0, 0], 2, 1)).toBe('on_time'); });
  it('one very late invoice does not change the group', () => expect(group([1, 2, 60])).toBe('on_time'));
});

describe('payment plans', () => {
  it('always add up, stay in the limits and avoid weekends', () => {
    for (const total of [100_01, 999_99, 4800_00, 7333_33]) for (const instalments of [0, 1, 2, 3, 6, 12]) for (const days of [0, 10, 45, 60, 200]) for (const round of [1, 2, 3]) for (const minFirstPct of [10, 25, 50]) {
      const l = { ...limits, minFirstPct };
      const { instalments: list } = makeOffer(total, TODAY, { instalments, days }, l, round);
      expect(planIsAllowed(list, total, TODAY, l)).toBe(true);
      expect(list.every((p) => weekday(p.due_on) % 6 !== 0)).toBe(true);
    }
  });
  it('flags a request outside the limits', () => {
    expect(makeOffer(4800_00, TODAY, { instalments: 6, days: 0 }, limits, 1)).toMatchObject({ withinLimits: false, instalments: { length: 3 } });
    expect(makeOffer(4800_00, TODAY, { instalments: 0, days: 120 }, limits, 1).withinLimits).toBe(false);
    expect(makeOffer(4800_00, TODAY, { instalments: 2, days: 30 }, limits, 1)).toMatchObject({ withinLimits: true, instalments: { length: 2 } });
  });
  it('gives more time in each round', () => {
    const last = [1, 2, 3].map((r) => daysBetween(TODAY, makeOffer(4800_00, TODAY, { instalments: 0, days: 0 }, limits, r).instalments.at(-1)!.due_on));
    expect(last[0]).toBeLessThan(last[1]);
    expect(last[1]).toBeLessThan(last[2]);
  });
});

describe('bank matching', () => {
  const inv = (id: number, number: string, client: string, balance: number, expected: number[] = []): OpenInvoice => ({ id, number, client, currency: 'USD', balance, expected });
  const open = [inv(1, 'INV-1042', 'Larkspur Outdoor', 4800_00, [1600_00]), inv(2, 'INV-1043', 'Larkspur Outdoor', 700_00), inv(3, 'INV-1038', 'Tidewater Clinics', 8250_00), inv(4, 'INV-104', 'Osei Ceramics', 99_00)];
  const pay = (amount: number, reference = '', payer = 'Someone', over: Partial<BankLine> = {}) => matchPayment({ booked_on: TODAY, amount_cents: amount, currency: 'USD', payer, reference, ...over }, open);
  const ids = (r: ReturnType<typeof pay>) => r.parts.map((p) => p.invoice_id);

  it.each(['INV-1042', 'inv1042', 'Payment for invoice 1042', 'INV 1042 thanks'])('records a clear match: %s', (ref) => {
    const r = pay(4800_00, ref);
    expect(r.state).toBe('recorded'); expect(ids(r)).toEqual([1]);
  });
  it('does not confuse INV-104 with INV-1042', () => { expect(ids(pay(99_00, 'INV-104'))).toEqual([4]); expect(ids(pay(4800_00, 'INV-1042'))).toEqual([1]); });
  it('records a promised instalment', () => expect(pay(1600_00, 'INV-1042')).toMatchObject({ state: 'recorded', parts: [{ amount_cents: 1600_00 }] }));
  it('records one payment for two invoices', () => { const r = pay(5500_00, 'INV-1042 + INV-1043'); expect(r.state).toBe('recorded'); expect(ids(r)).toEqual([1, 2]); });
  it('asks about a transfer fee', () => expect(pay(8225_00, 'INV-1038')).toMatchObject({ state: 'suggested', parts: [{ amount_cents: 8225_00, fee_cents: 25_00 }] }));
  it('asks about any other part payment', () => expect(pay(5000_00, 'INV-1038')).toMatchObject({ state: 'suggested', parts: [{ fee_cents: 0 }] }));
  it('never records more than the balance', () => { const r = pay(9000_00, 'INV-1042'); expect(r.state).toBe('suggested'); expect(r.parts[0].amount_cents).toBe(4800_00); });
  it('asks when only the name and amount match', () => expect(pay(8250_00, 'design work', 'TIDEWATER CLINICS LTD').state).toBe('suggested'));
  it('finds a group from the name alone, but asks', () => expect(pay(5500_00, 'thanks', 'Larkspur Outdoor').state).toBe('suggested'));
  it('another currency never matches', () => expect(pay(4800_00, 'INV-1042', 'x', { currency: 'EUR' }).state).toBe('unmatched'));
  it('leaves unknown payments alone', () => { expect(pay(123_45, 'refund').state).toBe('unmatched'); expect(pay(-50_00, 'INV-1042').state).toBe('ignored'); });
});

describe('forecast', () => {
  const history: PaidInvoice[] = [];
  for (let i = 0; i < 6; i++) {
    const due = `2026-0${i + 3}-01`;
    history.push({ client_id: 1, due_on: due, paid_on: `2026-0${i + 3}-02` }, { client_id: 2, due_on: due, paid_on: `2026-0${i + 3}-${15 + (i % 3)}` });
  }
  const due = (client_id: number) => ({ client_id, due_on: TODAY, collectible: 1000_00, promises: [], keepRate: 1 });
  const total = (w: { expected: number }[]) => w.reduce((n, x) => n + x.expected, 0);

  it('puts a late payer later than a prompt one', () => {
    expect(forecast([due(1)], history, TODAY)[0].expected).toBe(1000_00);
    expect(forecast([due(2)], history, TODAY)[0].expected).toBe(0);
    expect(total(forecast([due(2)], history, TODAY))).toBe(1000_00);
  });
  it('uses the promised date when there is one', () => {
    const w = forecast([{ ...due(2), promises: [{ cents: 1000_00, due_on: '2027-02-10' }] }], history, TODAY);
    expect(w[4].expected).toBe(1000_00);
  });
  it('gives the same answer every time, with low <= high', () => {
    const run = () => forecast([due(1), due(2), due(9)], history, TODAY);
    expect(run()).toEqual(run());
    expect(run().every((w) => w.low <= w.high)).toBe(true);
  });
  it('beats assuming everyone pays on time', () => { const b = backtest(history)!; expect(b.daysOff).toBeLessThan(b.simpleDaysOff); });
});
