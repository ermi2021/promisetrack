import { type ButtonHTMLAttributes, StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { api, day, useData, useJob, useRoute } from './api.ts';
import { Approvals } from './Approvals.tsx';
import { Clients } from './Clients.tsx';
import { Dashboard } from './Dashboard.tsx';
import { InvoicePage, Invoices } from './Invoices.tsx';
import { Payments } from './Payments.tsx';
import { Settings } from './Settings.tsx';
import { useTheme } from './theme.ts';
import type { Overview } from './types.ts';
import { Button, Evidence, Icon, type IconName, Loading } from './ui.tsx';

interface Session { workspace: { kind: 'demo' | 'live'; agency: string } | null; ownerLogin: boolean }

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api<Session>('/session').then(setSession, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  if (!session) return <Loading error={error} />;
  return session.workspace ? <Workspace signOut={load} /> : <Welcome ownerLogin={session.ownerLogin} done={load} />;
}

const Mark = ({ className = 'size-8' }: { className?: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden>
    <rect width="32" height="32" rx="9" fill="var(--color-carbon)" />
    <path d="m9.5 16.5 4.5 4.5 8.5-9.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="25.5" cy="6.5" r="4.5" fill="var(--color-canary-strong)" stroke="var(--color-surface)" strokeWidth="2" />
  </svg>
);
const Logo = () => (
  <span className="flex items-center gap-2.5 text-[17px] font-bold tracking-tight [font-stretch:108%]"><Mark />PromiseTrack</span>
);

function Welcome({ ownerLogin, done }: { ownerLogin: boolean; done: () => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (path: string, body: unknown) => {
    setBusy(true); setError('');
    try { await api(path, body); location.hash = '/'; await done(); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  const email = "Hi, we'll pay half Friday, but the second item is wrong.";
  return (
    <div className="relative min-h-dvh overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_85%_-10%,rgb(61_63_212/0.14),transparent),radial-gradient(40rem_24rem_at_-10%_110%,rgb(240_180_28/0.16),transparent)]" />
      <main className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 py-5 sm:px-8 sm:py-7">
        <div className="flex items-center justify-between"><Logo /><ThemeButton /></div>
        <div className="grid flex-1 items-center gap-12 py-10 sm:py-14 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          <div className="animate-rise">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-carbon/15 bg-surface/70 px-3 py-1 text-sm font-medium text-carbon shadow-sm backdrop-blur"><Icon name="spark" className="size-4" />AI accounts receivable agent</span>
            <h1 className="mt-5 text-[2.5rem] leading-[1.04] sm:text-6xl">Reminder tools send emails. <span className="text-carbon">This agent handles the replies.</span></h1>
            <p className="mt-5 max-w-[46ch] text-lg text-soft">PromiseTrack helps agencies get paid. It prevents late payments, negotiates plans, settles disputes with evidence, and matches the money when it arrives.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Button kind="main" size="lg" className="w-full sm:w-auto" disabled={busy} onClick={() => go('/demo', {})}>Open the demo<Icon name="arrow" className="size-4" /></Button>
              <p className="text-sm text-soft sm:max-w-[22ch]">Made-up clients, your own private copy, no real emails.</p>
            </div>
            {ownerLogin && (
              <form className="mt-10 max-w-sm" onSubmit={(e) => { e.preventDefault(); void go('/login', { password }); }}>
                <label htmlFor="password" className="text-sm font-semibold">Owner sign in</label>
                <div className="mt-1.5 flex gap-2"><input id="password" type="password" autoComplete="current-password" placeholder="Password" className="field" value={password} onChange={(e) => setPassword(e.target.value)} /><Button type="submit" disabled={busy || !password} className="h-auto! shrink-0">Sign in</Button></div>
              </form>
            )}
            {error && <p role="alert" className="mt-3 font-medium text-pink-ink">{error}</p>}
          </div>

          <div className="relative animate-rise [animation-delay:80ms]" aria-label="Example">
            <div className="sheet p-5 sm:p-6">
              <div className="mb-3 flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-full bg-canary text-sm font-semibold text-canary-ink">ML</span>
                <div className="min-w-0 flex-1"><p className="font-semibold leading-tight">Maya, Larkspur Outdoor</p><p className="text-sm text-soft">Re: Invoice INV-1042</p></div>
                <span className="text-sm text-faint">9:41</span>
              </div>
              <div className="text-lg"><Evidence body={email} analysis={{ promises: [{ quote: "we'll pay half Friday" }], disputes: [{ quote: 'the second item is wrong' }] }} /></div>
            </div>
            <div className="ml-5 border-l-2 border-dashed border-line py-2 pl-5 text-sm font-medium text-soft sm:ml-8"><span className="inline-flex items-center gap-1.5"><Icon name="spark" className="size-4 text-carbon" />The agent reads it</span></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-canary p-5 text-canary-ink shadow-card"><Icon name="calendar" /><p className="mt-3 text-lg font-semibold">$2,400 expected Friday</p><p className="mt-1 text-sm">Reminders wait. If it does not arrive, the agent follows up.</p></div>
              <div className="rounded-2xl bg-pink p-5 text-pink-ink shadow-card"><Icon name="alert" /><p className="mt-3 text-lg font-semibold">$1,000 paused</p><p className="mt-1 text-sm">It searches the contract for proof and drafts an answer for you.</p></div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

const TABS: [string, string, IconName][] = [['/', 'Dashboard', 'home'], ['/invoices', 'Invoices', 'invoices'], ['/approvals', 'Approvals', 'inbox'], ['/payments', 'Payments', 'bank'], ['/clients', 'Clients', 'users']];

function Workspace({ signOut }: { signOut: () => Promise<void> }) {
  const route = useRoute();
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [working, setWorking] = useState(false);
  const { data: o, error } = useData<Overview>('/overview', version);
  const refresh = () => setVersion((v) => v + 1);

  const { job, follow } = useJob((j) => {
    refresh();
    if (j.state === 'failed') return setMessage({ text: `The run stopped: ${j.error}`, bad: true });
    const r = j.result;
    setMessage({ text: j.kind === 'replies' ? 'The agent read the reply' : `Checked ${r.checked} invoices. ${r.sent} sent, ${r.waiting} waiting for you${r.missed ? `, ${r.missed} missed promise${r.missed === 1 ? '' : 's'}` : ''}.` });
  });
  useEffect(() => { if (!message || message.bad) return; const t = setTimeout(() => setMessage(null), 6000); return () => clearTimeout(t); }, [message]);

  // Every button goes through here: run it, refresh the screen, say what happened.
  const act = async (work: () => Promise<unknown>, done?: string) => {
    setWorking(true);
    try { await work(); if (done) setMessage({ text: done }); return true; }
    catch (e: any) { if (e.status === 401) await signOut(); setMessage({ text: e.message, bad: true }); return false; }
    finally { setWorking(false); refresh(); }
  };
  const start = (path: string, body: unknown = {}) => act(async () => { void follow((await api(path, body)).job); });

  if (!o) return <Loading error={error} />;
  const busy = working || job !== null;
  const path = route.split('?')[0];
  const invoice = path.match(/^\/invoices\/(\d+)$/);
  const isOn = (to: string) => (to === '/' ? path === '/' : path.startsWith(to));
  const leave = () => act(async () => { await api('/logout', {}); await signOut(); });
  const badge = (n: number, extra = '') => n > 0 && <span className={`num grid min-w-5 place-items-center rounded-full bg-carbon px-1.5 text-[11px] leading-5 font-bold text-white ${extra}`}>{n}</span>;

  return (
    <div className="min-h-dvh pb-28 lg:pb-16">
      <header className="sticky top-0 z-30 border-b border-line/80 bg-surface/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:h-16 sm:px-6">
          <a href="#/" aria-label="PromiseTrack dashboard"><Logo /></a>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
            {TABS.map(([to, name]) => (
              <a key={to} href={`#${to}`} aria-current={isOn(to) ? 'page' : undefined}
                className={`flex items-center gap-2 rounded-full px-3 py-1.5 font-medium xl:px-3.5 transition-colors ${isOn(to) ? 'bg-carbon-tint text-carbon' : 'text-soft hover:bg-desk hover:text-text'}`}>
                {name}{to === '/approvals' && badge(o.waiting)}{to === '/payments' && badge(o.bankWaiting)}
              </a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden max-w-48 truncate text-sm text-soft xl:inline">{o.agency}</span>
            <ThemeButton />
            <a href="#/settings" aria-label="Settings" title="Settings" aria-current={isOn('/settings') ? 'page' : undefined} className={`grid size-9 shrink-0 place-items-center rounded-full transition-colors ${isOn('/settings') ? 'bg-carbon-tint text-carbon' : 'text-soft hover:bg-desk hover:text-text'}`}><Icon name="settings" className="size-[18px]" /></a>
            <Button kind="quiet" size="sm" className="px-2! lg:px-3!" aria-label={o.kind === 'demo' ? 'Leave demo' : 'Sign out'} title={o.kind === 'demo' ? 'Leave demo' : 'Sign out'} onClick={leave}><Icon name="logout" className="size-4" /><span className="hidden xl:inline">{o.kind === 'demo' ? 'Leave demo' : 'Sign out'}</span></Button>
          </div>
        </div>
        {o.kind === 'demo' && (
          <div className="border-t border-canary-strong/30 bg-canary/80 text-canary-ink">
            <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-1.5 sm:px-6">
              <p className="min-w-0 flex-1 truncate text-sm"><span className="font-semibold">Demo</span><span className="hidden sm:inline"> with sample data. Today is</span><span className="sm:hidden"> ·</span> <strong className="font-semibold">{day(o.today)}</strong></p>
              <DemoButton disabled={busy} onClick={() => start('/demo/advance', { days: 1 })}><span className="sm:hidden">+1 day</span><span className="hidden sm:inline">Next day</span></DemoButton>
              <DemoButton disabled={busy} onClick={() => start('/demo/advance', { days: 7 })}><span className="sm:hidden">+1 week</span><span className="hidden sm:inline">Skip a week</span></DemoButton>
              <DemoButton disabled={busy} aria-label="Start over" onClick={() => act(async () => { await api('/demo', {}); location.hash = '/'; }, 'The demo is back to the start')}><Icon name="restart" className="size-4" /><span className="hidden sm:inline">Start over</span></DemoButton>
            </div>
          </div>
        )}
      </header>

      <main key={path} className="mx-auto max-w-6xl animate-rise px-4 py-5 sm:px-6 sm:py-8">
        {invoice ? <InvoicePage key={invoice[1]} id={Number(invoice[1])} version={version} o={o} act={act} follow={follow} busy={busy} />
          : path === '/invoices' ? <Invoices version={version} act={act} busy={busy} />
          : path === '/approvals' ? <Approvals version={version} act={act} busy={busy} />
          : path === '/settings' ? <Settings o={o} act={act} busy={busy} route={route} version={version} />
          : path === '/payments' ? <Payments version={version} o={o} act={act} busy={busy} />
          : path === '/clients' ? <Clients version={version} act={act} busy={busy} />
          : <Dashboard o={o} run={() => start('/jobs')} busy={busy} />}
      </main>

      {/* Phone navigation sits under the thumb. */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/90 backdrop-blur-xl lg:hidden" aria-label="Main">
        <div className="grid grid-cols-5">
          {TABS.map(([to, name, icon]) => (
            <a key={to} href={`#${to}`} aria-current={isOn(to) ? 'page' : undefined} className={`relative flex flex-col items-center gap-0.5 pt-2.5 pb-2 text-[11px] font-semibold ${isOn(to) ? 'text-carbon' : 'text-faint'}`}>
              <span className="relative"><Icon name={icon} className="size-6" />{to === '/approvals' && badge(o.waiting, 'absolute -top-1.5 -right-2.5 ring-2 ring-surface')}{to === '/payments' && badge(o.bankWaiting, 'absolute -top-1.5 -right-2.5 ring-2 ring-surface')}</span>
              {name}
            </a>
          ))}
        </div>
      </nav>

      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 lg:bottom-6" role="status" aria-live="polite">
        {(job || message) && (
          <div className={`pointer-events-auto flex w-full max-w-xl animate-rise items-center gap-3 rounded-2xl px-4 py-3 font-medium shadow-float sm:w-auto ${!job && message?.bad ? 'bg-pink text-pink-ink' : 'bg-text text-surface'}`}>
            {job ? <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-surface/30 border-t-surface" /> : <Icon name={message?.bad ? 'alert' : 'check'} className="size-4" />}
            <span className="min-w-0 flex-1">{job ? job.progress : message!.text}</span>
            {!job && <button type="button" aria-label="Close" className="-mr-1 grid size-7 place-items-center rounded-full hover:bg-surface/10" onClick={() => setMessage(null)}><Icon name="x" className="size-4" /></button>}
          </div>
        )}
      </div>
    </div>
  );
}

// One tap flips between light and dark; Settings also offers "follow the device".
function ThemeButton() {
  const { dark, choose } = useTheme();
  const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button type="button" onClick={() => choose(dark ? 'light' : 'dark')} aria-label={label} title={label}
      className="grid size-9 shrink-0 place-items-center rounded-full text-soft transition-colors hover:bg-desk hover:text-text">
      <Icon name={dark ? 'sun' : 'moon'} className="size-[18px]" />
    </button>
  );
}

const DemoButton = (p: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" {...p} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-canary-strong/40 bg-surface/80 px-2.5 text-[13px] font-semibold text-canary-ink shadow-sm hover:bg-surface" />
);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
