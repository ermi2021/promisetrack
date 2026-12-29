import { type ReactNode, useState } from 'react';
import { api, useData } from './api.ts';
import { type Theme, useTheme } from './theme.ts';
import type { Limits, Overview, Preference } from './types.ts';
import { Button, buttonLook, Icon, type IconName, Note, PageTitle, Pill } from './ui.tsx';

const MODES = [
  ['manual', 'Manual', 'You approve every email before it is sent.'],
  ['autopilot', 'Autopilot', 'The agent sends check-ins, reminders, follow-ups and plan offers inside your limits, and records clear bank matches. Final notices, disputes and other replies still need you.'],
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
    <Section icon="spark" title="What the agent has learned">
      <p className="text-soft">When you edit or reject a draft, the agent may suggest a preference. It is used only after you confirm it, and only changes wording and tone.</p>
      {!!data?.length && <ul className="mt-4 space-y-2">{data.map((p) => <PreferenceRow key={p.id} p={p} act={act} busy={busy} />)}</ul>}
      <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={async (e) => { e.preventDefault(); if (await act(() => api('/preferences', { clientId: null, body: text }), 'Preference saved')) setText(''); }}>
        <label className="sr-only" htmlFor="pref">Add a preference for every client</label>
        <input id="pref" className="field" maxLength={200} placeholder="For every client, for example: keep emails short" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="h-auto! min-h-10 shrink-0" disabled={busy || text.trim().length < 5}>Add</Button>
      </form>
    </Section>
  );
}
export const PreferenceRow = ({ p, act, busy }: { p: Preference; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }) => (
  <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3.5 py-2.5 ${p.state === 'suggested' ? 'bg-canary text-canary-ink' : 'bg-desk'}`}>
    <span className="min-w-0 flex-1 basis-48 text-sm"><span className="font-medium">{p.body}</span>{p.state === 'suggested' && <span className="block text-xs">Suggested after your last edit</span>}</span>
    {p.state === 'suggested' && <Button size="sm" disabled={busy} onClick={() => act(() => api(`/preferences/${p.id}`, { state: 'active' }), 'The agent will follow this from now on')}>Use this</Button>}
    <Button size="sm" kind="quiet" disabled={busy} onClick={() => act(() => api(`/preferences/${p.id}`, { state: 'removed' }), 'Preference removed')}>{p.state === 'suggested' ? 'No thanks' : 'Remove'}</Button>
  </li>
);

export function Settings({ o, act, busy, route, version }: { version: number; o: Overview; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean; route: string }) {
  const [form, setForm] = useState({ mode: o.mode, graceDays: o.graceDays, agency: o.agency, limits: o.limits });
  const limit = (key: keyof Limits, label: string, unit: string, min: number, max: number) => (
    <label className="block"><span className="text-sm font-medium">{label}</span>
      <span className="mt-1 flex items-center gap-2"><input type="number" min={min} max={max} required className="field num w-20!" value={form.limits[key]} onChange={(e) => setForm({ ...form, limits: { ...form.limits, [key]: Number(e.target.value) } })} /><span className="text-sm text-soft">{unit}</span></span></label>
  );
  const daysLeft = o.google.connectedAt ? Math.ceil(7 - (Date.now() - Date.parse(o.google.connectedAt)) / 864e5) : null;

  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="Settings" />
      <div className="space-y-5">
        <form className="sheet space-y-6 p-5 sm:p-6" onSubmit={(e) => { e.preventDefault(); void act(() => api('/settings', form, 'PUT'), 'Settings saved'); }}>
          <fieldset>
            <legend className="text-lg font-semibold">How much can the agent do alone?</legend>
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
          <div className="grid gap-5 sm:grid-cols-[10rem_1fr]">
            <label className="block"><span className="font-semibold">Grace period</span>
              <span className="mt-1 flex items-center gap-2"><input type="number" min={0} max={10} className="field num w-20!" value={form.graceDays} onChange={(e) => setForm({ ...form, graceDays: Number(e.target.value) })} /><span className="text-sm text-soft">days</span></span></label>
            <label className="block"><span className="font-semibold">Agency name</span>
              <input className="field mt-1" maxLength={80} value={form.agency} onChange={(e) => setForm({ ...form, agency: e.target.value })} /></label>
          </div>
          <p className="-mt-3 text-sm text-soft">The grace period is how many business days to wait after a promised date before following up. The agency name signs your emails.</p>
          <fieldset className="border-t border-line pt-5">
            <legend className="float-left mb-1 w-full font-semibold">Payment plan limits</legend>
            <p className="clear-both text-sm text-soft">The agent never offers more than this, whatever a client writes.</p>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
              {limit('maxInstalments', 'At most', 'payments', 1, 12)}{limit('maxPlanDays', 'Finished within', 'days', 7, 365)}{limit('minFirstPct', 'First payment', '% or more', 5, 100)}
            </div>
          </fieldset>
          <Button kind="main" type="submit" className="w-full sm:w-auto" disabled={busy || !form.agency.trim()}>Save settings</Button>
        </form>

        <Learned version={version} act={act} busy={busy} />

        <Appearance />

        <Section icon="mail" title="Gmail and Google Calendar" status={o.kind !== 'demo' && (o.google.email ? <Pill tone="paid">Connected</Pill> : <Pill tone="due">Not connected</Pill>)}>
          {route.includes('google=failed') && <div className="mb-3"><Note tone="pink">Google did not connect. Try again, and allow every permission on the Google screen.</Note></div>}
          {o.kind === 'demo' ? <p className="text-soft">The demo never sends real email, so there is nothing to connect.</p>
            : o.google.email ? (
              <>
                <p>Connected as <span className="font-semibold [overflow-wrap:anywhere]">{o.google.email}</span>.</p>
                {daysLeft !== null && <p className="mt-1 text-sm text-soft">{daysLeft > 0 ? `While your Google app is in testing mode, reconnect within ${daysLeft} day${daysLeft === 1 ? '' : 's'}.` : 'The connection has probably expired. Reconnect to keep sending.'}</p>}
                <div className="mt-4 flex gap-2"><a href="/api/google/connect" className={buttonLook('plain')}>Reconnect</a><Button kind="danger" disabled={busy} onClick={() => act(() => api('/google/disconnect', {}), 'Google disconnected')}>Disconnect</Button></div>
              </>
            ) : o.google.ready ? (
              <><p className="text-soft">Lets the agent send reminders, read replies and add promised dates to your calendar.</p><a href="/api/google/connect" className={`${buttonLook()} mt-4 w-full sm:w-auto`}>Connect Google</a></>
            ) : <p className="text-soft">Add the Google keys to the server first. The README explains how.</p>}
        </Section>

        <Section icon="spark" title="Gemini" status={o.gemini ? <Pill tone="paid">Connected</Pill> : <Pill tone="due">No key</Pill>}>
          <p className="text-soft">{o.gemini ? 'Gemini reads client replies, weighs evidence and writes the emails.' : o.kind === 'demo' ? 'The demo is using a simple backup reader that understands common phrases only.' : 'Every client reply will come to you to read.'}</p>
        </Section>
      </div>
    </div>
  );
}
