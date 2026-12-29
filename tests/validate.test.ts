import { describe, expect, it } from 'vitest';
import { check, draftIsSafe, reminderIsSafe, type Analysis } from '../server/ai/validate.ts';
import { readInvoices } from '../server/csv.ts';
import { buildEmail, newText, recipientAllowed } from '../server/google/gmail.ts';

const facts = { balance: 4800_00, today: '2027-01-11', items: [2600_00, 1000_00, 1200_00].map((amount_cents, i) => ({ position: i + 1, amount_cents })) };
const base: Analysis = { unclear: false, unclear_reason: '', promises: [], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [], more_time: { asked: false, quote: '', instalments: 0, days: 0 }, accepts_offer: { accepted: false, quote: '' } };
const p = (over = {}) => ({ quote: 'pay half Friday', amount_kind: 'fraction' as const, amount: 0.5, date: '2027-01-15', ...over });
const problems = (a: Partial<Analysis>, email = "We'll pay half Friday") => check({ ...base, ...a }, email, facts).problems;

describe('checking the AI', () => {
  it('works out "half" in code', () => expect(check({ ...base, promises: [p()] }, "We'll pay half Friday", facts).reading.promises[0].amount_cents).toBe(2400_00));
  it('works out "the rest" after an exact amount', () => {
    const r = check({ ...base, promises: [p({ amount_kind: 'exact', amount: 500 }), p({ amount_kind: 'full_balance', amount: 0 })] }, 'pay half Friday', facts);
    expect(r.reading.promises.map((x) => x.amount_cents)).toEqual([500_00, 4300_00]);
  });
  it('leaves disputed lines out of "the rest"', () => {
    const r = check({ ...base, promises: [p({ amount_kind: 'full_balance', amount: 0 })], disputes: [{ quote: 'half', item_numbers: [2], reason: '' }] }, 'pay half Friday', facts);
    expect(r.reading.promises[0].amount_cents).toBe(3800_00);
  });
  it.each(['Maybe we could do Friday, depends on our client.', 'Hopefully we can do Friday.', 'If our client pays us, we could do Friday.'])('does not treat "%s" as a promise', (email) =>
    expect(problems({ promises: [p({ quote: 'do Friday' })] }, email)).toContain('The client is not certain about paying'));
  it('is not confused by "maybe" in another sentence', () =>
    expect(problems({ promises: [p()] }, "Maybe you missed my last email. We'll pay half Friday.")).toEqual([]));
  it('accepts curly quotes', () => expect(problems({ promises: [p({ quote: "We'll pay half" })] }, 'We\u2019ll pay half Friday')).toEqual([]));
  it('rejects invented evidence', () => expect(problems({ promises: [p({ quote: 'pay everything' })] })[0]).toMatch(/not in the email/));
  it('rejects past dates', () => expect(problems({ promises: [p({ date: '2027-01-08' })] })[0]).toMatch(/not in the future/));
  it('rejects impossible dates', () => expect(problems({ promises: [p({ date: '2027-02-31' })] })[0]).toMatch(/not valid/));
  it('rejects more than the balance', () => expect(problems({ promises: [p({ amount_kind: 'exact', amount: 9000 })] })[0]).toMatch(/more than/));
  it('rejects a line that is not on the invoice', () => expect(problems({ disputes: [{ quote: 'half', item_numbers: [9], reason: '' }] })[0]).toMatch(/not on the invoice/));
  it('asks the owner when a client both paid and promises', () => expect(problems({ promises: [p()], already_paid: { claimed: true, quote: 'half' } })[0]).toMatch(/also promises/));
});

describe('checking drafts', () => {
  const text = 'Thank you for confirming the payment of $2,400 on Friday 15 January.';
  it('allows known amounts', () => expect(draftIsSafe(text, [2400_00])).toBe(true));
  it('blocks invented amounts', () => expect(draftIsSafe(text + ' We can offer $300 off.', [2400_00])).toBe(false));
  it('blocks links', () => expect(draftIsSafe(text + ' Pay at https://example.com', [2400_00])).toBe(false));
});

describe('checking reminders written by Gemini', () => {
  const ok = { subject: 'Invoice INV-1042', body: 'Hi Maya, a note that $4,800 on invoice INV-1042 was due on Wednesday. Could you tell us when to expect it?' };
  const safe = (over = {}) => reminderIsSafe({ ...ok, ...over }, 'INV-1042', 4800_00, [4800_00]);
  it('allows a correct one', () => expect(safe()).toBe(true));
  it('blocks a wrong amount', () => expect(safe({ body: ok.body.replace('4,800', '8,400') })).toBe(false));
  it('blocks a missing amount', () => expect(safe({ body: ok.body.replace('$4,800', 'the balance') })).toBe(false));
  it('blocks the wrong invoice', () => expect(safe({ body: ok.body.replace('INV-1042', 'INV-1043') })).toBe(false));
  it('blocks a wrong amount in the subject', () => expect(safe({ subject: 'You owe $9,000' })).toBe(false));
  it('blocks threats', () => expect(safe({ body: ok.body + ' We will take legal action.' })).toBe(false));
});

describe('email', () => {
  it('drops quoted history', () => expect(newText('Paid today.\n\nOn Mon, 4 Jan 2027 at 10:00, Studio <a@b.c> wrote:\n> We will pay Friday')).toBe('Paid today.'));
  it('blocks header injection', () => {
    const headers = buildEmail({ to: 'a@b.c\r\nBcc: x@y.z', subject: 'Hi\r\nBcc: x@y.z', body: 'x', threadId: null, replyTo: null }).split('\r\n\r\n')[0];
    expect(headers).not.toMatch(/^Bcc:/m);
  });
  it('sends to nobody until an address is approved', () => {
    delete process.env.ALLOWED_RECIPIENTS;
    expect(recipientAllowed('a@b.c')).toBe(false);
    process.env.ALLOWED_RECIPIENTS = 'A@b.c';
    expect(recipientAllowed('a@b.c')).toBe(true);
    delete process.env.ALLOWED_RECIPIENTS;
  });
});

describe('CSV import', () => {
  const head = 'invoice,client,contact,email,currency,issued,due,item,amount\n';
  it('groups lines and reads quoted commas', () => {
    const [i] = readInvoices(head + 'A1,"Pine, Ltd",Ana B,ana@pine.example,usd,2027-01-01,2027-01-31,Logo,"1,200.50"\nA1,"Pine, Ltd",Ana B,ana@pine.example,usd,2027-01-01,2027-01-31,Site,300');
    expect(i).toMatchObject({ client: 'Pine, Ltd', currency: 'USD', items: [{ cents: 1200_50 }, { cents: 300_00 }] });
  });
  it('names the row with a mistake', () => expect(() => readInvoices(head + 'A1,P,A,a@p.example,USD,2027-01-01,31/01/2027,Logo,10')).toThrow(/Row 2/));
});
