// Bank statement import. Clear matches are recorded in Autopilot, and the owner decides the rest.
import { createHash } from 'node:crypto';
import type { Db, Query } from './db.ts';
import { matchPayment, type BankLine, type Match, type OpenInvoice, type Part } from './matching.ts';
import { money } from './money.ts';
import { recordPayment } from './payments.ts';
import { BadRequest, loadInvoices, log, NotFound, type Workspace } from './store.ts';
import { saveTrace } from './trace.ts';

async function openInvoices(q: Query, w: Workspace): Promise<OpenInvoice[]> {
  return (await loadInvoices(q, w)).filter((i) => i.balance > 0).map((i) => ({
    id: i.id, number: i.number, client: i.client, currency: i.currency, balance: i.balance,
    // Amounts we are already expecting: promises, instalments, and everything that is not disputed.
    expected: [...i.promises.filter((p) => ['active', 'missed'].includes(p.state)).map((p) => p.amount_cents - p.paid_cents), i.collectible].filter((n) => n > 0 && n < i.balance),
  }));
}

export async function importBankLines(db: Db, w: Workspace, lines: (BankLine & { id?: string })[]) {
  const result = { recorded: 0, suggested: 0, unmatched: 0, ignored: 0, duplicates: 0 };
  const seen = new Map<string, number>();
  for (const line of lines) {
    // Two identical payments in one file are both real. The same file imported again is not.
    const key = line.id ? `id:${line.id}` : [line.booked_on, line.amount_cents, line.currency, line.payer.toLowerCase(), line.reference.toLowerCase()].join('|');
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    const fingerprint = createHash('sha256').update(line.id ? key : `${key}|${nth}`).digest('hex');

    const state = await db.tx(async (q) => {
      const [row] = await q(
        `insert into bank_payments (workspace, booked_on, amount_cents, currency, payer, reference, fingerprint, state, why)
         values ($1,$2,$3,$4,$5,$6,$7,'unmatched','') on conflict (workspace, fingerprint) do nothing returning id`,
        [w.id, line.booked_on, line.amount_cents, line.currency, line.payer, line.reference, fingerprint]);
      if (!row) return 'duplicates' as const;
      const open = await openInvoices(q, w); // fresh balances for every payment
      const match = matchPayment(line, open);
      const alone = match.state === 'recorded' && w.mode === 'autopilot';
      const next: Match['state'] = match.state === 'recorded' && !alone ? 'suggested' : match.state;
      await q('update bank_payments set state = $2, why = $3, parts = $4 where id = $1', [row.id, next, match.why, JSON.stringify(match.parts)]);
      if (alone) await record(q, w, row.id, line, match.parts, 'agent');
      for (const part of match.parts) {
        await saveTrace(q, w, part.invoice_id, 'Bank payment', alone ? 'Recorded the payment' : 'Asked the owner to confirm a match', [
          { kind: 'read', text: `${money(line.amount_cents, line.currency)} from ${line.payer || 'an unknown payer'}, reference "${line.reference}"` },
          { kind: 'check', text: match.why, ok: match.state === 'recorded' },
          { kind: 'result', text: alone ? 'A clear match, so Autopilot may record it' : match.state === 'recorded' ? 'Manual mode: the owner confirms every match' : 'Not certain enough to record alone' },
        ]);
      }
      return next;
    });
    result[state]++;
  }
  return result;
}

async function record(q: Query, w: Workspace, id: number, line: { booked_on: string }, parts: Part[], actor: 'agent' | 'owner') {
  for (const p of parts) await recordPayment(q, w, p.invoice_id, p.amount_cents, { bankPaymentId: id, fee: p.fee_cents, on: line.booked_on, actor });
}

const claim = async (q: Query, w: Workspace, id: number) => {
  const [row] = await q(`select *, booked_on::text as booked_on from bank_payments where id = $1 and workspace = $2 for update`, [id, w.id]);
  if (!row) throw new NotFound('Payment not found');
  if (!['suggested', 'unmatched'].includes(row.state)) throw new BadRequest('This payment was already handled');
  return row;
};

export async function confirmMatch(db: Db, w: Workspace, id: number) {
  await db.tx(async (q) => {
    const row = await claim(q, w, id);
    if (!row.parts.length) throw new BadRequest('Choose an invoice first');
    await record(q, w, id, row, row.parts, 'owner');
    await q(`update bank_payments set state = 'recorded' where id = $1`, [id]);
  });
}

export async function assignPayment(db: Db, w: Workspace, id: number, invoiceId: number) {
  await db.tx(async (q) => {
    const row = await claim(q, w, id);
    const inv = (await openInvoices(q, w)).find((i) => i.id === invoiceId && i.currency === row.currency);
    if (!inv || row.amount_cents <= 0) throw new BadRequest('That invoice is paid or uses another currency');
    const parts = [{ invoice_id: inv.id, amount_cents: Math.min(row.amount_cents, inv.balance), fee_cents: 0 }];
    await record(q, w, id, row, parts, 'owner');
    await q(`update bank_payments set state = 'recorded', parts = $2, why = 'Matched by you' where id = $1`, [id, JSON.stringify(parts)]);
  });
}

export async function ignorePayment(db: Db, w: Workspace, id: number) {
  await db.tx(async (q) => {
    const row = await claim(q, w, id);
    await q(`update bank_payments set state = 'ignored', why = 'Ignored by you' where id = $1`, [id]);
    await log(q, w, null, 'owner', `Ignored a bank payment of ${money(row.amount_cents, row.currency)}`, row.payer);
  });
}

/** Made-up bank payments that fit whatever is happening in this demo. */
export async function sampleStatement(q: Query, w: Workspace, on: string): Promise<BankLine[]> {
  const open = (await loadInvoices(q, w)).filter((i) => i.balance > 0);
  const line = (amount_cents: number, payer: string, reference: string): BankLine => ({ booked_on: on, amount_cents, currency: 'USD', payer, reference });
  const lines: BankLine[] = [];
  for (const i of open) {
    const next = i.promises.find((p) => ['active', 'missed'].includes(p.state));
    if (next) lines.push(line(next.amount_cents - next.paid_cents, i.client, `Payment ${i.number}`));
  }
  const group = open.filter((i) => i.client === 'Halden Robotics');
  if (group.length > 1) lines.push(line(group.reduce((n, i) => n + i.balance, 0), 'HALDEN ROBOTICS AS', group.map((i) => i.number).join(', ')));
  const abroad = open.find((i) => i.client === 'Tidewater Clinics' && !i.promises.length);
  if (abroad) lines.push(line(abroad.balance - 25_00, 'TIDEWATER CLINICS PTY', `INV ${abroad.number.replace(/\D/g, '')} design work`));
  lines.push(line(312_40, 'Online marketplace', 'Payout 88213'));
  return lines;
}
