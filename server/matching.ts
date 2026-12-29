// Matches bank payments to invoices. No AI: the result changes a balance, so it must be exact and testable.
import { money } from './money.ts';

export interface BankLine { booked_on: string; amount_cents: number; currency: string; payer: string; reference: string }
export interface OpenInvoice { id: number; number: string; client: string; currency: string; balance: number; expected: number[] }
export interface Part { invoice_id: number; amount_cents: number; fee_cents: number }
export interface Match { state: 'recorded' | 'suggested' | 'unmatched' | 'ignored'; why: string; parts: Part[] }

// International transfers often arrive slightly short because a bank took a fee.
const MAX_FEE_CENTS = 50_00, MAX_FEE_SHARE = 0.02;
const FILLER = new Set(['the', 'and', 'ltd', 'llc', 'inc', 'gmbh', 'limited', 'co', 'company', 'studio']);

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !FILLER.has(w));

function mentions(reference: string, number: string) {
  const digits = number.replace(/\D/g, '');
  if (new RegExp(`(^|[^A-Z0-9])${squash(number).split('').join('[^A-Z0-9]*')}(?![0-9])`, 'i').test(reference)) return true;
  // "Invoice 1042" is enough when the digits stand alone.
  return digits.length >= 3 && new RegExp(`(^|\\D)${digits}(\\D|$)`).test(reference);
}
export function sameName(payer: string, client: string) {
  const a = new Set(words(payer)), b = words(client);
  return b.length > 0 && b.filter((w) => a.has(w)).length / b.length >= 0.5;
}

const whole = (i: OpenInvoice): Part => ({ invoice_id: i.id, amount_cents: i.balance, fee_cents: 0 });

export function matchPayment(line: BankLine, open: OpenInvoice[]): Match {
  if (line.amount_cents <= 0) return { state: 'ignored', why: 'Money going out', parts: [] };
  const amount = line.amount_cents, m = (n: number) => money(n, line.currency);
  const invoices = open.filter((i) => i.currency === line.currency && i.balance > 0);
  const named = invoices.filter((i) => mentions(`${line.reference} ${line.payer}`, i.number));

  if (named.length === 1) {
    const i = named[0];
    if (amount === i.balance) return { state: 'recorded', why: `${i.number} and the full amount match`, parts: [whole(i)] };
    if (i.expected.includes(amount)) return { state: 'recorded', why: `${i.number} and a promised payment match`, parts: [{ ...whole(i), amount_cents: amount }] };
    const short = i.balance - amount;
    if (short > 0 && short <= MAX_FEE_CENTS && short <= i.balance * MAX_FEE_SHARE) {
      return { state: 'suggested', why: `${i.number} matches, but ${m(short)} is missing. This looks like a bank transfer fee`, parts: [{ invoice_id: i.id, amount_cents: amount, fee_cents: short }] };
    }
    if (short > 0) return { state: 'suggested', why: `${i.number} matches. This pays part of it and leaves ${m(short)}`, parts: [{ ...whole(i), amount_cents: amount }] };
    return { state: 'suggested', why: `${i.number} matches, but the payment is ${m(-short)} more than the balance`, parts: [whole(i)] };
  }
  if (named.length > 1) {
    const sum = named.reduce((n, i) => n + i.balance, 0);
    const list = named.map((i) => i.number).join(' and ');
    if (amount === sum) return { state: 'recorded', why: `One payment covers ${list} exactly`, parts: named.map(whole) };
    return { state: 'suggested', why: `Mentions ${list}, but they add up to ${m(sum)}`, parts: spread(amount, named) };
  }

  const theirs = invoices.filter((i) => sameName(line.payer, i.client));
  const exact = theirs.filter((i) => i.balance === amount || i.expected.includes(amount));
  if (exact.length === 1) return { state: 'suggested', why: `The name and amount match ${exact[0].number}, but the reference does not mention it`, parts: [{ ...whole(exact[0]), amount_cents: amount }] };
  const group = combination(amount, theirs);
  if (group) return { state: 'suggested', why: `The amount equals ${group.map((i) => i.number).join(' and ')} together`, parts: group.map(whole) };
  if (theirs.length === 1 && amount < theirs[0].balance) return { state: 'suggested', why: `The name matches ${theirs[0].client}. This would pay part of ${theirs[0].number}`, parts: [{ ...whole(theirs[0]), amount_cents: amount }] };
  const sameAmount = invoices.filter((i) => i.balance === amount);
  if (sameAmount.length === 1) return { state: 'suggested', why: `Only the amount matches ${sameAmount[0].number}. Check who paid`, parts: [whole(sameAmount[0])] };
  return { state: 'unmatched', why: 'No invoice fits this payment', parts: [] };
}

function spread(amount: number, list: OpenInvoice[]): Part[] {
  const parts: Part[] = [];
  for (const i of list) {
    const part = Math.min(amount, i.balance);
    if (part > 0) parts.push({ invoice_id: i.id, amount_cents: part, fee_cents: 0 });
    amount -= part;
  }
  return parts;
}

/** The one group of two or more invoices that adds up to the amount. Two possible answers count as none. */
function combination(amount: number, list: OpenInvoice[]) {
  const found: OpenInvoice[][] = [];
  const pool = list.slice(0, 12);
  const look = (from: number, left: number, picked: OpenInvoice[]) => {
    if (found.length > 1) return;
    if (left === 0 && picked.length > 1) { found.push(picked); return; }
    for (let i = from; i < pool.length && left > 0; i++) if (pool[i].balance <= left) look(i + 1, left - pool[i].balance, [...picked, pool[i]]);
  };
  look(0, amount, []);
  return found.length === 1 ? found[0] : null;
}
