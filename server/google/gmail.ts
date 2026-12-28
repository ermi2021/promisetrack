import type { Query } from '../db.ts';
import { google } from './client.ts';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export interface Outgoing { to: string; subject: string; body: string; threadId: string | null; replyTo: string | null }
export interface Incoming { gmailId: string; headerId: string | null; from: string; subject: string; body: string; receivedAt: Date }

// Safety net: real email only goes to approved addresses unless this is set to "*".
export function recipientAllowed(email: string) {
  const list = (process.env.ALLOWED_RECIPIENTS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.includes('*') || list.includes(email.toLowerCase());
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim(); // stops header injection
const encodeWord = (s: string) => `=?UTF-8?B?${Buffer.from(oneLine(s)).toString('base64')}?=`;

export function buildEmail(m: Outgoing) {
  return [
    `To: ${oneLine(m.to)}`, `Subject: ${encodeWord(m.subject)}`,
    ...(m.replyTo ? [`In-Reply-To: ${oneLine(m.replyTo)}`, `References: ${oneLine(m.replyTo)}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(m.body).toString('base64').replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
}

export async function sendEmail(q: Query, workspace: string, m: Outgoing) {
  const g = await google(q, workspace);
  const sent = await g.call(`${API}/messages/send`, {
    method: 'POST',
    json: { raw: Buffer.from(buildEmail(m)).toString('base64url'), ...(m.threadId ? { threadId: m.threadId } : {}) },
  });
  return { gmailId: sent.id as string, threadId: sent.threadId as string };
}

export async function readThread(q: Query, workspace: string, threadId: string): Promise<{ me: string; messages: Incoming[] }> {
  const g = await google(q, workspace);
  const t = await g.call(`${API}/threads/${threadId}?format=full`);
  return {
    me: g.email.toLowerCase(),
    messages: (t.messages ?? []).map((m: any) => {
      const header = (n: string) => m.payload.headers.find((h: any) => h.name.toLowerCase() === n)?.value ?? '';
      return {
        gmailId: m.id, headerId: header('message-id') || null, subject: header('subject'),
        from: (header('from').match(/<([^>]+)>/)?.[1] ?? header('from')).trim().toLowerCase(),
        body: newText(plainText(m.payload)), receivedAt: new Date(Number(m.internalDate)),
      };
    }),
  };
}

function plainText(part: any): string {
  const find = (p: any, type: string): string | null => {
    if (p.mimeType === type && p.body?.data) return Buffer.from(p.body.data, 'base64url').toString('utf8');
    for (const child of p.parts ?? []) { const hit = find(child, type); if (hit) return hit; }
    return null;
  };
  return find(part, 'text/plain') ?? (find(part, 'text/html') ?? '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Drop the quoted history below a reply, so old text is never read as a new promise.
export function newText(body: string) {
  const text = body.replace(/\r/g, '');
  const cut = text.search(/^(On [\s\S]{5,200}? wrote:|-{2,} ?Original Message ?-{2,}|_{10,}|>.*)$/m);
  return (cut > 0 ? text.slice(0, cut) : text).trim().slice(0, 6000);
}
