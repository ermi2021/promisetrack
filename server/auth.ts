import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

let generated = '';
export function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production') throw new Error('Set SESSION_SECRET');
  return (generated ||= randomBytes(32).toString('hex'));
}
const sign = (text: string) => createHmac('sha256', secret()).update(text).digest('base64url');
export const same = (a: string, b: string) => {
  const [x, y] = [a, b].map((s) => createHmac('sha256', 'compare').update(s).digest());
  return timingSafeEqual(x, y);
};

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function passwordMatches(password: string, stored = process.env.OWNER_PASSWORD_HASH ?? '') {
  // Forgive the usual paste mistakes in a hosting dashboard: surrounding spaces or line breaks,
  // quotes, and the whole `OWNER_PASSWORD_HASH=...` line pasted as the value.
  const clean = stored.trim().replace(/^OWNER_PASSWORD_HASH=/, '').replace(/^(["'])(.*)\1$/, '$2').trim();
  const [salt, hash] = clean.split(':');
  return Boolean(salt && hash) && same(scryptSync(password, salt, 64).toString('hex'), hash);
}

// A signed value the browser cannot change. Also used to protect the Google sign-in round trip.
export function seal(data: object, seconds: number) {
  const text = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + seconds * 1000 })).toString('base64url');
  return `${text}.${sign(text)}`;
}
export function open<T>(value: string | undefined): T | null {
  const [text, sig] = (value ?? '').split('.');
  if (!text || !sig || !same(sig, sign(text))) return null;
  const data = JSON.parse(Buffer.from(text, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
}

const COOKIE = 'promisetrack', WEEK = 7 * 24 * 3600;
export function startSession(res: Response, workspace: string) {
  res.cookie(COOKIE, seal({ workspace }, WEEK), { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: WEEK * 1000 });
}
export const endSession = (res: Response) => res.clearCookie(COOKIE);
export function sessionOf(req: Request) {
  const raw = req.headers.cookie?.split('; ').find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  return open<{ workspace: string }>(raw && decodeURIComponent(raw))?.workspace ?? null;
}

// Block other websites from making changes with the owner's cookie.
export function sameOriginOnly(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin;
  if (req.method === 'GET' || !origin || new URL(origin).host === (req.headers['x-forwarded-host'] ?? req.headers.host)) return next();
  res.status(403).json({ error: 'This request came from another website' });
}

export function limit(max: number, minutes: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now(), who = req.ip ?? '';
    if (hits.size > 5000) hits.clear();
    const mine = (hits.get(who) ?? []).filter((t) => now - t < minutes * 60_000);
    if (mine.length >= max) { res.status(429).json({ error: `Too many tries. Wait ${minutes} minutes.` }); return; }
    hits.set(who, [...mine, now]);
    next();
  };
}
