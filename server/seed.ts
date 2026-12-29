// Made-up data for the demo. Dates are relative, so the demo always looks current.
import type { Query } from './db.ts';
import { addDays, todayIn, weekday } from './dates.ts';
import * as drafts from './drafts.ts';
import { addDocument } from './evidence.ts';
import type { Workspace } from './store.ts';

const AGENCY = 'Kestrel & Finch Studio';
interface SeedInvoice {
  client: string; contact: string; number: string; overdue: number; items: [string, number][];
  sent?: { stage: 'friendly' | 'firm'; daysAgo: number }[]; promise?: { amount: number; inDays: number; quote: string; daysAgo: number }; paid?: { amount: number; daysAgo: number };
  history?: number[]; // days late for past invoices, oldest first
  brokenBefore?: number; documents?: [kind: 'contract' | 'email', title: string, body: string][];
}
const LARKSPUR: SeedInvoice['documents'] = [
  ['contract', 'Signed agreement, September', `Services agreement between Kestrel & Finch Studio and Larkspur Outdoor.

1. Scope. The studio will create brand guidelines covering logo, colour, type and tone of voice.

2. Homepage artwork. The homepage illustration set of six drawings is included in this agreement at a fixed fee of $1,000.

3. Launch. The studio will prepare campaign assets for email, social media and print.

4. Payment. Invoices are due 30 days after they are sent. The client will report any concern about an invoice within 10 days.`],
  ['email', 'Email from Maya, October', `Hi team,

The illustrations look great. We approve all six drawings for the homepage, please go ahead and publish them.

Maya`],
];
const TIDEWATER: SeedInvoice['documents'] = [
  ['contract', 'Statement of work, August', `Statement of work for Tidewater Clinics.

1. The studio will redesign the patient portal, including sign in, bookings and messages.

2. Usability testing with eight patients is included after the redesign.`],
  ['email', 'Email from Owen, November', `Hello,

We have run out of time before launch, so please cancel the usability testing. We will only need the portal redesign.

Owen`],
];
const INVOICES: SeedInvoice[] = [
  { client: 'Larkspur Outdoor', contact: 'Maya Lindqvist', number: 'INV-1042', overdue: 5, items: [['Brand guidelines', 2600], ['Homepage illustration set', 1000], ['Launch campaign assets', 1200]], history: [2, 6, 5, 4], documents: LARKSPUR },
  { client: 'Tidewater Clinics', contact: 'Owen Adeyemi', number: 'INV-1038', overdue: 12, items: [['Patient portal redesign', 6400], ['Usability testing', 1850]], sent: [{ stage: 'friendly', daysAgo: 8 }], history: [1, 0, 2, 3, 1], documents: TIDEWATER },
  { client: 'Quillon Books', contact: 'Sofia Marchetti', number: 'INV-1029', overdue: 27, items: [['Autumn catalogue design', 3900]], sent: [{ stage: 'friendly', daysAgo: 24 }, { stage: 'firm', daysAgo: 15 }], history: [12, 9, 15, 10], brokenBefore: 2 },
  { client: 'Marrow & Pine', contact: 'Tomas Berg', number: 'INV-1035', overdue: 9, items: [['Online store build', 7200], ['Product photography', 1800]], sent: [{ stage: 'friendly', daysAgo: 5 }], promise: { amount: 4500, inDays: 1, daysAgo: 4, quote: 'We can send $4,500 on Tuesday' }, history: [6, 8, 5] },
  { client: 'Osei Ceramics', contact: 'Abena Osei', number: 'INV-1040', overdue: 3, items: [['Packaging design', 2150]], history: [3] },
  { client: 'Fennimore Travel', contact: 'Lucas Hart', number: 'INV-1047', overdue: -6, items: [['Booking flow prototype', 5300], ['Icon set', 700]], history: [0, 1, 2, 0] },
  { client: 'Halden Robotics', contact: 'Ingrid Solberg', number: 'INV-1048', overdue: -5, items: [['Spare parts catalogue', 3200]], history: [1, 2, 0] },
  { client: 'Halden Robotics', contact: 'Ingrid Solberg', number: 'INV-1049', overdue: -19, items: [['Product launch page', 1450]] },
  { client: 'Halden Robotics', contact: 'Ingrid Solberg', number: 'INV-1031', overdue: 20, items: [['Trade show website', 4600]], sent: [{ stage: 'friendly', daysAgo: 16 }], paid: { amount: 4600, daysAgo: 6 } },
];

export async function seedDemo(q: Query, id: string) {
  // Start on a Monday, so "Friday" in the sample replies is always four days away.
  const now = todayIn('UTC');
  const start = addDays(now, -((weekday(now) + 6) % 7));
  const day = (ago: number) => addDays(start, -ago);
  await q(`insert into workspaces (id, kind, agency, mode, demo_date) values ($1,'demo',$2,'autopilot',$3)`, [id, AGENCY, start]);

  let past = 1001;
  for (const s of INVOICES) {
    const [first, last] = s.contact.toLowerCase().split(' ');
    const email = `${first}.${last}@${s.client.toLowerCase().replace(/[^a-z]+/g, '-')}.example`;
    const [c] = await q('insert into clients (workspace, name, contact, email) values ($1,$2,$3,$4) on conflict (workspace, email) do update set name = excluded.name returning id', [id, s.client, s.contact, email]);
    const [inv] = await q('insert into invoices (workspace, client_id, number, issued_on, due_on, paid_cents) values ($1,$2,$3,$4,$5,$6) returning id',
      [id, c.id, s.number, day(s.overdue + 30), day(s.overdue), (s.paid?.amount ?? 0) * 100]);
    const facts = { agency: AGENCY, contact: s.contact, number: s.number, currency: 'USD', due_on: day(s.overdue) };
    const total = s.items.reduce((n, i) => n + i[1], 0) * 100;
    for (const [i, [text, amount]] of s.items.entries()) {
      await q('insert into invoice_items (invoice_id, position, description, amount_cents) values ($1,$2,$3,$4)', [inv.id, i + 1, text, amount * 100]);
    }
    for (const [kind, title, body] of s.documents ?? []) await addDocument(q, { id } as Workspace, inv.id, { kind, title, body });
    for (const [n, late] of (s.history ?? []).entries()) {
      // Past invoices, about one a month, already paid. They teach the agent how this client pays.
      const due = day(45 + 31 * (s.history!.length - 1 - n)), amount = 1200_00 + ((past * 137) % 24) * 100_00;
      const [old] = await q('insert into invoices (workspace, client_id, number, issued_on, due_on, paid_cents) values ($1,$2,$3,$4,$5,$6) returning id', [id, c.id, `INV-${past++}`, addDays(due, -30), due, amount]);
      await q('insert into invoice_items (invoice_id, position, description, amount_cents) values ($1,1,$2,$3)', [old.id, 'Design work', amount]);
      await q('insert into payments (invoice_id, amount_cents, on_date) values ($1,$2,$3)', [old.id, amount, addDays(due, late)]);
      if (n < (s.brokenBefore ?? 0)) await q(`insert into promises (invoice_id, amount_cents, paid_cents, due_on, state, quote) values ($1,$2,$2,$3,'late','We will pay this week')`, [old.id, amount, addDays(due, 4)]);
    }
    for (const m of s.sent ?? []) {
      const { subject, body } = drafts.reminder(m.stage, facts, total);
      await q(`insert into actions (workspace, invoice_id, kind, stage, subject, body, amount_cents, reason, unique_key, state, on_date) values ($1,$2,'reminder',$3,$4,$5,$6,$7,$8,'sent',$9)`,
        [id, inv.id, m.stage, subject, body, total, `${s.overdue - m.daysAgo} days overdue`, `reminder:${inv.id}:${m.stage}`, day(m.daysAgo)]);
      await q(`insert into messages (workspace, invoice_id, direction, subject, body, on_date, processed) values ($1,$2,'out',$3,$4,$5,true)`, [id, inv.id, subject, body, day(m.daysAgo)]);
      await note(q, id, inv.id, day(m.daysAgo), 'agent', `Sent the ${m.stage} reminder`, `${s.overdue - m.daysAgo} days overdue`);
    }
    if (s.promise) {
      const p = s.promise, body = `Hi,\n\nSorry for the delay. ${p.quote}. I will confirm the rest after that.\n\n${s.contact.split(' ')[0]}`;
      const analysis = { unclear: false, unclear_reason: '', promises: [{ quote: p.quote, amount_kind: 'exact', amount: p.amount, date: addDays(start, p.inDays) }], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [], more_time: { asked: false, quote: '', instalments: 0, days: 0 }, accepts_offer: { accepted: false, quote: '' } };
      const [m] = await q(`insert into messages (workspace, invoice_id, direction, from_email, subject, body, on_date, processed, analysis, read_by, problems) values ($1,$2,'in',$3,$4,$5,$6,true,$7,'sample','[]') returning id`,
        [id, inv.id, email, `Re: Invoice ${s.number}: payment reminder`, body, day(p.daysAgo), JSON.stringify(analysis)]);
      await q('insert into promises (invoice_id, message_id, amount_cents, due_on, quote) values ($1,$2,$3,$4,$5)', [inv.id, m.id, p.amount * 100, addDays(start, p.inDays), p.quote]);
      await note(q, id, inv.id, day(p.daysAgo), 'agent', `Recorded a promise of $${p.amount.toLocaleString('en-US')}`, `"${p.quote}"`);
    }
    if (s.paid) {
      await q('insert into payments (invoice_id, amount_cents, on_date, after_contact) values ($1,$2,$3,true)', [inv.id, s.paid.amount * 100, day(s.paid.daysAgo)]);
      await note(q, id, inv.id, day(s.paid.daysAgo), 'owner', `Recorded a payment of $${s.paid.amount.toLocaleString('en-US')}`, 'Invoice fully paid');
    }
  }
}

const note = (q: Query, w: string, inv: number, on: string, actor: string, what: string, why: string) =>
  q('insert into activity (workspace, invoice_id, on_date, actor, what, why) values ($1,$2,$3,$4,$5,$6)', [w, inv, on, actor, what, why]);
