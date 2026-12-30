import { type ReactNode, useState } from 'react';
import { api, useData } from './api.ts';
import { type Theme, useTheme } from './theme.ts';
import type { Limits, Overview, Preference } from './types.ts';
import { Button, buttonLook, Icon, type IconName, Note, PageTitle, Pill } from './ui.tsx';

const MODES = [
  ['manual', 'Manual', 'You say yes to every email before it goes out. Best while you get to know PromiseTrack.'],
  ['autopilot', 'Autopilot', 'Routine emails go out by themselves, and clear payments are recorded. You still decide on disputes, final notices and anything unusual.'],
] as const;

const Section = ({ icon, title, status, children }: { icon: IconName; title: string; status?: ReactNode; children: ReactNode }) => (
  <section className="sheet p-5 sm:p-6">
    <div className="flex items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-desk text-soft"><Icon name={icon} /></span>
      <h2 className="min-w-0 flex-1 text-lg">{title}</h2>
      {status}
    </div>
    <div className="mt-3">{children}</div>
  </section>
);

const THEMES: [Theme, string, IconName][] = [['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];

function Appearance() {
  const { theme, choose } = useTheme();
  return (
    <Section icon="sun" title="Appearance">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-desk p-1" role="radiogroup" aria-label="Theme">
        {THEMES.map(([value, name, icon]) => (
          <button key={value} type="button" role="radio" aria-checked={theme === value} onClick={() => choose(value)}
            className={`flex h-10 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors ${theme === value ? 'bg-surface text-text shadow-sm' : 'text-soft hover:text-text'}`}>
            <Icon name={icon} className="size-4" />{name}
          </button>
        ))}
      </div>
      <p className="mt-2 text-sm text-soft">System follows your phone or computer. Saved on this device.</p>
    </Section>
  );
}

function Learned({ version, act, busy }: { version: number; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }) {
  const { data } = useData<Preference[]>('/preferences', version);
  const [text, setText] = useState('');
  return (
    <Section icon="spark" title="Your writing style">
      <p className="text-soft">When you change an email, we may suggest a rule for next time. It only affects wording, and only after you say yes.</p>
      {!!data?.length && <ul className="mt-4 space-y-2">{data.map((p) => <PreferenceRow key={p.id} p={p} act={act} busy={busy} />)}</ul>}
      <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/preferences', { clientId: null, body: text }), 'Saved')) setText(''); }}>
        <label className="sr-only" htmlFor="pref">Add a preference for every client</label>
        <input id="pref" className="field" maxLength={200} placeholder="For example: keep emails short" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="h-auto! min-h-10 shrink-0" disabled={busy || text.trim().length < 5}>Add</Button>
      </form>
    </Section>
  );
}
export const PreferenceRow = ({ p, act, busy }: { p: Preference; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }) => (
  <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3.5 py-2.5 ${p.state === 'suggested' ? 'bg-canary text-canary-ink' : 'bg-desk'}`}>
    <span className="min-w-0 flex-1 basis-48 text-sm"><span className="font-medium">{p.body}</span>{p.state === 'suggested' && <span className="block text-xs">Based on a change you made. Use it from now on?</span>}</span>
    <span className="flex gap-1">
    {p.state === 'suggested' && <Button size="sm" disabled={busy} onClick={() => act(() => api(`/preferences/${p.id}`, { state: 'active' }), 'Saved. We will write like this from now on')}>Yes</Button>}
    <Button size="sm" kind="quiet" disabled={busy} onClick={() => act(() => api(`/preferences/${p.id}`, { state: 'removed' }), 'Removed')}>{p.state === 'suggested' ? 'No thanks' : 'Remove'}</Button>
    </span>
  </li>
);

export function Settings({ o, act, busy, route, version }: { version: number; o: Overview; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean; route: string }) {
  const [form, setForm] = useState({ mode: o.mode, graceDays: o.graceDays, agency: o.agency, limits: o.limits });
  const number = (label: string, value: number, min: number, max: number, set: (n: number) => void) => (
    <input type="number" aria-label={label} min={min} max={max} required className="field num mx-1 inline-block w-18! px-2! py-1! text-center font-semibold" value={value} onChange={(e) => set(Number(e.target.value))} />
  );
  const limit = (key: keyof Limits, label: string, min: number, max: number) => number(label, form.limits[key], min, max, (n) => setForm({ ...form, limits: { ...form.limits, [key]: n } }));
  const daysLeft = o.google.connectedAt ? Math.ceil(7 - (Date.now() - Date.parse(o.google.connectedAt)) / 864e5) : null;

  const mail = (
      <Section key="mail" icon="mail" title="Your Gmail and calendar" status={o.kind !== 'demo' && (o.google.email ? <Pill tone="paid">Connected</Pill> : <Pill tone="due">Not connected</Pill>)}>
        {route.includes('google=failed') && <div className="mb-3"><Note tone="pink">Google did not connect. Try again, and allow every permission on the Google screen.</Note></div>}
        {o.kind === 'demo' ? <p className="text-soft">The demo never sends real email, so there is nothing to connect.</p>
          : o.google.email ? (
            <>
              <p>Connected as <span className="font-semibold [overflow-wrap:anywhere]">{o.google.email}</span>.</p>
              {daysLeft !== null && <p className="mt-1 text-sm text-soft">{daysLeft > 0 ? `While your Google app is in testing mode, reconnect within ${daysLeft} day${daysLeft === 1 ? '' : 's'}.` : 'The connection has probably expired. Reconnect to keep sending.'}</p>}
              <div className="mt-4 flex gap-2"><a href="/api/google/connect" className={buttonLook('plain')}>Reconnect</a><Button kind="danger" disabled={busy} onClick={() => act(() => api('/google/disconnect', {}), 'Google disconnected')}>Disconnect</Button></div>
            </>
          ) : o.google.ready ? (
            <><p className="text-soft">Emails come from your own address, replies are read for you, and promised dates go in your calendar.</p><a href="/api/google/connect" className={`${buttonLook()} mt-4 w-full sm:w-auto`}>Connect Google</a></>
          ) : <p className="text-soft">Google is not set up for this app yet. The person who installed it can add it.</p>}
      </Section>
  );
  const connectFirst = o.kind === 'live' && !o.google.email;

  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="Settings" />
      <div className="space-y-5">
        {connectFirst && mail}
        <form className="sheet space-y-6 p-5 sm:p-6" onSubmit={(e) => { e.preventDefault(); void act(() => api('/settings', form, 'PUT'), 'Settings saved'); }}>
          <fieldset>
            <legend className="text-lg font-semibold">How much should we do for you?</legend>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {MODES.map(([value, name, text]) => {
                const on = form.mode === value;
                return (
                  <label key={value} className={`relative flex cursor-pointer flex-col rounded-2xl border p-4 transition-colors ${on ? 'border-carbon bg-carbon-tint/50 ring-1 ring-carbon' : 'border-line hover:border-faint'}`}>
                    <input type="radio" name="mode" className="sr-only" checked={on} onChange={() => setForm({ ...form, mode: value })} />
                    <span className="flex items-center justify-between gap-2"><span className="font-semibold">{name}</span>
                      <span className={`grid size-5 place-items-center rounded-full border-2 ${on ? 'border-carbon bg-carbon text-white' : 'border-line'}`}>{on && <Icon name="check" className="size-3" />}</span></span>
                    <span className="mt-1 text-sm text-soft">{text}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <label className="block"><span className="font-semibold">Your agency name</span><span className="block text-sm text-soft">This is how emails are signed.</span>
            <input className="field mt-1.5" maxLength={80} value={form.agency} onChange={(e) => setForm({ ...form, agency: e.target.value })} /></label>
          <fieldset className="border-t border-line pt-5">
            <legend className="float-left mb-1 w-full font-semibold">Your rules</legend>
            <p className="clear-both text-sm text-soft">We never go past these, whatever a client writes.</p>
            <ul className="mt-3 space-y-3 leading-9">
              <li>If a client asks for more time, offer at most {limit('maxInstalments', 'Most payments in a plan', 1, 12)} payments over {limit('maxPlanDays', 'Longest plan in days', 7, 365)} days.</li>
              <li>The first payment must be at least {limit('minFirstPct', 'Smallest first payment in percent', 5, 100)} % of the total.</li>
              <li>If a promised payment is late, wait {number('Business days to wait', form.graceDays, 0, 10, (n) => setForm({ ...form, graceDays: n }))} working day{form.graceDays === 1 ? '' : 's'} before we follow up.</li>
            </ul>
          </fieldset>
          <Button kind="main" type="submit" className="w-full sm:w-auto" disabled={busy || !form.agency.trim()}>Save settings</Button>
        </form>

        {!connectFirst && mail}

        <Learned version={version} act={act} busy={busy} />

        <Appearance />

        <Section icon="spark" title="AI assistant" status={o.gemini ? <Pill tone="paid">On</Pill> : <Pill tone="due">Off</Pill>}>
          <p className="text-soft">{o.gemini ? 'Google Gemini reads replies and writes emails for you. It never changes an amount.' : o.kind === 'demo' ? 'This demo uses a simple reader that understands common phrases only.' : 'Every client reply will come to you to read.'}</p>
        </Section>
      </div>
    </div>
  );
}
