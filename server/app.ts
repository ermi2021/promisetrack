// The HTTP API. Each route checks the session, then calls the modules that do the work.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Db, Query } from './db.ts';
import { chooseFinding, rejectAction, resolveUncertain, sendAction } from './actions.ts';
import { geminiReady } from './ai/gemini.ts';
import { endSession, limit, open, passwordMatches, same, sameOriginOnly, seal, sessionOf, startSession } from './auth.ts';
import { assignPayment, confirmMatch, ignorePayment, importBankLines, sampleStatement } from './bank.ts';
import { loadClients, paidHistory } from './clients.ts';
import { readBankStatement, readInvoices } from './csv.ts';
import { addDays } from './dates.ts';
import { addDocument } from './evidence.ts';
import { backtest, forecast } from './forecast.ts';
import { connectUrl, finishConnect, forget, googleReady } from './google/client.ts';
import { startJob, work } from './jobs.ts';
import { money } from './money.ts';
import { recordPayment } from './payments.ts';
import { isStyleOnly, learnFromEdit } from './preferences.ts';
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
    const history = await paidHistory(db.q, w.id);
    const clients = await loadClients(db.q, w.id, history);
    // The forecast covers the main currency, which is the one with the most money owed.
    const main = [...totals.values()].sort((a, b) => b.owed - a.owed)[0]?.currency;
    const open = invoices.filter((i) => i.currency === main && i.collectible > 0).map((i) => ({
      client_id: i.client_id, due_on: i.due_on, collectible: i.collectible, keepRate: clients.find((c) => c.id === i.client_id)!.keepRate,
      promises: i.promises.filter((p) => p.state === 'active').map((p) => ({ cents: p.amount_cents - p.paid_cents, due_on: p.due_on })),
    }));
    const [drafts] = await db.q(`select count(*) filter (where verdict = 'unchanged')::int as unchanged, count(*)::int as total from actions where workspace = $1 and verdict is not null`, [w.id]);
    const [bank] = await db.q(`select count(*)::int as n from bank_payments where workspace = $1 and state in ('suggested','unmatched')`, [w.id]);
    const [g] = await db.q('select email, connected_at from google_accounts where workspace = $1', [w.id]);
    res.json({
      today: today(w), kind: w.kind, agency: w.agency, mode: w.mode, graceDays: w.grace_days, waiting: waiting.n,
      totals: [...totals.values()].sort((a, b) => b.owed - a.owed), promises, lastRun: lastRun ?? null, activity,
      forecast: open.length ? { currency: main, weeks: forecast(open, history, today(w)), test: backtest(history) } : null, drafts, bankWaiting: bank.n,
      yours: invoices.filter((i) => i.balance > 0 && (i.hold === 'claimed_paid' || i.hold === 'owner')).map((i) => ({ id: i.id, client: i.client, hold: i.hold })),
      limits: { maxInstalments: w.max_instalments, maxPlanDays: w.max_plan_days, minFirstPct: w.min_first_pct },
      gemini: geminiReady(), google: { ready: googleReady(), email: g?.email ?? null, connectedAt: g?.connected_at ?? null },
    });
  });

  api.get('/invoices', async (_req, res) => { res.json(await loadInvoices(db.q, ws(res))); });
  api.get('/invoices/:id', async (req, res) => {
    const inv = await loadInvoice(db.q, ws(res), id(req));
    const messages = await db.q('select id, direction, from_email, subject, body, on_date, analysis, read_by, problems, processed from messages where invoice_id = $1 order by id', [inv.id]);
    const activity = await db.q('select id, on_date, actor, what, why from activity where invoice_id = $1 order by id desc limit 60', [inv.id]);
    const documents = await db.q('select id, kind, title, body from documents where invoice_id = $1 order by id', [inv.id]);
    const traces = await db.q('select id, on_date, title, outcome, steps from traces where invoice_id = $1 order by created_at desc, id desc limit 20', [inv.id]);
    const findings = await db.q(`select f.item_id, f.advice, f.choice, f.reason, f.quotes, f.found_by, f.state from findings f where f.invoice_id = $1 order by f.id`, [inv.id]);
    res.json({ ...inv, messages, activity, documents, traces, findings });
  });

  // --- Approvals ---
  api.get('/approvals', async (_req, res) => {
    res.json(await db.q(
      `select a.id, a.kind, a.stage, a.subject, a.body, a.reason, a.warning, a.drafted_by, a.state, a.error, a.plan_id, a.on_date, a.invoice_id,
              i.number, i.currency, c.name as client, c.contact, c.email, m.body as message, m.analysis, m.read_by, m.on_date as message_on,
              (select json_build_object('instalments', p.instalments, 'round', p.round, 'within_limits', p.within_limits, 'state', p.state) from plans p where p.id = a.plan_id) as plan,
              (select coalesce(json_agg(json_build_object('item_id', f.item_id, 'line', it.description, 'cents', it.amount_cents, 'currency', i.currency, 'advice', f.advice, 'choice', f.choice, 'reason', f.reason, 'quotes', f.quotes, 'found_by', f.found_by) order by it.position), '[]')
                 from findings f join invoice_items it on it.id = f.item_id where f.message_id = a.message_id and f.state = 'open') as findings
       from actions a join invoices i on i.id = a.invoice_id join clients c on c.id = i.client_id left join messages m on m.id = a.message_id
       where a.workspace = $1 and a.state in ('pending','failed','needs_check') order by a.id`, [ws(res).id]));
  });
  api.post('/actions/:id/approve', async (req, res) => {
    const edit = z.object({ subject: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(5000) }).parse(req.body);
    await db.q(`update actions set subject = $3, body = $4, auto = false, verdict = case when draft_body is null or draft_body = $4 then 'unchanged' else 'edited' end where id = $1 and workspace = $2 and state in ('pending','failed')`, [id(req), ws(res).id, edit.subject, edit.body]);
    const outcome = await sendAction(db, ws(res), id(req), 'owner');
    if (outcome === 'changed') await db.q('update actions set verdict = null where id = $1', [id(req)]);
    else void learnFromEdit(db, ws(res), id(req)).catch((e) => console.error('Could not learn from the edit:', e.message));
    res.json({ outcome });
  });
  api.post('/actions/:id/choose', async (req, res) => {
    const c = z.object({ itemId: z.number().int(), choice: z.enum(['keep', 'credit', 'ask']) }).parse(req.body);
    await chooseFinding(db, ws(res), id(req), c.itemId, c.choice);
    res.json({ ok: true });
  });
  api.post('/actions/:id/reject', async (req, res) => {
    const { note } = z.object({ note: z.string().trim().max(200).optional() }).parse(req.body);
    await rejectAction(db, ws(res), id(req));
    if (note) await learnFromEdit(db, ws(res), id(req), note);
    res.json({ ok: true, learned: Boolean(note && isStyleOnly(note)) });
  });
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
      await log(q, ws(res), inv.id, 'owner', 'Let the agent continue', inv.hold === 'claimed_paid' ? 'No payment was found' : inv.hold === 'owner' ? 'Given back to the agent' : 'Reply reviewed');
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

  api.post('/invoices/:id/documents', async (req, res) => {
    const d = z.object({ kind: z.enum(['contract', 'email', 'note']), title: z.string().trim().min(1).max(120), body: z.string().trim().min(20).max(200_000) }).parse(req.body);
    await db.tx(async (q) => {
      const inv = await loadInvoice(q, ws(res), id(req));
      await addDocument(q, ws(res), inv.id, d);
      await log(q, ws(res), inv.id, 'owner', `Added a document: ${d.title}`);
    });
    res.json({ ok: true });
  });
  api.delete('/documents/:id', async (req, res) => {
    await db.q('delete from documents where id = $1 and workspace = $2', [id(req), ws(res).id]);
    res.json({ ok: true });
  });

  // --- Bank payments ---
  api.get('/payments', async (_req, res) => {
    res.json(await db.q(`select id, booked_on::text as booked_on, amount_cents, currency, payer, reference, state, why, parts from bank_payments where workspace = $1
      order by (state in ('suggested','unmatched')) desc, booked_on desc, id desc limit 200`, [ws(res).id]));
  });
  api.post('/payments/import', async (req, res) => {
    res.json(await importBankLines(db, ws(res), readBankStatement(z.object({ csv: z.string().max(900_000) }).parse(req.body).csv)));
  });
  api.post('/payments/:id/confirm', async (req, res) => { await confirmMatch(db, ws(res), id(req)); res.json({ ok: true }); });
  api.post('/payments/:id/ignore', async (req, res) => { await ignorePayment(db, ws(res), id(req)); res.json({ ok: true }); });
  api.post('/payments/:id/assign', async (req, res) => {
    await assignPayment(db, ws(res), id(req), z.object({ invoiceId: z.number().int() }).parse(req.body).invoiceId);
    res.json({ ok: true });
  });

  // --- Clients and what the agent has learned ---
  api.get('/clients', async (_req, res) => {
    const invoices = await loadInvoices(db.q, ws(res));
    const prefs = await db.q('select id, client_id, body, state from preferences where workspace = $1 and state <> $2 order by id desc', [ws(res).id, 'removed']);
    res.json((await loadClients(db.q, ws(res).id)).map((c) => {
      const open = invoices.filter((i) => i.client_id === c.id && i.balance > 0);
      return { ...c, open: open.length, owed: open.reduce((n, i) => n + i.balance, 0), currency: open[0]?.currency ?? 'USD', preferences: prefs.filter((p) => p.client_id === c.id) };
    }));
  });
  api.post('/clients/:id/group', async (req, res) => {
    const { group } = z.object({ group: z.enum(['on_time', 'mixed', 'late', 'new']).nullable() }).parse(req.body);
    const [c] = await db.q('update clients set group_override = $3 where id = $1 and workspace = $2 returning name', [id(req), ws(res).id, group]);
    if (!c) throw new NotFound('Client not found');
    await log(db.q, ws(res), null, 'owner', group ? `Changed how the agent treats ${c.name}` : `Let the agent judge ${c.name} again`);
    res.json({ ok: true });
  });
  api.post('/preferences', async (req, res) => {
    const p = z.object({ clientId: z.number().int().nullable(), body: z.string().trim() }).parse(req.body);
    if (!isStyleOnly(p.body)) throw new BadRequest('A preference can only be about wording and tone, in up to 200 characters');
    if (p.clientId && !(await db.q('select 1 from clients where id = $1 and workspace = $2', [p.clientId, ws(res).id])).length) throw new NotFound('Client not found');
    await db.q(`insert into preferences (workspace, client_id, body, state) values ($1,$2,$3,'active')`, [ws(res).id, p.clientId, p.body]);
    res.json({ ok: true });
  });
  api.post('/preferences/:id', async (req, res) => {
    const { state } = z.object({ state: z.enum(['active', 'removed']) }).parse(req.body);
    const [p] = await db.q('update preferences set state = $3 where id = $1 and workspace = $2 returning id', [id(req), ws(res).id, state]);
    if (!p) throw new NotFound('Preference not found');
    res.json({ ok: true });
  });
  api.get('/preferences', async (_req, res) => {
    res.json(await db.q(`select p.id, p.client_id, p.body, p.state, c.name as client from preferences p left join clients c on c.id = p.client_id where p.workspace = $1 and p.state <> 'removed' order by p.state desc, p.id desc`, [ws(res).id]));
  });

  // --- Runs ---
  api.post('/jobs', async (_req, res) => { res.status(202).json({ job: await startJob(db, ws(res).id, 'daily') }); });
  api.get('/jobs/:job', async (req, res) => { res.json(await findJob(ws(res).id, req.params.job as string)); });

  // --- Settings and import ---
  api.put('/settings', async (req, res) => {
    const s = z.object({ mode: z.enum(['manual', 'autopilot']), graceDays: z.number().int().min(0).max(10), agency: z.string().trim().min(1).max(80),
      limits: z.object({ maxInstalments: z.number().int().min(1).max(12), maxPlanDays: z.number().int().min(7).max(365), minFirstPct: z.number().int().min(5).max(100) }) }).parse(req.body);
    await db.q('update workspaces set mode = $2, grace_days = $3, agency = $4, max_instalments = $5, max_plan_days = $6, min_first_pct = $7 where id = $1',
      [ws(res).id, s.mode, s.graceDays, s.agency, s.limits.maxInstalments, s.limits.maxPlanDays, s.limits.minFirstPct]);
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

  api.post('/demo/bank', demoOnly, async (_req, res) => {
    res.json(await importBankLines(db, ws(res), await sampleStatement(db.q, ws(res), today(ws(res)))));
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
