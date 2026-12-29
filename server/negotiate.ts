// Turns the client's message, the evidence and the owner's limits into one answer.
import type { Query } from './db.ts';
import { check, type Reading } from './ai/validate.ts';
import { longDate } from './dates.ts';
import { replyFromPoints, schedule, withStyle } from './drafts.ts';
import { money } from './money.ts';
import { makeOffer, MAX_ROUNDS, planIsAllowed } from './plans.ts';
import { styleFor } from './preferences.ts';
import { limitsOf, loadInvoice, today, type Invoice, type Plan, type Workspace } from './store.ts';

export interface Answer {
  kind: 'reply' | 'plan'; points: string[]; why: string[]; body: string; allowed: number[]; mustQuote: string[];
  planId: number | null; ownerNotes: string[]; safeToSend: boolean;
}

/** What will be collectible once the owner's choices on disputed lines are applied. */
export async function totalAfterChoices(q: Query, inv: Invoice, messageId: number) {
  const kept = await q(`select i.amount_cents from findings f join invoice_items i on i.id = f.item_id where f.message_id = $1 and f.choice = 'keep' and i.state = 'disputed'`, [messageId]);
  return Math.min(inv.balance, inv.collectible + kept.reduce((n, k) => n + k.amount_cents, 0));
}

export async function writeAnswer(q: Query, w: Workspace, inv: Invoice, msg: { id: number; body: string }, r: Reading | null): Promise<Answer | null> {
  const m = (n: number) => money(n, inv.currency);
  const points: string[] = [], why: string[] = [], ownerNotes: string[] = [], mustQuote: string[] = [];
  const allowed = [inv.total, inv.balance, inv.collectible, inv.disputed, ...inv.items.map((i) => i.amount_cents)];
  let planId: number | null = null, needsOwner = false;
  const style = await styleFor(q, w, inv.client_id);
  const finish = (kind: Answer['kind']): Answer => ({
    kind, points, why: [...new Set(why)], allowed, mustQuote, planId, ownerNotes, safeToSend: kind === 'plan' && !needsOwner,
    body: withStyle(replyFromPoints({ ...inv, agency: w.agency }, points), style),
  });

  if (!r) {
    points.push('I want to make sure I understand your message correctly, so I am looking into it and will come back to you shortly.');
    why.push('This reply needs your judgement');
    needsOwner = true;
    return finish('reply');
  }

  const promised = await q('select amount_cents, due_on from promises where message_id = $1 order by due_on', [msg.id]);
  const findings = await q(`select f.*, i.description, i.amount_cents, i.position from findings f join invoice_items i on i.id = f.item_id where f.message_id = $1 order by i.position`, [msg.id]);

  if (r.accepted) {
    const plan = inv.plans.findLast((p) => p.state === 'agreed');
    if (!plan) return null;
    points.push(`Thank you for agreeing to the payment plan. Here is a reminder of the dates:\n\n${schedule(plan.instalments, inv.currency)}`, 'Please use the invoice number as the payment reference.');
    allowed.push(...plan.instalments.map((p) => p.amount_cents));
    why.push('The client accepted the payment plan');
    planId = plan.id;
    return finish('plan');
  }
  // A clear promise on its own needs no answer.
  if (promised.length && !findings.length && !r.questions.length && !r.alreadyPaid && !r.time) return null;
  for (const p of promised) { allowed.push(p.amount_cents); points.push(`Thank you for confirming the payment of ${m(p.amount_cents)} on ${longDate(p.due_on)}.`); }

  for (const f of findings) {
    const line = `"${f.description}" (${m(f.amount_cents)})`;
    const said = f.quotes.map((x: any) => `${x.source}: "${x.quote}"`).join('\n');
    if (f.choice === 'keep') {
      points.push(f.quotes.length && f.advice === 'keep' ? `I checked our records for ${line}. This is what we have:\n\n${said}\n\nBased on this, we believe the charge is correct. If you see it differently, please tell me.` : `I checked ${line} again and we believe the charge is correct. If you see it differently, please tell me why.`);
    } else if (f.choice === 'credit') {
      points.push(`You are right about ${line}. We have removed it from the invoice.`);
    } else points.push(`We have paused ${line} while we check it. Could you tell us what does not look right?`);
    if (f.choice === 'keep' && f.advice === 'keep') mustQuote.push(...f.quotes.map((x: any) => x.quote));
    why.push(`The client disputes ${f.description}`);
    needsOwner = true;
  }
  for (const quote of mustQuote) for (const x of quote.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) allowed.push(Math.round(Number(x.replace(/,/g, '')) * 100));

  if (r.alreadyPaid) {
    points.push('Thank you for letting us know about the payment. We are checking our account. Could you send the payment date and reference to help us find it?');
    why.push('The client says this is already paid');
    needsOwner = true;
  }

  if (r.time) {
    const total = await totalAfterChoices(q, inv, msg.id);
    const lastAgreed = inv.plans.findLast((p) => p.state === 'agreed')?.id ?? 0;
    const round = inv.plans.filter((p) => p.id > lastAgreed && ['offered', 'closed'].includes(p.state) && p.offered_on).length + 1;
    await q(`delete from plans where invoice_id = $1 and state = 'draft'`, [inv.id]);
    if (round > MAX_ROUNDS) {
      ownerNotes.push(`No agreement after ${MAX_ROUNDS} rounds, so this is yours to decide`);
      points.push('Thank you for your message. I am looking at what we can do and will come back to you shortly.');
      needsOwner = true;
    } else if (total > 0) {
      const offer = makeOffer(total, today(w), r.time, limitsOf(w), round);
      const [plan] = await q('insert into plans (invoice_id, round, instalments, total_cents, within_limits) values ($1,$2,$3,$4,$5) returning id', [inv.id, round, JSON.stringify(offer.instalments), total, offer.withinLimits]);
      planId = plan.id;
      allowed.push(total, ...offer.instalments.map((p) => p.amount_cents));
      const list = schedule(offer.instalments, inv.currency);
      points.push(offer.instalments.length === 1
        ? `We can give you more time. Would this work for you?\n\n${list}`
        : `${offer.withinLimits ? 'We are happy to spread this out.' : 'We cannot go quite that far, but we can offer this.'} Would these payments work for you?\n\n${list}`,
      'If you agree, just reply to this email. If not, tell me what would work.');
      if (!offer.withinLimits) { ownerNotes.push(...offer.notes); needsOwner = true; }
    }
    why.push('The client asked for more time');
  }

  if (r.questions.length) {
    points.push(`For reference, this invoice covers ${inv.items.filter((i) => i.state !== 'credited').map((i) => `${i.description} (${m(i.amount_cents)})`).join(', ')}. The unpaid balance is ${m(inv.balance)}. I will check your question and make sure you have what you need.`);
    why.push('The client asked for something');
    needsOwner = true;
  }
  if (!points.length) { points.push('We have noted your message.'); why.push('The client wrote back'); needsOwner = true; }
  return finish(r.time && !findings.length && !r.alreadyPaid && !r.questions.length ? 'plan' : 'reply');
}

/** Writes a waiting answer again after the money or the owner's choice changed. */
export async function redraft(q: Query, w: Workspace, actionId: number) {
  const [a] = await q(`select a.*, m.body as message, m.analysis, m.problems, m.on_date::text as said_on from actions a join messages m on m.id = a.message_id where a.id = $1 and a.state in ('pending','failed')`, [actionId]);
  if (!a) return;
  const inv = await loadInvoice(q, w, a.invoice_id);
  const { reading } = check(a.analysis, a.message, { balance: inv.balance, items: inv.items, today: a.said_on, openOffer: true });
  const answer = await writeAnswer(q, w, inv, { id: a.message_id, body: a.message }, a.problems?.length ? null : reading);
  if (answer) await q(`update actions set body = $2, draft_body = $2, plan_id = $3, reason = $4, warning = $5, drafted_by = 'template' where id = $1`,
    [actionId, answer.body, answer.planId, answer.why.join('. '), [...(a.problems ?? []), ...answer.ownerNotes].join('. ') || null]);
}

/** Is the plan in this email still right, today, for this balance? */
export async function planStillFits(q: Query, w: Workspace, inv: Invoice, plan: Plan, messageId: number) {
  return planIsAllowed(plan.instalments, await totalAfterChoices(q, inv, messageId), today(w), limitsOf(w));
}
