import { addDays, day, money, weekday } from './api.ts';
import type { Overview, Totals } from './types.ts';
import { ActivityList, Button, buttonLook, Icon, TONES } from './ui.tsx';

export function Dashboard({ o, run, busy }: { o: Overview; run: () => void; busy: boolean }) {
  if (!o.totals.length) return (
    <div className="sheet mx-auto max-w-xl px-6 py-14 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-carbon-tint text-carbon"><Icon name="invoices" className="size-6" /></span>
      <h1 className="mt-4 text-2xl sm:text-3xl">Add your invoices to begin</h1>
      <p className="mt-2 text-soft">Import a CSV file and PromiseTrack will check every invoice each day.</p>
      <a href="#/settings" className={`${buttonLook()} mt-6`}>Import invoices</a>
    </div>
  );
  return (
    <div className="space-y-5 sm:space-y-6">
      {o.totals.map((t) => <Owed key={t.currency} t={t} />)}
      <div className="grid gap-5 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* On a phone the two things you can act on come first. */}
        <aside className="grid gap-4 sm:grid-cols-2 lg:order-last lg:grid-cols-1 lg:content-start lg:gap-6">
          <section className={`rounded-2xl p-5 ${o.waiting ? 'bg-carbon text-white shadow-float shadow-carbon/30' : 'sheet'}`}>
            <div className="flex items-start gap-3">
              <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${o.waiting ? 'bg-white/15' : 'bg-desk text-soft'}`}><Icon name="inbox" /></span>
              <div className="min-w-0">
                <h2 className="text-lg leading-tight">{o.waiting ? `${o.waiting} email${o.waiting === 1 ? '' : 's'} need${o.waiting === 1 ? 's' : ''} you` : 'Nothing needs you'}</h2>
                <p className={`mt-1 text-sm ${o.waiting ? 'text-white/80' : 'text-soft'}`}>{o.waiting ? 'Written by the agent, not sent until you approve.' : 'New drafts will appear here for approval.'}</p>
              </div>
            </div>
            {o.waiting > 0 && <a href="#/approvals" className="mt-4 flex h-10 items-center justify-center gap-2 rounded-xl bg-white font-semibold text-carbon hover:bg-carbon-tint">Review emails<Icon name="arrow" className="size-4" /></a>}
          </section>
          <section className="sheet p-5">
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-desk text-soft"><Icon name="clock" /></span>
              <div className="min-w-0"><h2 className="text-lg leading-tight">Daily check</h2><p className="mt-1 text-sm text-soft">{lastRun(o)}</p></div>
            </div>
            <Button className="mt-4 w-full" onClick={run} disabled={busy}><Icon name="play" className="size-4" />Run daily check</Button>
          </section>
        </aside>
        <div className="min-w-0 space-y-5 sm:space-y-6">
          <Calendar o={o} />
          <section className="sheet p-5 sm:p-6">
            <h2 className="mb-3 text-lg">What the agent did</h2>
            <ActivityList items={o.activity.slice(0, 12)} showClient />
          </section>
        </div>
      </div>
    </div>
  );
}

function lastRun(o: Overview) {
  const r = o.lastRun;
  if (!r) return 'It has not run yet.';
  if (r.state === 'failed') return `The last run stopped: ${r.error}`;
  if (!r.finished_at) return 'Running now.';
  const when = new Date(r.finished_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `Last run ${when}. ${r.result.checked} invoices checked, ${r.result.sent} sent, ${r.result.waiting} drafted for you.`;
}

// The four parts never overlap, so together they equal what is owed.
function Owed({ t }: { t: Totals }) {
  const parts = [
    { name: 'Overdue', cents: t.overdue, fill: TONES.overdue.dot },
    { name: 'Promised', cents: t.promised, fill: TONES.promise.dot },
    { name: 'Disputed', cents: t.disputed, fill: TONES.dispute.dot },
    { name: 'Not due yet', cents: t.upcoming, fill: TONES.due.dot },
  ];
  return (
    <section className="sheet p-5 sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <h1><span className="block text-sm font-medium tracking-normal text-soft [font-stretch:100%]">Clients owe you</span><span className="num mt-1 block text-4xl leading-none sm:text-5xl">{money(t.owed, t.currency)}</span></h1>
        <p className="inline-flex items-center gap-1.5 rounded-full bg-ok-tint px-3 py-1 text-sm text-ok"><Icon name="check" className="size-4" /><span><span className="num font-semibold">{money(t.recovered, t.currency)}</span> paid after the agent got in touch</span></p>
      </div>
      <div className="mt-6 flex h-3 gap-1 overflow-hidden rounded-full" aria-hidden>
        {parts.filter((p) => p.cents > 0).map((p) => <div key={p.name} className={`${p.fill} rounded-full`} style={{ flexGrow: p.cents, flexBasis: 6 }} />)}
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
        {parts.map((p) => (
          <div key={p.name} className="rounded-xl bg-desk px-3.5 py-3">
            <dt className="flex items-center gap-2 text-sm text-soft"><span className={`size-2 rounded-full ${p.fill}`} />{p.name}</dt>
            <dd className="num mt-0.5 text-lg font-semibold sm:text-xl">{money(p.cents, t.currency)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Promise_ = Overview['promises'][number];
const slipLook = (p: Promise_) => (p.state === 'missed' ? 'bg-carbon text-white' : 'bg-canary text-canary-ink');

// Promises are what this product is about, so they get a calendar instead of a table.
// Wide screens see two working weeks; phones get the same promises as an agenda.
function Calendar({ o }: { o: Overview }) {
  const monday = addDays(o.today, -((weekday(o.today) + 6) % 7));
  const days = Array.from({ length: 14 }, (_, i) => addDays(monday, i)).filter((d) => weekday(d) !== 0 && weekday(d) !== 6);
  const slot = (due: string) => (weekday(due) === 6 ? addDays(due, -1) : weekday(due) === 0 ? addDays(due, -2) : due);
  const outside = o.promises.filter((p) => !days.includes(slot(p.due_on)));
  const slip = (p: Promise_) => (
    <a key={p.id} href={`#/invoices/${p.invoiceId}`} className={`block rounded-lg px-2.5 py-2 text-sm leading-snug transition-transform hover:-translate-y-px ${slipLook(p)}`}>
      <span className="num block font-semibold">{money(p.cents, p.currency)}</span><span className="line-clamp-2 block">{p.client}</span>{p.state === 'missed' && <span className="block text-xs font-semibold">Missed</span>}
      {slot(p.due_on) !== p.due_on && <span className="block text-xs">{day(p.due_on)}</span>}
    </a>
  );
  const sorted = [...o.promises].sort((a, b) => a.due_on.localeCompare(b.due_on));
  return (
    <section className="sheet p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1"><h2 className="text-lg">Promised payments</h2>
          <p className="text-sm text-soft">{o.promises.length ? 'Money clients said they will send, by day.' : 'When a client replies with a payment date, it appears here.'}</p></div>
      </div>

      {/* Phone: agenda */}
      {sorted.length > 0 && (
        <ul className="mt-4 space-y-2 md:hidden">
          {sorted.map((p) => {
            const [wd, dd, mm] = day(p.due_on).replace(',', '').split(' ');
            return (
              <li key={p.id}>
                <a href={`#/invoices/${p.invoiceId}`} className="flex items-center gap-3 rounded-xl border border-line p-2.5 active:bg-desk">
                  <span className={`grid w-12 shrink-0 place-items-center rounded-lg py-1.5 text-center leading-tight ${slipLook(p)}`}><span className="text-[11px] font-semibold uppercase">{wd}</span><span className="num text-lg font-bold">{dd}</span><span className="text-[11px]">{mm}</span></span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{p.client}</span><span className="block text-sm text-soft">{p.state === 'missed' ? 'Missed' : p.due_on === o.today ? 'Due today' : p.due_on < o.today ? 'Waiting for grace period' : 'Expected'}</span></span>
                  <span className="num font-semibold">{money(p.cents, p.currency)}</span>
                  <Icon name="chevron" className="size-4 text-faint" />
                </a>
              </li>
            );
          })}
        </ul>
      )}

      {/* Wider screens: two working weeks */}
      <ol className="mt-4 hidden grid-cols-5 gap-2 md:grid">
        {days.map((d) => (
          <li key={d} className={`min-h-24 space-y-1.5 rounded-xl border p-2 ${d === o.today ? 'border-carbon/40 bg-carbon-tint/50' : d < o.today ? 'border-transparent bg-desk/70' : 'border-line'}`}>
            <p className={`text-xs font-semibold ${d === o.today ? 'text-carbon' : 'text-faint'}`}>{d === o.today ? 'Today' : day(d)}</p>
            {o.promises.filter((p) => slot(p.due_on) === d).map(slip)}
          </li>
        ))}
      </ol>
      {outside.length > 0 && <div className="mt-4 hidden flex-wrap items-start gap-2 md:flex"><p className="w-full text-sm text-soft">Outside these two weeks</p>{outside.map((p) => <div key={p.id} className="w-40"><p className="mb-1 text-xs font-semibold text-faint">{day(p.due_on)}</p>{slip(p)}</div>)}</div>}
    </section>
  );
}
