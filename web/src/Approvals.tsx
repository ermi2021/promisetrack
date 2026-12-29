import { useState } from 'react';
import { api, day, useData } from './api.ts';
import type { Choice, Draft } from './types.ts';
import { ADVICE, Avatar, Button, Evidence, Icon, type IconName, Loading, Note, money, PageTitle, Proof, readerName, Schedule } from './ui.tsx';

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
  plan: { icon: 'calendar', label: 'Payment plan' },
};

function Card({ d, act, busy }: { d: Draft; act: Act; busy: boolean }) {
  const [edit, setEdit] = useState<{ subject: string; body: string } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const text = edit ?? d;
  const title = d.kind === 'plan' ? `Payment plan for ${d.client}` : d.stage === 'checkin' ? `Check-in with ${d.client}` : d.kind === 'reply' ? `Reply to ${d.client}` : d.kind === 'followup' ? `Missed-promise follow-up to ${d.client}` : `${d.stage![0].toUpperCase()}${d.stage!.slice(1)} ${d.stage === 'final' ? 'notice' : 'reminder'} to ${d.client}`;
  const send = () => act(async () => {
    const { outcome } = await api(`/actions/${d.id}/approve`, { subject: text.subject, body: text.body });
    if (outcome === 'cancelled') throw new Error('Not sent. The invoice has nothing left to collect.');
    if (outcome === 'changed') { setEdit(null); throw new Error('Not sent. The balance or dates changed, so the agent wrote it again. Please check it.'); }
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
            {d.findings.map((f) => (
              <section key={f.item_id} className="mt-4 rounded-2xl bg-pink/60 p-4 text-pink-ink">
                <h3 className="mb-2 flex justify-between gap-3 font-semibold"><span>{f.line}</span><span className="num">{money(f.cents!, f.currency)}</span></h3>
                <Proof f={f} />
                <p className="mt-3 text-sm font-medium">Your decision</p>
                <div className="mt-1.5 grid gap-1 rounded-xl bg-surface p-1 sm:grid-cols-3" role="radiogroup" aria-label={`Decision about ${f.line}`}>
                  {(Object.keys(ADVICE) as Choice[]).map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={f.choice === c} disabled={busy}
                      onClick={() => { if (c !== f.choice) { setEdit(null); void act(() => api(`/actions/${d.id}/choose`, { itemId: f.item_id, choice: c }), 'The agent rewrote the email'); } }}
                      className={`min-h-9 rounded-lg px-2 text-sm font-semibold transition-colors ${f.choice === c ? 'bg-carbon text-white' : 'text-soft hover:text-text'}`}>{ADVICE[c]}</button>
                  ))}
                </div>
                <p className="mt-2 text-xs">Applied when you approve the email.</p>
              </section>
            ))}
          </div>
        )}
        <div className="min-w-0">
          {d.warning && <div className="mb-4"><Note tone="pink"><p className="text-sm"><span className="font-semibold">Check this one yourself.</span> {d.warning}.</p></Note></div>}
          {d.plan && <div className="mb-4"><p className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">{d.plan.state === 'agreed' ? 'Agreed plan' : `Offer ${d.plan.round} of 3`}</p><Schedule list={d.plan.instalments} currency={d.currency} /></div>}
          {d.error && <div className="mb-4"><Note tone="pink"><p className="text-sm">{d.error}</p></Note></div>}
          <p className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">{edit ? 'Edit the email' : 'The agent wants to send'}{!edit && d.drafted_by === 'gemini' && ' · written by Gemini'}</p>
          {edit ? (
            <div className="space-y-3">
              {d.plan && <p className="text-sm text-soft">You can change the wording. The agent tracks the plan shown above, so keep its dates and amounts.</p>}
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
              <Button kind="danger" disabled={busy} aria-expanded={rejecting !== null} onClick={() => setRejecting(rejecting === null ? '' : null)}>Reject</Button>
            </div>
          )}
          {rejecting !== null && (
            <form className="mt-3 rounded-2xl bg-desk p-4" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/actions/${d.id}/reject`, rejecting.trim() ? { note: rejecting.trim() } : {}), 'Email rejected'); }}>
              <label className="block text-sm font-medium" htmlFor={`why-${d.id}`}>What should the agent do differently? <span className="font-normal text-soft">Optional</span></label>
              <input id={`why-${d.id}`} className="field mt-1.5" maxLength={200} placeholder={`For example: use a softer tone with ${d.client}`} value={rejecting} onChange={(e) => setRejecting(e.target.value)} />
              <Button type="submit" size="sm" className="mt-2.5" disabled={busy}>Reject this email</Button>
            </form>
          )}
        </div>
      </div>
    </article>
  );
}
