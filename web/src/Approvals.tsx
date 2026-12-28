import { useState } from 'react';
import { api, day, useData } from './api.ts';
import type { Draft } from './types.ts';
import { Avatar, Button, Evidence, Icon, type IconName, Loading, Note, PageTitle, readerName } from './ui.tsx';

type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function Approvals({ version, act, busy }: { version: number; act: Act; busy: boolean }) {
  const { data, error } = useData<Draft[]>('/approvals', version);
  if (!data) return <Loading error={error} />;
  return (
    <section>
      <PageTitle title="Approvals" sub={data.length ? 'Nothing here is sent until you approve it.' : undefined} />
      {!data.length && (
        <div className="sheet px-6 py-14 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-ok-tint text-ok"><Icon name="check" className="size-6" /></span>
          <h2 className="mt-4 text-xl">You are up to date</h2>
          <p className="mt-1 text-soft">New drafts will appear here when the agent needs you.</p>
        </div>
      )}
      <div className="space-y-5">{data.map((d) => <Card key={d.id} d={d} act={act} busy={busy} />)}</div>
    </section>
  );
}

const KIND: Record<Draft['kind'], { icon: IconName; label: string }> = {
  reminder: { icon: 'bell', label: 'Reminder' },
  followup: { icon: 'clock', label: 'Follow-up' },
  reply: { icon: 'reply', label: 'Reply' },
};

function Card({ d, act, busy }: { d: Draft; act: Act; busy: boolean }) {
  const [edit, setEdit] = useState<{ subject: string; body: string } | null>(null);
  const text = edit ?? d;
  const title = d.kind === 'reply' ? `Reply to ${d.client}` : d.kind === 'followup' ? `Missed-promise follow-up to ${d.client}` : `${d.stage![0].toUpperCase()}${d.stage!.slice(1)} ${d.stage === 'final' ? 'notice' : 'reminder'} to ${d.client}`;
  const send = () => act(async () => {
    const { outcome } = await api(`/actions/${d.id}/approve`, { subject: text.subject, body: text.body });
    if (outcome === 'cancelled') throw new Error('Not sent. The invoice has nothing left to collect.');
    if (outcome === 'failed') throw new Error('The email could not be sent. The reason is shown on the draft.');
    if (outcome === 'needs_check') throw new Error('Gmail did not confirm this email. Check your Sent folder.');
  }, `Email sent to ${d.contact}`);
  const kind = KIND[d.kind];

  return (
    <article className="sheet overflow-hidden">
      <header className="flex items-start gap-3 border-b border-line px-5 py-4 sm:px-6">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-carbon-tint text-carbon"><Icon name={kind.icon} /></span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-snug">{title}</h2>
          <p className="mt-0.5 text-sm text-soft"><a className="num font-medium text-carbon hover:underline" href={`#/invoices/${d.invoice_id}`}>{d.number}</a> · {d.reason}</p>
        </div>
      </header>
      <div className={`grid gap-5 p-5 sm:p-6 ${d.message ? 'lg:grid-cols-2 lg:gap-6' : ''}`}>
        {d.message && (
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">{d.contact} wrote{d.message_on && ` · ${day(d.message_on)}`}</p>
            <div className="rounded-2xl rounded-tl-md border border-line bg-desk/50 px-4 py-3"><Evidence body={d.message} analysis={d.analysis} /></div>
            <p className="mt-1.5 flex items-center gap-1 text-xs text-faint"><Icon name="spark" className="size-3" />{readerName(d.read_by)}</p>
          </div>
        )}
        <div className="min-w-0">
          {d.warning && <div className="mb-4"><Note tone="pink"><p className="text-sm"><span className="font-semibold">Check this one yourself.</span> {d.warning}.</p></Note></div>}
          {d.error && <div className="mb-4"><Note tone="pink"><p className="text-sm">{d.error}</p></Note></div>}
          <p className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">{edit ? 'Edit the email' : 'The agent wants to send'}</p>
          {edit ? (
            <div className="space-y-3">
              <label className="block text-sm font-medium text-soft">Subject<input className="field mt-1" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></label>
              <label className="block text-sm font-medium text-soft">Message<textarea className="field mt-1" rows={11} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line">
              <div className="flex items-center gap-3 border-b border-line bg-desk/50 px-4 py-2.5">
                <Avatar name={d.client} />
                <div className="min-w-0 text-sm"><p className="truncate"><span className="text-faint">To </span><span className="font-medium">{d.contact}</span></p><p className="truncate font-semibold">{d.subject}</p></div>
              </div>
              <p className="px-4 py-3.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{d.body}</p>
            </div>
          )}
          {d.state === 'needs_check' ? (
            <div className="mt-5 grid grid-cols-2 gap-2 sm:flex">
              <Button kind="main" disabled={busy} onClick={() => act(() => api(`/actions/${d.id}/resolve`, { wasSent: true }), 'Marked as sent')}>It was sent</Button>
              <Button disabled={busy} onClick={() => act(() => api(`/actions/${d.id}/resolve`, { wasSent: false }), 'You can send it again now')}>It was not sent</Button>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <Button kind="main" className="col-span-2" disabled={busy || !text.subject.trim() || !text.body.trim()} onClick={send}><Icon name="check" className="size-4" />{d.state === 'failed' ? 'Try again' : 'Approve and send'}</Button>
              {edit ? <Button onClick={() => setEdit(null)}>Undo changes</Button> : <Button onClick={() => setEdit({ subject: d.subject, body: d.body })}>Edit</Button>}
              <Button kind="danger" disabled={busy} onClick={() => act(() => api(`/actions/${d.id}/reject`, {}), 'Email rejected')}>Reject</Button>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
