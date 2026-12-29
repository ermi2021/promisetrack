import { afterEach, expect, it, vi } from 'vitest';
vi.hoisted(() => { process.env.GEMINI_PER_MINUTE = '1000'; process.env.GEMINI_API_KEY = 'test'; });
import { readWithGemini } from '../server/ai/gemini.ts';
const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });
const c: any = { agency: 'A', client: 'C', contact: 'D', number: 'INV-1', currency: 'USD', due_on: '2027-01-06', today: '2027-01-11', balance: 100, items: [] };
const answer = { unclear: false, unclear_reason: '', promises: [], disputes: [], already_paid: { claimed: false, quote: '' }, questions: [], more_time: { asked: false, quote: '', instalments: 0, days: 0 }, accepts_offer: { accepted: false, quote: '' } };

it('asks again after a lost connection', async () => {
  let calls = 0;
  globalThis.fetch = (async () => { if (++calls === 1) throw new TypeError('fetch failed'); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] })); }) as any;
  expect(await readWithGemini('Hello', c)).toEqual(answer);
  expect(calls).toBe(2);
});
it('stops at once when the daily limit is used up', async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}', { status: 429 }); }) as any;
  await expect(readWithGemini('Hello', c)).rejects.toThrow('limit for today');
  expect(calls).toBe(1);
});
