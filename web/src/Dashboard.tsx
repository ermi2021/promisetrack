import { useState } from 'react';
import { day, money } from './api.ts';
import type { Overview, Totals } from './types.ts';
import { ActivityList, Button, buttonLook, Icon, type IconName, PageTitle } from './ui.tsx';

export function Dashboard({ o, run, busy }: { o: Overview; run: () => void; busy: boolean }) {
  const [all, setAll] = useState(false);
  if (!o.totals.length) return <FirstSteps o={o} />;
  const n = o.waiting + o.bankWaiting + o.yours.length + (o.kind === 'live' && !o.google.email ? 1 : 0);
  return (
    <div className="space-y-5 lg:space-y-6">
      <PageTitle title={n ? `${n === 1 ? 'One thing needs' : `${n} things need`} you today` : 'You’re all caught up'} sub={lastCheck(o)}>
        <Button onClick={run} disabled={busy}><Icon name="restart" className="size-4" />Check now</Button>
      </PageTitle>
      {/* Two columns on wide screens. On a phone they merge, and what needs you comes first. */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
        <div className="contents lg:flex lg:flex-col lg:gap-6">
          {o.totals.map((t) => <Owed key={t.currency} t={t} />)}
          {o.forecast && <Cash f={o.forecast} kind={o.kind} />}
        </div>
        <div className="contents lg:flex lg:flex-col lg:gap-6">
          <div className="max-lg:-order-1"><ToDo o={o} /></div>
          <Promised o={o} />
        </div>
      </div>
      <section className="sheet p-5 sm:p-7">
        <h2 className="mb-4 text-xl">Recent activity</h2>
        <ActivityList items={o.activity.slice(0, all ? 40 : 4)} showClient />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-soft">
          {o.activity.length > 4 && <Button size="sm" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show more'}</Button>}
          {o.drafts.total > 0 && <span>You approved <span className="num font-semibold text-text">{o.drafts.unchanged} of {o.drafts.total}</span> emails without changing them.</span>}
        </div>
      </section>
    </div>
  );
}

// A new account sees three steps instead of an empty dashboard.
function FirstSteps({ o }: { o: Overview }) {
  const steps = [
    ...(o.kind === 'live' ? [{ done: Boolean(o.google.email), title: 'Connect your Gmail', text: 'Emails to clients come from your own address.', to: '#/settings', cta: 'Connect' }] : []),
    { done: false, title: 'Add your invoices', text: 'Use an export from your invoicing tool, or our example file.', to: '#/invoices', cta: 'Add invoices' },
    { done: false, title: 'Choose how much help you want', text: 'Approve every email yourself, or let the routine ones go out alone.', to: '#/settings', cta: 'Choose' },
  ];
  return (
    <section className="sheet mx-auto max-w-2xl p-5 sm:p-8">
      <h1 className="text-2xl sm:text-3xl">Let’s get you paid</h1>
      <p className="mt-1 text-soft">{steps.length === 3 ? 'Three' : 'Two'} short steps, then PromiseTrack follows up on every invoice for you.</p>
      <ol className="mt-6 divide-y divide-line">
        {steps.map((s, n) => (
          <li key={s.title} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
            <span className={`num grid size-9 shrink-0 place-items-center rounded-full font-semibold ${s.done ? 'bg-ok-tint text-ok' : 'bg-carbon-tint text-carbon'}`}>{s.done ? <Icon name="check" className="size-4" /> : n + 1}</span>
            <div className="min-w-0 flex-1 basis-52"><h2 className="font-semibold">{s.title}</h2><p className="text-sm text-soft">{s.text}</p></div>
            {!s.done && <a href={s.to} className={buttonLook(steps.findIndex((x) => !x.done) === n ? 'main' : 'plain')}>{s.cta}</a>}
          </li>
        ))}
      </ol>
    </section>
  );
}

// Answers one question: what do you need from me?
function ToDo({ o }: { o: Overview }) {
  const list: { icon: IconName; title: string; text: string; to: string }[] = [
    ...(o.kind === 'live' && !o.google.email ? [{ icon: 'mail' as const, title: 'Connect your Gmail', text: 'No emails can be sent until you do.', to: '#/settings' }] : []),
    ...(o.waiting ? [{ icon: 'inbox' as const, title: `${o.waiting} email${o.waiting === 1 ? '' : 's'} to approve`, text: 'Already written. Nothing is sent until you say yes.', to: '#/approvals'}] : []),
    ...(o.bankWaiting ? [{ icon: 'bank' as const, title: `${o.bankWaiting} payment${o.bankWaiting === 1 ? '' : 's'} to check`, text: 'Tell us which invoice the money is for.', to: '#/payments'}] : []),
    ...o.yours.map((y) => (y.hold === 'owner'
      ? { icon: 'user' as const, title: `Call ${y.client}`, text: 'They missed two promised payments, so we stopped emailing.', to: `#/invoices/${y.id}` }
      : { icon: 'alert' as const, title: `${y.client} says they have paid`, text: 'Check your bank. Reminders are on hold until you do.', to: `#/invoices/${y.id}` })),
  ];
  if (!list.length) return (
    <section className="sheet flex flex-col items-start justify-center p-6 sm:p-7">
      <span className="grid size-12 place-items-center rounded-full bg-ok-tint text-ok"><Icon name="check" className="size-6" /></span>
      <h2 className="mt-4 text-xl">Nothing to do right now</h2>
      <p className="mt-1 text-soft">Your invoices are being followed up. When we need a decision from you, it will appear here.</p>
    </section>
  );
  return (
    <section className="sheet flex flex-col p-2.5" aria-label="What needs you">
      {list.map((x, n) => (
        <a key={x.to + x.title} href={x.to} className={`group flex items-center gap-3.5 rounded-2xl p-4 transition-colors ${n === 0 ? 'bg-carbon text-white hover:bg-carbon-deep' : 'hover:bg-desk'}`}>
          <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${n === 0 ? 'bg-white/15' : 'bg-carbon-tint text-carbon'}`}><Icon name={x.icon} /></span>
          <span className="min-w-0 flex-1"><span className="block text-base leading-snug font-semibold">{x.title}</span><span className={`mt-0.5 block text-sm ${n === 0 ? 'text-white/80' : 'text-soft'}`}>{x.text}</span></span>
          <Icon name="arrow" className="size-5 transition-transform group-hover:translate-x-0.5" />
        </a>
      ))}
    </section>
  );
}

function lastCheck(o: Overview) {
  const r = o.lastRun;
  if (!r) return 'Invoices are checked automatically once a day.';
  if (r.state === 'failed') return `The last check stopped: ${r.error}`;
  if (!r.finished_at) return 'Checking your invoices now.';
  return `Last checked ${new Date(r.finished_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
}

// Eight weeks of expected cash. Solid is what we expect, pale is how high it could go.
function Cash({ f, kind }: { f: NonNullable<Overview['forecast']>; kind: Overview['kind'] }) {
  const [on, setOn] = useState<number | null>(null);
  const top = Math.max(...f.weeks.map((w) => w.high), 1), m = (n: number) => money(Math.round(n / 100) * 100, f.currency);
  const total = f.weeks.reduce((n, w) => n + w.expected, 0), shown = on === null ? null : f.weeks[on];
  const short = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: f.currency, notation: 'compact', maximumFractionDigits: 1 }).format(n / 100);
  const label = (d: string) => day(d).split(' ').slice(1).join(' ');
  return (
    <section className="sheet flex flex-col p-5 sm:p-7">
      <h2 className="text-xl">Money coming in</h2>
      <p className="mt-0.5 min-h-11 text-sm text-soft" aria-live="polite">{shown
        ? <>Week of {label(shown.from)}: about <span className="num font-semibold text-text">{m(shown.expected)}</span>. Between {m(shown.low)} and {m(shown.high)}.</>
        : <>About <span className="num font-semibold text-text">{m(total)}</span> in the next 8 weeks. Choose a week to see more.</>}</p>
      <ol className="mt-3 grid h-48 grow grid-cols-8 gap-1.5 sm:gap-3" onMouseLeave={() => setOn(null)}>
        {f.weeks.map((w, n) => (
          <li key={w.from} className="flex min-w-0 flex-col">
            <button type="button" className="relative flex-1 rounded-lg" onMouseEnter={() => setOn(n)} onFocus={() => setOn(n)} onBlur={() => setOn(null)} onClick={() => setOn(n)}
              aria-label={`Week of ${label(w.from)}: about ${m(w.expected)}, between ${m(w.low)} and ${m(w.high)}`}>
              <span className="absolute inset-x-0 bottom-0 rounded-t-lg bg-carbon/15" style={{ height: `${(w.high / top) * 88}%` }} />
              <span className={`absolute inset-x-0 bottom-0 rounded-t-lg border-b-2 border-carbon ${on === n ? 'bg-carbon-deep' : 'bg-carbon'}`} style={{ height: `${(w.expected / top) * 88}%` }} />
              {w.expected / top > 0.04 && <span className="num absolute inset-x-0 text-center text-[11px] font-semibold whitespace-nowrap sm:text-xs" style={{ bottom: `calc(${(w.expected / top) * 88}% + 3px)` }}>{short(w.expected)}</span>}
            </button>
            <span className={`mt-2 text-center text-[10px] whitespace-nowrap sm:text-xs ${on === n ? 'font-semibold text-text' : 'text-faint'}`}>{label(w.from)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-soft"><span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-carbon" />Expected</span><span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-carbon/20" />Could go up to</span></p>
      {f.test && <details className="mt-3 border-t border-line pt-3 text-sm text-soft"><summary className="cursor-pointer font-medium hover:text-text">How reliable is this?</summary><p className="mt-1.5">We checked it against {f.test.invoices} past {kind === 'demo' ? 'sample ' : ''}invoices. It was off by {f.test.daysOff} days on average. Expecting everyone to pay on the due date was off by {f.test.simpleDaysOff}.</p></details>}
    </section>
  );
}

// The one bold thing on the page. The parts never overlap, so together they equal what is owed.
// Each part opens the invoices behind it.
function Owed({ t }: { t: Totals }) {
  const parts = [
    { name: 'Overdue', cents: t.overdue, fill: 'bg-[#ff8450]', show: 'overdue' },
    { name: 'Promised', cents: t.promised, fill: 'bg-[#f7c948]', show: 'promised' },
    { name: 'Disputed', cents: t.disputed, fill: 'bg-[#ff6f94]', show: 'disputed' },
    { name: 'Not due yet', cents: t.upcoming, fill: 'bg-white/30', show: 'not-paid' },
  ].filter((p) => p.cents > 0);
  return (
    <section className="flex flex-col rounded-[1.25rem] bg-night p-6 text-white shadow-card sm:p-8">
      <h2 className="text-base font-medium tracking-normal text-white/75 [font-stretch:100%]">Clients owe you</h2>
      <p className="num mt-1 text-5xl leading-none font-bold tracking-[-0.035em] [font-stretch:110%] sm:text-[4rem]">{money(t.owed, t.currency)}</p>
      {t.recovered > 0 && <p className="mt-4 text-white/75"><span className="num font-semibold text-[#7fe3b8]">{money(t.recovered, t.currency)}</span> already collected after we followed up</p>}
      <div className="mt-8">
        <div className="flex h-3.5 gap-1" aria-hidden>{parts.map((p) => <div key={p.name} className={`${p.fill} first:rounded-l-full last:rounded-r-full`} style={{ flexGrow: p.cents, flexBasis: 10 }} />)}</div>
        <ul className="-mx-2 mt-3 flex flex-wrap gap-x-1 gap-y-1">
          {parts.map((p) => (
            <li key={p.name} className="min-w-28 flex-1"><a href={`#/invoices?show=${p.show}`} className="block rounded-xl px-2 py-1.5 transition-colors hover:bg-white/10 focus-visible:outline-white">
              <span className="flex items-center gap-2 text-sm text-white/75"><span className={`size-2 rounded-full ${p.fill}`} />{p.name}</span>
              <span className="num mt-0.5 block text-lg font-semibold">{money(p.cents, t.currency)}</span>
            </a></li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// What clients said they will pay, soonest first.
function Promised({ o }: { o: Overview }) {
  const list = [...o.promises].sort((a, b) => a.due_on.localeCompare(b.due_on));
  return (
    <section className="sheet p-5 sm:p-7">
      <h2 className="text-xl">Promised payments</h2>
      <p className="mt-0.5 text-sm text-soft">{list.length ? 'What clients said they will pay, and when.' : 'When a client replies with a payment date, it appears here.'}</p>
      <ul className="mt-3 space-y-1">
        {list.map((p) => {
          const [wd, dd, mm] = day(p.due_on).replace(',', '').split(' ');
          return (
            <li key={p.id}>
              <a href={`#/invoices/${p.invoiceId}`} className="-mx-2.5 flex items-center gap-3.5 rounded-xl p-2.5 transition-colors hover:bg-desk">
                <span className={`grid w-12 shrink-0 place-items-center rounded-lg py-1.5 text-center leading-tight ${p.state === 'missed' ? 'bg-ember text-ember-ink' : 'bg-canary text-canary-ink'}`}><span className="text-[11px] font-semibold">{wd}</span><span className="num text-lg font-bold">{dd}</span><span className="text-[11px]">{mm}</span></span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.client}</span><span className="block text-sm text-soft">{p.state === 'missed' ? 'Did not arrive' : p.due_on === o.today ? 'Due today' : p.due_on < o.today ? 'A little late, we are waiting' : 'Expected'}</span></span>
                <span className="num font-semibold">{money(p.cents, p.currency)}</span>
                <Icon name="chevron" className="size-4 text-faint" />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
