import { api, money, useData } from './api.ts';
import { PreferenceRow } from './Settings.tsx';
import type { Client, Group } from './types.ts';
import { Avatar, Loading, PageTitle, Pill } from './ui.tsx';

const GROUPS: Record<Group, { name: string; tone: 'paid' | 'due' | 'overdue' | 'promise'; does: string }> = {
  on_time: { name: 'Usually on time', tone: 'paid', does: 'Short check-ins. The firm reminder waits until 12 days overdue.' },
  mixed: { name: 'Mixed', tone: 'promise', does: 'Standard schedule.' },
  late: { name: 'Often late', tone: 'overdue', does: 'Standard schedule. Check-ins ask for a payment date.' },
  new: { name: 'New', tone: 'due', does: 'Standard schedule until there is enough history.' },
};

export function Clients({ version, act, busy }: { version: number; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }) {
  const { data, error } = useData<Client[]>('/clients', version);
  if (!data) return <Loading error={error} />;
  return (
    <section>
      <PageTitle title="Clients" sub="How each client pays, and how the agent treats them" />
      {!data.length && <p className="sheet px-5 py-12 text-center text-soft">Clients appear here after you import invoices.</p>}
      <ul className="grid gap-4 md:grid-cols-2">
        {data.map((c) => (
          <li key={c.id} className="sheet flex min-w-0 flex-col p-5">
            <div className="flex items-start gap-3">
              <Avatar name={c.name} />
              <div className="min-w-0 flex-1"><h2 className="truncate text-lg leading-tight">{c.name}</h2><p className="num text-sm text-soft">{c.open ? `${money(c.owed, c.currency)} open on ${c.open} invoice${c.open === 1 ? '' : 's'}` : 'Nothing open'}</p></div>
              <Pill tone={GROUPS[c.effective].tone}>{GROUPS[c.effective].name}</Pill>
            </div>
            <p className="mt-3 text-sm">{c.why}.</p>
            <p className="mt-1 text-sm text-soft">{GROUPS[c.effective].does}{c.kept + c.broken > 0 && ` Kept ${c.kept} of ${c.kept + c.broken} promises.`}</p>
            {c.preferences.length > 0 && <ul className="mt-3 space-y-2">{c.preferences.map((p) => <PreferenceRow key={p.id} p={p} act={act} busy={busy} />)}</ul>}
            <label className="mt-auto flex items-center gap-3 pt-4 text-sm text-soft">Treat as
              <select className="field w-auto! flex-1 py-1.5!" disabled={busy} value={c.override ?? ''} onChange={(e) => act(() => api(`/clients/${c.id}/group`, { group: e.target.value || null }), 'Saved')}>
                <option value="">{GROUPS[c.group].name}, from history</option>
                {(Object.keys(GROUPS) as Group[]).map((g) => <option key={g} value={g}>{GROUPS[g].name}, set by you</option>)}
              </select>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
