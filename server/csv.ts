// CSV import. One row per invoice line. Rows with the same invoice number belong together.
import { isDate } from './dates.ts';
import { BadRequest } from './store.ts';

export const COLUMNS = ['invoice', 'client', 'contact', 'email', 'currency', 'issued', 'due', 'item', 'amount'] as const;
export interface ImportedInvoice { number: string; client: string; contact: string; email: string; currency: string; issued: string; due: string; items: { text: string; cents: number }[] }

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { rows.at(-1)!.push(cell); cell = ''; }
    else if (ch === '\n') { rows.at(-1)!.push(cell); cell = ''; rows.push([]); }
    else if (ch !== '\r') cell += ch;
  }
  rows.at(-1)!.push(cell);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

export function readInvoices(text: string): ImportedInvoice[] {
  const [head, ...rows] = parseCsv(text.replace(/^\ufeff/, ''));
  const at = Object.fromEntries(COLUMNS.map((c) => [c, head?.map((h) => h.toLowerCase()).indexOf(c) ?? -1]));
  const missing = COLUMNS.filter((c) => at[c] < 0);
  if (missing.length) throw new BadRequest(`The file needs these columns: ${missing.join(', ')}`);
  if (!rows.length) throw new BadRequest('The file has no invoices');

  const found = new Map<string, ImportedInvoice>();
  rows.forEach((r, i) => {
    const v = (c: (typeof COLUMNS)[number]) => r[at[c]] ?? '';
    const bad = (why: string): never => { throw new BadRequest(`Row ${i + 2}: ${why}`); };
    const amount = Number(v('amount').replace(/[$€£,\s]/g, ''));
    if (!v('invoice') || !v('client') || !v('contact') || !v('item')) bad('invoice, client, contact and item cannot be empty');
    if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(v('email'))) bad('the email address is not valid');
    if (!isDate(v('issued')) || !isDate(v('due'))) bad('dates must look like 2027-01-31');
    if (!(amount > 0) || amount > 10_000_000) bad('the amount is not valid');
    if (!['USD', 'EUR', 'GBP'].includes(v('currency').toUpperCase())) bad('the currency must be USD, EUR or GBP');
    const inv = found.get(v('invoice')) ?? { number: v('invoice'), client: v('client'), contact: v('contact'), email: v('email').toLowerCase(), currency: v('currency').toUpperCase(), issued: v('issued'), due: v('due'), items: [] };
    inv.items.push({ text: v('item'), cents: Math.round(amount * 100) });
    found.set(inv.number, inv);
  });
  return [...found.values()];
}

export const BANK_COLUMNS = ['date', 'amount', 'payer', 'reference'] as const;
export function readBankStatement(text: string) {
  const [head, ...rows] = parseCsv(text.replace(/^\ufeff/, ''));
  const names = head?.map((h) => h.toLowerCase()) ?? [];
  const missing = BANK_COLUMNS.filter((c) => !names.includes(c));
  if (missing.length) throw new BadRequest(`The file needs these columns: ${missing.join(', ')}`);
  if (!rows.length) throw new BadRequest('The file has no payments');
  if (rows.length > 2000) throw new BadRequest('Import up to 2,000 payments at a time');
  return rows.map((r, i) => {
    const v = (c: string) => r[names.indexOf(c)] ?? '';
    const bad = (why: string): never => { throw new BadRequest(`Row ${i + 2}: ${why}`); };
    const amount = Number(v('amount').replace(/[$€£,\s]/g, '')), currency = (v('currency') || 'USD').toUpperCase();
    if (!isDate(v('date'))) bad('the date must look like 2027-01-31');
    if (!v('amount') || !Number.isFinite(amount) || Math.abs(amount) > 10_000_000) bad('the amount is not valid');
    if (!/^[A-Z]{3}$/.test(currency)) bad('the currency is not valid');
    return { booked_on: v('date'), amount_cents: Math.round(amount * 100), currency, payer: v('payer'), reference: v('reference'), id: v('id') };
  });
}
