import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Query } from '../db.ts';
import { secret } from '../auth.ts';

const SCOPES = [
  'openid', 'email',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];
export const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.PUBLIC_URL);
const redirectUri = () => `${process.env.PUBLIC_URL!.replace(/\/$/, '')}/api/google/callback`;

// The refresh token gives access to the owner's inbox, so it is encrypted in the database.
const key = () => createHash('sha256').update('google-token:' + secret()).digest();
export function seal(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(sealed: string) {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

export function connectUrl(state: string) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: 'code',
    scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state,
  });
}

async function token(params: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }),
  });
  const data: any = await res.json();
  if (!res.ok) throw new Error(data.error === 'invalid_grant' ? 'Google access has expired. Reconnect Google in Settings.' : `Google sign-in failed: ${data.error}`);
  return data;
}

export async function finishConnect(q: Query, workspace: string, code: string) {
  const t = await token({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new Error('Google did not return a refresh token. Try connecting again.');
  const email = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString()).email;
  await q(`insert into google_accounts (workspace, email, refresh_token) values ($1,$2,$3)
           on conflict (workspace) do update set email = $2, refresh_token = $3, connected_at = now()`, [workspace, email, seal(t.refresh_token)]);
  cache.delete(workspace);
}

const cache = new Map<string, { access: string; until: number; email: string }>();
export const forget = (workspace: string) => cache.delete(workspace);

export class GoogleError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function google(q: Query, workspace: string) {
  let hit = cache.get(workspace);
  if (!hit || hit.until < Date.now()) {
    const [acc] = await q('select * from google_accounts where workspace = $1', [workspace]);
    if (!acc) throw new GoogleError(401, 'Google is not connected. Connect it in Settings.');
    let t;
    try { t = await token({ grant_type: 'refresh_token', refresh_token: unseal(acc.refresh_token) }); }
    catch (e: any) { throw new GoogleError(401, e.message); }
    hit = { access: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000, email: acc.email };
    cache.set(workspace, hit);
  }
  const { access, email } = hit;
  return {
    email,
    async call(url: string, init: { method?: string; json?: unknown } = {}): Promise<any> {
      const res = await fetch(url, {
        method: init.method ?? 'GET', signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
        body: init.json ? JSON.stringify(init.json) : undefined,
      });
      if (!res.ok) throw new GoogleError(res.status, `Google error ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return res.status === 204 ? null : res.json();
    },
  };
}
