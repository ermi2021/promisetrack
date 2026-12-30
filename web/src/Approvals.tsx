import { useState } from 'react';
import { api, day, useData } from './api.ts';
import type { Choice, Draft } from './types.ts';
import { ADVICE, Avatar, Button, Evidence, Icon, Loading, Note, money, PageTitle, Proof, Schedule } from './ui.tsx';

type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>;

export function Approvals({ version, act, busy }: { version: number; act: Act; busy: boolean }) {
  const { data, error } = useData<Draft[]>('/approvals', version);
  const [open, setOpen] = useState<number | null>(null);
  if (!data) return <Loading error={error} />;
  const now = data.find((d) => d.id === open) ?? data[0];
  if (!now) return (
    <section>
      <PageTitle title="Approvals" />
      <div className="sheet px-6 py-20 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-ok-tint text-ok"><Icon name="check" className="size-7" /></span>
        <h2 className="mt-4 text-xl">You’re all caught up</h2>
        <p className="mt-1 text-soft">When an email needs your OK, it will appear here.</p>
      </div>
    </section>
  );
  const show = (id: number) => { setOpen(id); if (innerWidth < 1024) setTimeout(() => document.getElementById('email')?.scrollIntoView({ behavior: 'smooth' })); };
  return (
    <section>
      <PageTitle title="Approvals" sub={`${data.length === 1 ? 'One email is' : `${data.length} emails are`} ready. Nothing is sent until you say yes.`} />
      <div className={data.length > 1 ? 'grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6' : 'max-w-3xl'}>
        {data.length > 1 && (
          <ul className="space-y-1.5 lg:sticky lg:top-9" aria-label="Emails to approve">
            {data.map((d) => (
              <li key={d.id}><button type="button" aria-pressed={d.id === now.id} onClick={() => show(d.id)} className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition-colors ${d.id === now.id ? 'bg-surface shadow-card' : 'hover:bg-surface/70'}`}>
                <Avatar name={d.client} />
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{d.client}</span><span className="block truncate text-sm text-soft">{subject(d)}</span></span>
                {d.id === now.id && <span className="size-2 rounded-full bg-carbon" />}
              </button></li>
            ))}
          </ul>
        )}
        <Card key={now.id} d={now} act={act} busy={busy} />
      </div>
    </section>
  );
}

const subject = (d: Draft) => (d.kind === 'plan' ? 'Payment plan' : d.stage === 'checkin' ? 'Check-in' : d.kind === 'reply' ? (d.findings.length ? 'Questions a charge' : 'Reply') : d.kind === 'followup' ? 'Missed a promised payment' : d.stage === 'final' ? 'Final notice' : `${d.stage![0].toUpperCase()}${d.stage!.slice(1)} reminder`);

// One email at a time, so there is one decision to make.
function Card({ d, act, busy }: { d: Draft; act: Act; busy: boolean }) {
  const [edit, setEdit] = useState<{ subject: string; body: string } | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const text = edit ?? d;
  const title = d.kind === 'plan' ? `Payment plan for ${d.client}` : d.stage === 'checkin' ? `Check-in with ${d.client}` : d.kind === 'reply' ? `Reply to ${d.client}` : d.kind === 'followup' ? `${d.client} missed a promised payment` : `${d.stage![0].toUpperCase()}${d.stage!.slice(1)} ${d.stage === 'final' ? 'notice' : 'reminder'} to ${d.client}`;
  const send = () => act(async () => {
    const { outcome } = await api(`/actions/${d.id}/approve`, { subject: text.subject, body: text.body });
    if (outcome === 'cancelled') throw new Error('Not sent. The invoice has nothing left to collect.');
    if (outcome === 'changed') { setEdit(null); throw new Error('Not sent. The balance or dates changed, so we wrote it again. Please check it.'); }
    if (outcome === 'failed') throw new Error('The email could not be sent. The reason is shown on the draft.');
    if (outcome === 'needs_check') throw new Error('Gmail did not confirm this email. Check your Sent folder.');
  }, `Email sent to ${d.contact}`);
  return (
    <article id="email" className="sheet scroll-mt-28">
      <header className="px-5 pt-6 sm:px-8 sm:pt-8">
        <h2 className="text-xl leading-snug sm:text-2xl">{title}</h2>
        <p className="mt-1 text-soft">{d.reason}. <a className="num font-medium whitespace-nowrap text-carbon hover:underline" href={`#/invoices/${d.invoice_id}`}>Open {d.number}</a></p>
      </header>
      <div className="space-y-7 px-5 py-6 sm:px-8">
        {d.message && (
          <div className="min-w-0">
            <p className="mb-2 font-semibold">{d.contact} wrote{d.message_on && <span className="font-normal text-soft"> on {day(d.message_on)}</span>}</p>
            <div className="rounded-2xl rounded-tl-md border border-line px-5 py-4 text-base"><Evidence body={d.message} analysis={d.analysis} /></div>
            {d.findings.map((f) => (
              <section key={f.item_id} className="mt-4 rounded-2xl bg-pink/60 p-5 text-pink-ink">
                <h3 className="mb-2 flex justify-between gap-3 font-semibold"><span>{f.line}</span><span className="num">{money(f.cents!, f.currency)}</span></h3>
                <Proof f={f} />
                <p className="mt-3 text-sm font-medium">What do you want to do?</p>
                <div className="mt-1.5 grid gap-1 rounded-xl bg-surface p-1 sm:grid-cols-3" role="radiogroup" aria-label={`Decision about ${f.line}`}>
                  {(Object.keys(ADVICE) as Choice[]).map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={f.choice === c} disabled={busy}
                      onClick={() => { if (c !== f.choice) { setEdit(null); void act(() => api(`/actions/${d.id}/choose`, { itemId: f.item_id, choice: c }), 'The email was rewritten to match'); } }}
                      className={`min-h-9 rounded-lg px-2 text-sm font-semibold transition-colors ${f.choice === c ? 'bg-carbon text-white' : 'text-soft hover:text-text'}`}>{ADVICE[c]}</button>
                  ))}
                </div>
                <p className="mt-2 text-xs">The email changes to match. Nothing is final until you send it.</p>
              </section>
            ))}
          </div>
        )}
        <div className="min-w-0">
          {d.warning && <div className="mb-4"><Note tone="pink"><p className="text-sm"><span className="font-semibold">Please check this one.</span> {d.warning}.</p></Note></div>}
          {d.plan && <div className="mb-4"><p className="mb-2 font-semibold">{d.plan.state === 'agreed' ? 'Agreed plan' : `Payment plan we offer (try ${d.plan.round} of 3)`}</p><Schedule list={d.plan.instalments} currency={d.currency} /></div>}
          {d.error && <div className="mb-4"><Note tone="pink"><p className="text-sm">{d.error}</p></Note></div>}
          <p className="mb-2 font-semibold">{edit ? 'Edit the email' : d.message ? 'Your answer' : 'The email'}</p>
          {edit ? (
            <div className="space-y-3">
              {d.plan && <p className="text-sm text-soft">Change the wording as you like, but keep the dates and amounts of the plan above.</p>}
              <label className="block text-sm font-medium text-soft">Subject<input className="field mt-1" value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></label>
              <label className="block text-sm font-medium text-soft">Message<textarea className="field mt-1" rows={11} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-line">
              <div className="flex items-center gap-3 border-b border-line px-5 py-3">
                <Avatar name={d.client} />
                <div className="min-w-0 text-sm"><p className="truncate"><span className="text-faint">To </span><span className="font-medium">{d.contact}</span></p><p className="truncate font-semibold">{d.subject}</p></div>
              </div>
              <p className="px-5 py-4 text-base leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{d.body}</p>
            </div>
          )}
          {rejecting !== null && (
            <form className="mt-3 rounded-2xl bg-desk p-4" onSubmit={(e) => { e.preventDefault(); void act(() => api(`/actions/${d.id}/reject`, rejecting.trim() ? { note: rejecting.trim() } : {}), 'Not sent'); }}>
              <label className="block text-sm font-medium" htmlFor={`why-${d.id}`}>What should we do differently next time? <span className="font-normal text-soft">Optional</span></label>
              <input id={`why-${d.id}`} className="field mt-1.5" maxLength={200} placeholder={`For example: use a softer tone with ${d.client}`} value={rejecting} onChange={(e) => setRejecting(e.target.value)} />
              <Button type="submit" size="sm" className="mt-2.5" disabled={busy}>Don’t send this email</Button>
            </form>
          )}
        </div>
      </div>
      {/* Always in reach, however long the email is. */}
      <footer className="sticky bottom-[calc(4.1rem+env(safe-area-inset-bottom))] rounded-b-[1.25rem] border-t border-line bg-surface/95 px-5 py-4 backdrop-blur sm:px-8 lg:bottom-0">
      {d.state === 'needs_check' ? (
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button kind="main" disabled={busy} onClick={() => act(() => api(`/actions/${d.id}/resolve`, { wasSent: true }), 'Marked as sent')}>It was sent</Button>
          <Button disabled={busy} onClick={() => act(() => api(`/actions/${d.id}/resolve`, { wasSent: false }), 'You can send it again now')}>It was not sent</Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <Button kind="main" className="col-span-2" disabled={busy || !text.subject.trim() || !text.body.trim()} onClick={send}><Icon name="check" className="size-4" />{d.state === 'failed' ? 'Try again' : 'Approve and send'}</Button>
          {edit ? <Button onClick={() => setEdit(null)}>Undo changes</Button> : <Button onClick={() => setEdit({ subject: d.subject, body: d.body })}>Edit</Button>}
          <Button kind="danger" disabled={busy} aria-expanded={rejecting !== null} onClick={() => setRejecting(rejecting === null ? '' : null)}>Don’t send</Button>
        </div>
      )}
      </footer>
    </article>
  );
}
