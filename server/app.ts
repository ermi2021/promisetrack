// The HTTP API. Each route checks the session, then calls the modules that do the work.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Db, Query } from './db.ts';
import { rejectAction, resolveUncertain, sendAction } from './actions.ts';
import { geminiReady } from './ai/gemini.ts';
import { endSession, limit, open, passwordMatches, same, sameOriginOnly, seal, sessionOf, startSession } from './auth.ts';
import { readInvoices } from './csv.ts';
import { addDays } from './dates.ts';
import { connectUrl, finishConnect, forget, googleReady } from './google/client.ts';
import { startJob, work } from './jobs.ts';
import { money } from './money.ts';
import { recordPayment } from './payments.ts';
import { addIncoming } from './replies.ts';
import { seedDemo } from './seed.ts';
import { BadRequest, cancelDrafts, getWorkspace, loadInvoice, loadInvoices, log, NotFound, today, type Workspace } from './store.ts';

const LIVE = 'live';

export function createApp(db: Db) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '1mb' }), sameOriginOnly);
  const id = (req: Request) => z.coerce.number().int().positive().parse(req.params.id);

  // --- Signing in ---
  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  app.get('/api/session', async (req, res) => {
    const ws = sessionOf(req);
    const [w] = ws ? await db.q('select kind, agency from workspaces where id = $1', [ws]) : [];
    res.json({ workspace: w ?? null, ownerLogin: Boolean(process.env.OWNER_PASSWORD_HASH) });
  });
  app.post('/api/login', limit(5, 15), async (req, res) => {
    const { password } = z.object({ password: z.string().max(200) }).parse(req.body);
    if (!passwordMatches(password)) { res.status(401).json({ error: 'That password is not right' }); return; }
    await db.q(`insert into workspaces (id, kind, agency, timezone) values ($1,'live',$2,$3) on conflict do nothing`, [LIVE, process.env.AGENCY_NAME || 'My agency', process.env.TIMEZONE || 'UTC']);
    startSession(res, LIVE);
    res.json({ ok: true });
  });
  // Every visitor gets a private copy of the demo, so reviewers never see each other's changes.
  app.post('/api/demo', limit(20, 60), async (_req, res) => {
    await db.q(`delete from workspaces where kind = 'demo' and created_at < now() - interval '3 days'`);
    const ws = `demo-${randomUUID()}`;
    await db.tx((q) => seedDemo(q, ws));
    startSession(res, ws);
    res.json({ ok: true });
  });
  app.post('/api/logout', (_req, res) => { endSession(res); res.json({ ok: true }); });

  // --- The daily trigger, called by GitHub Actions ---
  const cronOnly = (req: Request, res: Response, next: NextFunction) => {
    const expected = process.env.CRON_SECRET;
    if (expected && same(req.headers.authorization ?? '', `Bearer ${expected}`)) return next();
    res.status(401).json({ error: 'Not allowed' });
  };
  app.post('/api/cron/daily', cronOnly, async (_req, res) => {
    const [live] = await db.q('select id from workspaces where id = $1', [LIVE]);
    if (!live) { res.json({ job: null }); return; }
    res.status(202).json({ job: await startJob(db, LIVE, 'daily') });
  });
  app.get('/api/cron/jobs/:job', cronOnly, async (req, res) => { res.json(await findJob(LIVE, req.params.job as string)); });

  // --- Everything below needs a session ---
  const api = express.Router();
  app.use('/api', api);
  api.use(async (req, res, next) => {
    const ws = sessionOf(req);
    const [w] = ws ? await db.q<Workspace>('select * from workspaces where id = $1', [ws]) : [];
    if (!w) { res.status(401).json({ error: 'Please sign in again' }); return; }
    res.locals.w = w;
    next();
  });
  const ws = (res: Response) => res.locals.w as Workspace;
  const demoOnly = (_req: Request, res: Response, next: NextFunction) => {
    if (ws(res).kind === 'demo') return next();
    res.status(403).json({ error: 'This only works in the demo' });
  };

  async function findJob(workspace: string, job: string) {
    void work(db); // also picks up a job left behind by a restart
    const [row] = await db.q('select id, kind, state, progress, result, error from jobs where id = $1 and workspace = $2', [z.uuid().parse(job), workspace]);
    if (!row) throw new NotFound('Run not found');
    return row;
  }

  api.get('/overview', async (_req, res) => {
    const w = ws(res);
    const invoices = await loadInvoices(db.q, w);
    const totals = new Map<string, any>();
    for (const i of invoices) {
      const t = totals.get(i.currency) ?? { currency: i.currency, owed: 0, overdue: 0, promised: 0, disputed: 0, upcoming: 0, recovered: 0 };
      const rest = i.collectible - i.promised; // the four parts never overlap, so they add up to "owed"
      t.owed += i.balance; t.promised += i.promised; t.disputed += i.disputed;
      if (i.daysOverdue > 0) t.overdue += rest; else t.upcoming += rest;
      totals.set(i.currency, t);
    }
    for (const r of await db.q(`select i.currency, sum(p.amount_cents)::int as cents from payments p join invoices i on i.id = p.invoice_id where i.workspace = $1 and p.after_contact group by 1`, [w.id])) {
      totals.get(r.currency).recovered = r.cents;
    }
    const promises = invoices.flatMap((i) => i.promises.filter((p) => ['active', 'missed'].includes(p.state) && i.collectible > 0).map((p) => ({
      id: p.id, invoiceId: i.id, client: i.client, currency: i.currency, cents: p.amount_cents - p.paid_cents, due_on: p.due_on, state: p.state,
    })));
    const [lastRun] = await db.q(`select id, state, progress, result, error, finished_at from jobs where workspace = $1 and kind = 'daily' order by created_at desc limit 1`, [w.id]);
    const [waiting] = await db.q(`select count(*)::int as n from actions where workspace = $1 and state in ('pending','failed','needs_check')`, [w.id]);
    const activity = await db.q(
      `select a.id, a.invoice_id, a.on_date, a.actor, a.what, a.why, c.name as client from activity a
       left join invoices i on i.id = a.invoice_id left join clients c on c.id = i.client_id where a.workspace = $1 order by a.on_date desc, a.id desc limit 40`, [w.id]);
    const [g] = await db.q('select email, connected_at from google_accounts where workspace = $1', [w.id]);
    res.json({
      today: today(w), kind: w.kind, agency: w.agency, mode: w.mode, graceDays: w.grace_days, waiting: waiting.n,
      totals: [...totals.values()].sort((a, b) => b.owed - a.owed), promises, lastRun: lastRun ?? null, activity,
      gemini: geminiReady(), google: { ready: googleReady(), email: g?.email ?? null, connectedAt: g?.connected_at ?? null },
    });
  });

  api.get('/invoices', async (_req, res) => { res.json(await loadInvoices(db.q, ws(res))); });
  api.get('/invoices/:id', async (req, res) => {
    const inv = await loadInvoice(db.q, ws(res), id(req));
    const messages = await db.q('select id, direction, from_email, subject, body, on_date, analysis, read_by, problems, processed from messages where invoice_id = $1 order by id', [inv.id]);
    const activity = await db.q('select id, on_date, actor, what, why from activity where invoice_id = $1 order by id desc limit 60', [inv.id]);
    res.json({ ...inv, messages, activity });
  });

  // --- Approvals ---
  api.get('/approvals', async (_req, res) => {
    res.json(await db.q(
      `select a.id, a.kind, a.stage, a.subject, a.body, a.reason, a.warning, a.drafted_by, a.state, a.error, a.on_date, a.invoice_id,
              i.number, c.name as client, c.contact, c.email, m.body as message, m.analysis, m.read_by, m.on_date as message_on
       from actions a join invoices i on i.id = a.invoice_id join clients c on c.id = i.client_id left join messages m on m.id = a.message_id
       where a.workspace = $1 and a.state in ('pending','failed','needs_check') order by a.id`, [ws(res).id]));
  });
  api.post('/actions/:id/approve', async (req, res) => {
    const edit = z.object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) }).parse(req.body);
    await db.q(`update actions set subject = $3, body = $4 where id = $1 and workspace = $2 and state in ('pending','failed')`, [id(req), ws(res).id, edit.subject, edit.body]);
    res.json({ outcome: await sendAction(db, ws(res), id(req), 'owner') });
  });
  api.post('/actions/:id/reject', async (req, res) => { await rejectAction(db, ws(res), id(req)); res.json({ ok: true }); });
  api.post('/actions/:id/resolve', async (req, res) => {
    await resolveUncertain(db, ws(res), id(req), z.object({ wasSent: z.boolean() }).parse(req.body).wasSent);
    res.json({ ok: true });
  });

  // --- Things only the owner can do to an invoice ---
  api.post('/invoices/:id/payments', async (req, res) => {
    const { cents } = z.object({ cents: z.number().int().positive() }).parse(req.body);
    await db.tx((q) => recordPayment(q, ws(res), id(req), cents));
    res.json({ ok: true });
  });
  api.post('/invoices/:id/release', async (req, res) => {
    await db.tx(async (q) => {
      const inv = await loadInvoice(q, ws(res), id(req));
      await q('update invoices set hold = null where id = $1', [inv.id]);
      await log(q, ws(res), inv.id, 'owner', 'Let the agent continue', inv.hold === 'claimed_paid' ? 'No payment was found' : 'Reply reviewed');
    });
    res.json({ ok: true });
  });
  api.post('/invoices/:id/items/:item', async (req, res) => {
    const { decision } = z.object({ decision: z.enum(['keep', 'credit']) }).parse(req.body);
    await db.tx(async (q) => {
      const inv = await loadInvoice(q, ws(res), id(req));
      const item = inv.items.find((i) => i.id === Number(req.params.item) && i.state === 'disputed');
      if (!item) throw new BadRequest('This line is not disputed');
      await q('update invoice_items set state = $2 where id = $1', [item.id, decision === 'keep' ? 'ok' : 'credited']);
      await cancelDrafts(q, inv.id);
      await log(q, ws(res), inv.id, 'owner', decision === 'keep' ? `Kept the charge for ${item.description}` : `Removed the charge for ${item.description}`, money(item.amount_cents, inv.currency));
    });
    res.json({ ok: true });
  });

  // --- Runs ---
  api.post('/jobs', async (_req, res) => { res.status(202).json({ job: await startJob(db, ws(res).id, 'daily') }); });
  api.get('/jobs/:job', async (req, res) => { res.json(await findJob(ws(res).id, req.params.job as string)); });

  // --- Settings and import ---
  api.put('/settings', async (req, res) => {
    const s = z.object({ mode: z.enum(['manual', 'autopilot']), graceDays: z.number().int().min(0).max(10), agency: z.string().trim().min(1).max(80) }).parse(req.body);
    await db.q('update workspaces set mode = $2, grace_days = $3, agency = $4 where id = $1', [ws(res).id, s.mode, s.graceDays, s.agency]);
    if (s.mode !== ws(res).mode) await log(db.q, ws(res), null, 'owner', `Switched to ${s.mode === 'manual' ? 'Manual' : 'Autopilot'}`);
    res.json({ ok: true });
  });
  api.post('/import', async (req, res) => {
    const invoices = readInvoices(z.object({ csv: z.string().max(900_000) }).parse(req.body).csv);
    const added = await db.tx((q) => importInvoices(q, ws(res), invoices));
    res.json({ added, skipped: invoices.length - added });
  });

  // --- Google ---
  api.get('/google/connect', (_req, res) => {
    if (ws(res).kind !== 'live' || !googleReady()) throw new BadRequest('Google is not set up for this workspace');
    res.redirect(connectUrl(seal({ google: ws(res).id }, 600)));
  });
  api.get('/google/callback', async (req, res) => {
    const state = open<{ google: string }>(String(req.query.state ?? ''));
    if (state?.google !== ws(res).id || !req.query.code) { res.redirect('/#/settings?google=failed'); return; }
    try { await finishConnect(db.q, ws(res).id, String(req.query.code)); res.redirect('/#/settings?google=connected'); }
    catch (e) { console.error(e); res.redirect('/#/settings?google=failed'); }
  });
  api.post('/google/disconnect', async (_req, res) => {
    await db.q('delete from google_accounts where workspace = $1', [ws(res).id]);
    forget(ws(res).id);
    res.json({ ok: true });
  });

  // --- Demo controls ---
  api.post('/demo/reply', demoOnly, limit(40, 60), async (req, res) => {
    const m = z.object({ invoiceId: z.number().int(), body: z.string().trim().min(2).max(2000) }).parse(req.body);
    const inv = await loadInvoice(db.q, ws(res), m.invoiceId);
    const [last] = await db.q(`select subject from messages where invoice_id = $1 order by id desc limit 1`, [inv.id]);
    await addIncoming(db.q, ws(res), inv, { subject: `Re: ${(last?.subject ?? `Invoice ${inv.number}`).replace(/^(Re: )+/, '')}`, body: m.body });
    res.status(202).json({ job: await startJob(db, ws(res).id, 'replies') });
  });
  api.post('/demo/advance', demoOnly, async (req, res) => {
    const { days } = z.object({ days: z.number().int().min(1).max(30) }).parse(req.body);
    const w = await getWorkspace(db.q, ws(res).id);
    await db.q('update workspaces set demo_date = $2 where id = $1', [w.id, addDays(today(w), days)]);
    res.status(202).json({ job: await startJob(db, w.id, 'daily') });
  });

  // --- The web app ---
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });
  const dist = resolve(import.meta.dirname, '../dist');
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get('/{*path}', (_req, res) => { res.sendFile(resolve(dist, 'index.html')); });
  }

  app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof z.ZodError) return void res.status(400).json({ error: 'Some of the information was not valid' });
    if (e instanceof BadRequest) return void res.status(400).json({ error: e.message });
    if (e instanceof NotFound) return void res.status(404).json({ error: e.message });
    if (e.type === 'entity.too.large') return void res.status(413).json({ error: 'That file is too large' });
    console.error(e);
    res.status(500).json({ error: 'Something went wrong on the server' });
  });
  return app;
}

async function importInvoices(q: Query, w: Workspace, list: ReturnType<typeof readInvoices>) {
  let added = 0;
  for (const i of list) {
    const [c] = await q(`insert into clients (workspace, name, contact, email) values ($1,$2,$3,$4) on conflict (workspace, email) do update set name = excluded.name, contact = excluded.contact returning id`, [w.id, i.client, i.contact, i.email]);
    const [inv] = await q('insert into invoices (workspace, client_id, number, currency, issued_on, due_on) values ($1,$2,$3,$4,$5,$6) on conflict (workspace, number) do nothing returning id', [w.id, c.id, i.number, i.currency, i.issued, i.due]);
    if (!inv) continue;
    for (const [n, item] of i.items.entries()) await q('insert into invoice_items (invoice_id, position, description, amount_cents) values ($1,$2,$3,$4)', [inv.id, n + 1, item.text, item.cents]);
    added++;
  }
  if (added) await log(q, w, null, 'owner', `Imported ${added} invoice${added === 1 ? '' : 's'}`);
  return added;
}
