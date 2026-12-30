import { useState } from 'react';
import { api, day, money, useData } from './api.ts';
import type { BankPayment, Invoice, Overview } from './types.ts';
import { Button, FileDrop, Icon, Loading, PageTitle, Pill, Template } from './ui.tsx';

interface Props { version: number; o: Overview; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; busy: boolean }
const TONE = { recorded: 'paid', suggested: 'promise', unmatched: 'dispute', ignored: 'due' } as const;
const LABEL = { recorded: 'Recorded', suggested: 'Is this right?', unmatched: 'Which invoice?', ignored: 'Not an invoice' };

export function Payments({ version, o, act, busy }: Props) {
  const { data, error } = useData<BankPayment[]>('/payments', version);
  const { data: invoices } = useData<Invoice[]>('/invoices', version);
  const [result, setResult] = useState('');
  const [adding, setAdding] = useState(false);
  if (!data || !invoices) return <Loading error={error} />;

  const load = (path: string, body: () => Promise<unknown>) => act(async () => {
    const r = await api(path, await body());
    const parts = [r.recorded && `${r.recorded} recorded`, r.suggested && `${r.suggested} to confirm`, r.unmatched && `${r.unmatched} we could not place`, r.duplicates && `${r.duplicates} already added`].filter(Boolean);
    setAdding(false);
    setResult(parts.length ? `${parts.join(', ')}.` : 'Nothing new in this file.');
  });
  const waiting = data.filter((p) => ['suggested', 'unmatched'].includes(p.state)), done = data.filter((p) => !waiting.includes(p));

  return (
    <section>
      <PageTitle title="Payments" sub={waiting.length ? `${waiting.length} payment${waiting.length === 1 ? '' : 's'} need${waiting.length === 1 ? 's' : ''} a quick look` : 'Add your bank statement, and we find the invoice for each payment'}>
        {o.kind === 'demo' && <Button disabled={busy} onClick={() => load('/demo/bank', async () => ({}))}><Icon name="bank" className="size-4" />Use a sample statement</Button>}
        {data.length > 0 && <Button aria-expanded={adding} onClick={() => setAdding(!adding)}><Icon name={adding ? 'x' : 'upload'} className="size-4" />{adding ? 'Close' : 'Add bank statement'}</Button>}
      </PageTitle>
      {(adding || !data.length) && (
        <section className="sheet mb-6 p-5 sm:p-6">
          <h2 className="text-lg">Add a bank statement</h2>
          <p className="mt-1 text-soft">Download it from your bank as a CSV file. <Template name="promisetrack-bank-statement.csv" rows={'date,amount,payer,reference\n2027-01-15,2400,Example Client,INV-001\n'} /> to see how it should look.</p>
          <FileDrop label="Choose your file" hint="A payment is never counted twice, even if you add the same file again." accept=".csv,text/csv" disabled={busy} onFile={(file) => load('/payments/import', async () => ({ csv: await file.text() }))} />
        </section>
      )}
      {result && <p role="status" className="mb-4 rounded-xl bg-ok-tint px-4 py-3 font-medium text-ok">{result}</p>}
      {waiting.length > 0 && <div className="mb-6 space-y-3">{waiting.map((p) => <Decision key={p.id} p={p} invoices={invoices} act={act} busy={busy} />)}</div>}
      {done.length > 0 && (
        <>
          <h2 className="mb-2.5 text-lg">Finished</h2>
          <ul className="sheet mb-6 divide-y divide-line overflow-hidden">
            {done.map((p) => (
              <li key={p.id} className="flex items-start gap-4 px-4 py-3.5 sm:px-5">
                <div className="min-w-0 flex-1"><p className="truncate font-semibold">{p.payer || 'Unknown payer'}</p><p className="text-sm text-soft [overflow-wrap:anywhere]">{day(p.booked_on)} · {p.why}</p><Links p={p} invoices={invoices} /></div>
                <div className="flex flex-col items-end gap-1"><span className="num font-semibold">{money(p.amount_cents, p.currency)}</span><Pill tone={TONE[p.state]}>{LABEL[p.state]}</Pill></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const Links = ({ p, invoices }: { p: BankPayment; invoices: Invoice[] }) => (p.parts.length ? (
  <p className="mt-1 flex flex-wrap gap-x-3 text-sm">{p.parts.map((x) => { const i = invoices.find((v) => v.id === x.invoice_id); return i && <a key={i.id} href={`#/invoices/${i.id}`} className="num font-medium text-carbon hover:underline">{i.number}: {money(x.amount_cents, p.currency)}</a>; })}</p>
) : null);

function Decision({ p, invoices, act, busy }: { p: BankPayment; invoices: Invoice[] } & Pick<Props, 'act' | 'busy'>) {
  const [pick, setPick] = useState('');
  const open = invoices.filter((i) => i.balance > 0 && i.currency === p.currency);
  const fee = p.parts.reduce((n, x) => n + x.fee_cents, 0);
  return (
    <article className="sheet p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0"><p className="font-semibold">{p.payer || 'Unknown payer'}</p><p className="text-sm text-soft [overflow-wrap:anywhere]">{day(p.booked_on)}{p.reference && ` · “${p.reference}”`}</p></div>
        <div className="flex items-center gap-3"><Pill tone={TONE[p.state]}>{LABEL[p.state]}</Pill><span className="num text-xl font-semibold">{money(p.amount_cents, p.currency)}</span></div>
      </div>
      <p className="mt-3 flex items-start gap-2 text-sm"><Icon name="search" className="mt-0.5 size-4 text-faint" />{p.why}.</p>
      <Links p={p} invoices={invoices} />
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        {p.state === 'suggested' && <Button kind="main" disabled={busy} onClick={() => act(() => api(`/payments/${p.id}/confirm`, {}), 'Payment recorded')}><Icon name="check" className="size-4" />{fee ? `Yes, and ignore the missing ${money(fee, p.currency)}` : 'Yes, record it'}</Button>}
        <div className="flex gap-2">
          <label className="sr-only" htmlFor={`inv-${p.id}`}>Choose an invoice</label>
          <select id={`inv-${p.id}`} className="field py-2! sm:w-64!" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{p.state === 'suggested' ? 'No, it is for another invoice' : 'Choose the invoice'}</option>
            {open.map((i) => <option key={i.id} value={i.id}>{i.number}, {i.client}, {money(i.balance, i.currency)}</option>)}
          </select>
          {pick && <Button disabled={busy} onClick={() => act(() => api(`/payments/${p.id}/assign`, { invoiceId: Number(pick) }), 'Payment recorded')}>Use this one</Button>}
        </div>
        <Button kind="quiet" disabled={busy} onClick={() => act(() => api(`/payments/${p.id}/ignore`, {}), 'Payment set aside')}>Not from a client</Button>
      </div>
    </article>
  );
}
