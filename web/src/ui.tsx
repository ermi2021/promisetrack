import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Activity, Finding, Instalment, Invoice, Step, Trace } from './types.ts';
import { day, money } from './api.ts';

// --- Icons: a small hand-drawn set, 24px grid, stroke follows the text colour ---
const PATHS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  invoices: 'M6 2h9l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM14 2v6h6M9 13h6M9 17h6',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  back: 'M19 12H5M12 19l-7-7 7-7',
  arrow: 'M5 12h14M12 5l7 7-7 7',
  chevron: 'm9 18 6-6-6-6',
  restart: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  spark: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  check: 'M20 6 9 17l-5-5',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  reply: 'm9 17-5-5 5-5M20 18v-2a4 4 0 0 0-4-4H4',
  play: 'M6 4l14 8-14 8z',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  x: 'M18 6 6 18M6 6l12 12',
  bank: 'M3 10 12 4l9 6M4 10h16M6 10v8M10 10v8M14 10v8M18 10v8M3 20h18',
  users: 'M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9.500 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.900M16 3.100a4 4 0 0 1 0 7.800',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.300-4.300',
  file: 'M14 2H6a1 1 0 0 0-1 1v18a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7zM14 2v5h5M9 13h6M9 17h4',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  monitor: 'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4',
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, className = 'size-5' }: { name: IconName; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden><path d={PATHS[name]} /></svg>
);

export function Button({ kind = 'plain', size = 'md', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain' | 'quiet' | 'danger'; size?: 'sm' | 'md' | 'lg' }) {
  const look = {
    main: 'bg-carbon text-white shadow-sm shadow-carbon/30 hover:bg-carbon-deep active:bg-carbon-deep',
    plain: 'bg-surface text-text border border-line shadow-sm hover:border-faint active:bg-desk',
    quiet: 'bg-transparent text-soft hover:bg-desk hover:text-text',
    danger: 'bg-transparent text-pink-ink hover:bg-pink',
  }[kind];
  const sizes = { sm: 'h-8 px-3 text-sm rounded-lg gap-1.5', md: 'h-10 px-4 rounded-xl gap-2', lg: 'h-12 px-6 text-base rounded-xl gap-2' }[size];
  return <button type="button" className={`inline-flex items-center justify-center font-semibold whitespace-nowrap transition-colors ${sizes} ${look} ${className}`} {...rest} />;
}
// For links that should look like buttons.
export const buttonLook = (kind: 'main' | 'plain' = 'main') => `inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 font-semibold whitespace-nowrap transition-colors ${kind === 'main' ? 'bg-carbon text-white shadow-sm shadow-carbon/30 hover:bg-carbon-deep' : 'bg-surface text-text border border-line shadow-sm hover:border-faint'}`;

export const Note = ({ children, tone = 'plain' }: { children: ReactNode; tone?: 'plain' | 'canary' | 'pink' }) => (
  <div className={`rounded-xl px-4 py-3 ${{ plain: 'bg-desk', canary: 'bg-canary text-canary-ink', pink: 'bg-pink text-pink-ink' }[tone]}`}>{children}</div>
);

export const Loading = ({ error }: { error?: string }) => (
  <div className="flex flex-col items-center gap-3 py-24 text-soft" role={error ? 'alert' : 'status'}>
    {error ? <Icon name="alert" className="size-6 text-pink-ink" /> : <span className="size-6 animate-spin rounded-full border-2 border-line border-t-carbon" />}
    <p>{error || 'Loading'}</p>
  </div>
);

export const PageTitle = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-[1.75rem] leading-tight sm:text-4xl">{title}</h1>{sub && <p className="mt-1.5 text-soft sm:text-base">{sub}</p>}</div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>
);

// Details most people never need. They stay one tap away.
export const Fold = ({ title, hint, children }: { title: string; hint: string; children: ReactNode }) => (
  <details className="sheet group">
    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-5 py-4 hover:bg-desk/60 sm:px-6 [&::-webkit-details-marker]:hidden">
      <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-soft">{hint}</span></span>
      <Icon name="chevron" className="size-4 text-faint transition-transform group-open:rotate-90" />
    </summary>
    <div className="border-t border-line px-5 py-5 sm:px-6">{children}</div>
  </details>
);

// A ready-made file is easier than a list of column names.
export const Template = ({ name, rows }: { name: string; rows: string }) => (
  <a className="font-semibold text-carbon hover:underline" download={name} href={`data:text/csv;charset=utf-8,${encodeURIComponent(rows)}`}>Download an example file</a>
);

export const FileDrop = ({ label, hint, accept, disabled, onFile }: { label: string; hint: ReactNode; accept: string; disabled: boolean; onFile: (file: File) => void }) => (
  <label className="mt-4 flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 border-dashed border-line px-4 py-6 text-center transition-colors focus-within:border-carbon hover:border-carbon hover:bg-carbon-tint/30">
    <Icon name="upload" className="size-6 text-carbon" />
    <span className="font-semibold text-carbon">{label}</span>
    <span className="text-sm text-soft" role="status">{hint}</span>
    <input type="file" accept={accept} disabled={disabled} className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) onFile(file); e.target.value = ''; }} />
  </label>
);

const initialsOf = (name: string) => name.replace(/&/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
// Each client keeps one colour, so a list is easy to scan.
const FACES = ['bg-[#e3e6fd] text-[#2f319f]', 'bg-[#d8f0ea] text-[#0f5f52]', 'bg-[#fbe3d6] text-[#8f3b14]', 'bg-[#f3def3] text-[#7a2a7c]', 'bg-[#dcebfa] text-[#1b4f86]', 'bg-[#f5ebc6] text-[#695008]'];
const face = (name: string) => FACES[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % FACES.length];
export const Avatar = ({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) => (
  <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold ${face(name)} ${size === 'lg' ? 'size-14 text-lg' : 'size-10 text-sm'}`}>{initialsOf(name)}</span>
);

type Tone = 'paid' | 'dispute' | 'promise' | 'overdue' | 'due';
export const TONES: Record<Tone, { pill: string; dot: string }> = {
  paid: { pill: 'bg-ok-tint text-ok', dot: 'bg-ok' },
  dispute: { pill: 'bg-pink text-pink-ink', dot: 'bg-pink-strong' },
  promise: { pill: 'bg-canary text-canary-ink', dot: 'bg-canary-strong' },
  overdue: { pill: 'bg-ember text-ember-ink', dot: 'bg-ember-strong' },
  due: { pill: 'bg-desk text-soft', dot: 'bg-later' },
};
export function statusOf(i: Invoice): { text: string; tone: Tone } {
  const active = i.promises.find((p) => p.state === 'active');
  if (i.balance === 0) return { text: 'Paid', tone: 'paid' };
  if (i.hold === 'claimed_paid') return { text: 'Says it is paid', tone: 'dispute' };
  if (i.hold === 'owner') return { text: 'Needs a call', tone: 'dispute' };
  if (i.hold === 'review') return { text: 'Needs your answer', tone: 'dispute' };
  if (i.collectible === 0) return { text: 'Disputed', tone: 'dispute' };
  if (active) return { text: `Promised ${day(active.due_on)}`, tone: 'promise' };
  if (i.plans.some((p) => p.state === 'offered')) return { text: 'Waiting for an answer', tone: 'promise' };
  if (i.promises.some((p) => p.state === 'missed')) return { text: 'Payment missed', tone: 'overdue' };
  if (i.daysOverdue > 0) return { text: `${i.daysOverdue} day${i.daysOverdue === 1 ? '' : 's'} overdue`, tone: 'overdue' };
  return { text: `Due ${day(i.due_on)}`, tone: 'due' };
}
export const Pill = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13px] font-semibold whitespace-nowrap ${TONES[tone].pill}`}>
    <span className={`size-1.5 rounded-full ${TONES[tone].dot}`} />{children}
  </span>
);
export function Status({ invoice }: { invoice: Invoice }) {
  const s = statusOf(invoice);
  return <Pill tone={s.tone}>{s.text}</Pill>;
}

const flat = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').toLowerCase();
// Shows the client's email with the exact words the agent relied on marked in it.
export function Evidence({ body, analysis }: { body: string; analysis: any }) {
  const marks: { from: number; to: number; tone: string; label: string }[] = [];
  const add = (quote: string, tone: string, label: string) => {
    const from = quote ? flat(body).indexOf(flat(quote)) : -1;
    if (from >= 0 && !marks.some((m) => from < m.to && from + quote.length > m.from)) marks.push({ from, to: from + quote.length, tone, label });
  };
  for (const p of analysis?.promises ?? []) add(p.quote, 'bg-canary', 'Promise');
  for (const d of analysis?.disputes ?? []) add(d.quote, 'bg-pink', 'Dispute');
  if (analysis?.already_paid?.claimed) add(analysis.already_paid.quote, 'bg-pink', 'Says it is paid');
  if (analysis?.more_time?.asked) add(analysis.more_time.quote, 'bg-carbon-tint', 'Needs time');
  if (analysis?.accepts_offer?.accepted) add(analysis.accepts_offer.quote, 'bg-ok-tint', 'Accepts the plan');
  for (const q of analysis?.questions ?? []) add(q.quote, 'bg-later/60', 'Question');
  marks.sort((a, b) => a.from - b.from);
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    out.push(body.slice(at, m.from), <mark key={m.from} className={m.tone} title={m.label}>{body.slice(m.from, m.to)}</mark>);
    at = m.to;
  }
  out.push(body.slice(at));
  return (
    <>
      <p className="max-w-[68ch] whitespace-pre-wrap [overflow-wrap:anywhere]">{out}</p>
      {marks.length > 0 && (
        <p className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-soft">
          {[...new Map(marks.map((m) => [m.label, m])).values()].map((m) => <span key={m.label} className="inline-flex items-center gap-1.5"><span className={`inline-block size-2.5 rounded-sm ${m.tone}`} />{m.label}</span>)}
        </p>
      )}
    </>
  );
}

const ACTOR: Record<Activity['actor'], { icon: IconName; look: string }> = {
  agent: { icon: 'spark', look: 'bg-carbon-tint text-carbon' },
  owner: { icon: 'user', look: 'bg-ok-tint text-ok' },
  client: { icon: 'mail', look: 'bg-canary text-canary-ink' },
};
// A feed grouped by day, newest first.
export function ActivityList({ items, showClient = false }: { items: Activity[]; showClient?: boolean }) {
  if (!items.length) return <p className="text-soft">Nothing yet. Choose “Check now” on the dashboard to start.</p>;
  const groups: [string, Activity[]][] = [];
  for (const a of items) {
    const last = groups[groups.length - 1];
    if (last && last[0] === a.on_date) last[1].push(a); else groups.push([a.on_date, [a]]);
  }
  return (
    <div className="space-y-4">
      {groups.map(([date, list]) => (
        <section key={date}>
          <h3 className="num mb-1 text-sm font-semibold tracking-normal text-soft [font-stretch:100%]">{day(date)}</h3>
          <ol>
            {list.map((a) => {
              const who = ACTOR[a.actor] ?? ACTOR.agent;
              return (
                <li key={a.id} className="relative flex gap-3 py-2">
                  <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full ${who.look}`}><Icon name={who.icon} className="size-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium leading-snug">{a.invoice_id && showClient ? <a className="hover:text-carbon" href={`#/invoices/${a.invoice_id}`}>{a.what}</a> : a.what}{a.actor === 'owner' && <span className="font-normal text-soft"> by you</span>}</p>
                    {(a.why || (showClient && a.client)) && <p className="mt-0.5 text-sm text-soft [overflow-wrap:anywhere]">{showClient && a.client && !a.what.includes(a.client) ? `${a.client}. ` : ''}{a.why}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
export const Schedule = ({ list, currency }: { list: Instalment[]; currency: string }) => (
  <ol className="grid gap-2 sm:grid-cols-3">
    {list.map((p, n) => (
      <li key={n} className="rounded-xl bg-canary px-3.5 py-2.5 text-canary-ink"><span className="block text-xs font-semibold">{day(p.due_on)}</span><span className="num font-semibold">{money(p.amount_cents, currency)}</span></li>
    ))}
  </ol>
);

export const ADVICE = { keep: 'Keep the charge', credit: 'Remove the charge', ask: 'Ask the client' } as const;
export const Proof = ({ f }: { f: Finding }) => (
  <>
    <p className="flex items-start gap-2 text-sm"><Icon name="search" className="mt-0.5 size-4 text-faint" /><span><span className="font-semibold">{f.advice === 'ask' ? 'No clear proof found.' : `We suggest: ${ADVICE[f.advice].toLowerCase()}.`}</span> {f.reason}.</span></p>
    {f.quotes.map((q, n) => (
      <figure key={n} className="mt-2 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-text">
        <blockquote className="text-sm [overflow-wrap:anywhere]">“{q.quote}”</blockquote>
        <figcaption className="mt-1 flex items-center gap-1.5 text-xs font-medium text-soft"><Icon name="file" className="size-3.5" />{q.source}</figcaption>
      </figure>
    ))}
  </>
);

const STEP: Record<Step['kind'], IconName> = { read: 'mail', ai: 'spark', evidence: 'search', check: 'check', result: 'arrow' };
// Every decision, step by step.
export const Traces = ({ list }: { list: Trace[] }) => (
  <div className="divide-y divide-line">
    {list.map((t, n) => (
      <details key={t.id} open={n === 0} className="group py-3 first:pt-0 last:pb-0">
        <summary className="flex cursor-pointer list-none items-start gap-3 rounded-lg [&::-webkit-details-marker]:hidden">
          <Icon name="chevron" className="mt-1 size-4 text-faint transition-transform group-open:rotate-90" />
          <span className="min-w-0 flex-1"><span className="block font-medium leading-snug">{t.outcome}</span><span className="text-sm text-soft">{t.title} · {day(t.on_date)}</span></span>
        </summary>
        <ol className="mt-3 ml-7 space-y-2">
          {t.steps.map((s, k) => (
            <li key={k} className="flex items-start gap-2.5 text-sm">
              <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${s.kind === 'check' ? (s.ok ? 'bg-ok-tint text-ok' : 'bg-pink text-pink-ink') : 'bg-carbon-tint text-carbon'}`}><Icon name={s.kind === 'check' && !s.ok ? 'x' : STEP[s.kind]} className="size-3" /></span>
              <span className={`min-w-0 [overflow-wrap:anywhere] ${s.kind === 'result' ? 'font-medium' : 'text-soft'}`}>{s.kind === 'check' && !s.ok && <span className="sr-only">Stopped here: </span>}{s.text}</span>
            </li>
          ))}
        </ol>
      </details>
    ))}
  </div>
);
export { money };
