import { type ReactNode, useState } from 'react';
import { api, day } from './api.ts';
import { type Theme, useTheme } from './theme.ts';
import type { Overview } from './types.ts';
import { Button, buttonLook, Icon, type IconName, Note, PageTitle, Pill } from './ui.tsx';

const MODES = [
  ['manual', 'Manual', 'You approve every email before it is sent.'],
  ['autopilot', 'Autopilot', 'The agent sends friendly and firm reminders and missed-promise follow-ups. Final notices and replies still need you.'],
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

export function Settings({ o, act, busy, route }: { o: Overview; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean; route: string }) {
  const [form, setForm] = useState({ mode: o.mode, graceDays: o.graceDays, agency: o.agency });
  const daysLeft = o.google.connectedAt ? Math.ceil(7 - (Date.now() - Date.parse(o.google.connectedAt)) / 864e5) : null;

  async function importFile(file: File | undefined) {
    if (!file) return;
    const csv = await file.text();
    let result: any;
    if (await act(async () => { result = await api('/import', { csv }); })) {
      void act(async () => {}, `${result.added} invoices added${result.skipped ? `, ${result.skipped} already there` : ''}`);
    }
  }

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
          <Button kind="main" type="submit" className="w-full sm:w-auto" disabled={busy || !form.agency.trim()}>Save settings</Button>
        </form>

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
          <p className="text-soft">{o.gemini ? 'Gemini reads client replies and drafts answers.' : o.kind === 'demo' ? 'The demo is using a simple backup reader that understands common phrases only.' : 'Every client reply will come to you to read.'}</p>
        </Section>

        <Section icon="upload" title="Import invoices">
          <p className="text-soft">Use a CSV file with one row per invoice line and these columns:</p>
          <p className="num mt-2 rounded-xl bg-desk px-3 py-2 font-mono text-[13px] break-words">invoice, client, contact, email, currency, issued, due, item, amount</p>
          <label className="mt-4 flex cursor-pointer flex-col items-center gap-1 rounded-2xl border-2 border-dashed border-line px-4 py-6 text-center transition-colors focus-within:border-carbon hover:border-carbon hover:bg-carbon-tint/30">
            <Icon name="upload" className="size-6 text-carbon" />
            <span className="font-semibold text-carbon">Choose CSV file</span>
            <span className="text-sm text-soft">Dates look like 2027-01-31. Today is {day(o.today)}.</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </Section>
      </div>
    </div>
  );
}
