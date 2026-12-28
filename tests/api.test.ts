import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import { hashPassword } from '../server/auth.ts';
import { openDb, type Db } from '../server/db.ts';

let db: Db, base = '', stop: () => void;
beforeAll(async () => {
  process.env.OWNER_PASSWORD_HASH = hashPassword('correct horse battery');
  process.env.CRON_SECRET = 'cron-secret';
  db = await openDb(process.env.TEST_DATABASE_URL ?? '');
  const server = createApp(db).listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  stop = () => server.close();
});
afterAll(async () => { stop(); await db.close(); });

const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0];

it('needs a session', async () => expect((await fetch(base + '/api/overview')).status).toBe(401));
it('refuses a changed cookie', async () => {
  const cookie = cookieOf(await post('/api/demo'));
  expect((await fetch(base + '/api/overview', { headers: { cookie } })).status).toBe(200);
  expect((await fetch(base + '/api/overview', { headers: { cookie: cookie.replace('=e', '=f') } })).status).toBe(401);
});
it('refuses requests from other websites', async () => expect((await post('/api/demo', {}, { origin: 'https://evil.example' })).status).toBe(403));
it('one demo visitor cannot touch another visitor\'s data', async () => {
  const [a, b] = [cookieOf(await post('/api/demo')), cookieOf(await post('/api/demo'))];
  const [inv] = await (await fetch(base + '/api/invoices', { headers: { cookie: a } })).json();
  expect((await fetch(`${base}/api/invoices/${inv.id}`, { headers: { cookie: b } })).status).toBe(404);
  expect((await post(`/api/invoices/${inv.id}/payments`, { cents: 100 }, { cookie: b })).status).toBe(404);
});
it('demo controls do not work on the real workspace', async () => {
  const cookie = cookieOf(await post('/api/login', { password: 'correct horse battery' }));
  expect((await post('/api/demo/advance', { days: 1 }, { cookie })).status).toBe(403);
});
it('the daily trigger needs its secret', async () => {
  expect((await post('/api/cron/daily')).status).toBe(401);
  expect((await post('/api/cron/daily', {}, { authorization: 'Bearer cron-secret' })).status).toBe(202);
});
it('limits password guesses', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await post('/api/login', { password: 'wrong' })).status);
  expect(codes).toContain(401);
  expect(codes.at(-1)).toBe(429);
});

it('accepts an owner password hash pasted with the usual mistakes', async () => {
  const { passwordMatches } = await import('../server/auth.ts');
  const hash = hashPassword('a long test password');
  for (const stored of [hash, ` ${hash}\n`, `OWNER_PASSWORD_HASH=${hash}`, `"${hash}"`, `OWNER_PASSWORD_HASH=${hash}\r\n`]) {
    expect(passwordMatches('a long test password', stored)).toBe(true);
  }
  expect(passwordMatches('wrong password!!', hash)).toBe(false);
  expect(passwordMatches('a long test password', hash.slice(0, -4))).toBe(false); // a truncated paste still fails
});
