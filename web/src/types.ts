export interface Totals { currency: string; owed: number; overdue: number; promised: number; disputed: number; upcoming: number; recovered: number }
export interface Activity { id: number; invoice_id: number | null; on_date: string; actor: 'agent' | 'owner' | 'client'; what: string; why: string | null; client?: string }
export type Group = 'on_time' | 'mixed' | 'late' | 'new';
export interface Limits { maxInstalments: number; maxPlanDays: number; minFirstPct: number }
export interface Forecast { currency: string; weeks: { from: string; low: number; expected: number; high: number }[]; test: { invoices: number; daysOff: number; simpleDaysOff: number } | null }
export interface Instalment { amount_cents: number; due_on: string }
export interface Quote { source: string; quote: string }
export type Choice = 'keep' | 'credit' | 'ask';
export interface Finding { item_id: number; advice: Choice; choice: Choice; reason: string; quotes: Quote[]; found_by: string; state?: 'open' | 'decided'; line?: string; cents?: number; currency?: string }
export interface Step { kind: 'read' | 'ai' | 'evidence' | 'check' | 'result'; text: string; ok?: boolean }
export interface Trace { id: number; on_date: string; title: string; outcome: string; steps: Step[] }
export interface BankPayment { id: number; booked_on: string; amount_cents: number; currency: string; payer: string; reference: string; state: 'recorded' | 'suggested' | 'unmatched' | 'ignored'; why: string; parts: { invoice_id: number; amount_cents: number; fee_cents: number }[] }
export interface Preference { id: number; client_id: number | null; client: string | null; body: string; state: 'suggested' | 'active' }
export interface Client { id: number; name: string; contact: string; email: string; group: Group; override: Group | null; effective: Group; why: string; usualDelay: number | null; invoices: number; kept: number; broken: number; open: number; owed: number; currency: string; preferences: Preference[] }
export interface Overview {
  forecast: Forecast | null; drafts: { unchanged: number; total: number }; bankWaiting: number; yours: { id: number; client: string; hold: 'claimed_paid' | 'owner' }[]; limits: Limits;
  today: string; kind: 'demo' | 'live'; agency: string; mode: 'manual' | 'autopilot'; graceDays: number; waiting: number;
  totals: Totals[]; promises: { id: number; invoiceId: number; client: string; currency: string; cents: number; due_on: string; state: string }[];
  lastRun: { state: string; result: any; error: string | null; finished_at: string | null } | null; activity: Activity[];
  gemini: boolean; google: { ready: boolean; email: string | null; connectedAt: string | null };
}
export interface Item { id: number; position: number; description: string; amount_cents: number; state: 'ok' | 'disputed' | 'credited'; dispute_note: string | null }
export interface PromiseRow { id: number; amount_cents: number; paid_cents: number; due_on: string; state: string; quote: string }
export interface Invoice {
  id: number; number: string; client: string; contact: string; email: string; currency: string; issued_on: string; due_on: string;
  total: number; paid: number; disputed: number; balance: number; collectible: number; promised: number; daysOverdue: number;
  hold: 'claimed_paid' | 'review' | 'owner' | null; plans: { id: number; round: number; state: string; instalments: Instalment[]; offered_on: string | null }[]; waitingDraft: boolean; items: Item[]; promises: PromiseRow[]; usedStages: string[];
}
export interface Message { id: number; direction: 'in' | 'out'; subject: string; body: string; on_date: string; analysis: any; read_by: string | null; problems: string[] | null; processed: boolean }
export interface InvoiceDetail extends Invoice { messages: Message[]; activity: Activity[]; documents: { id: number; kind: 'contract' | 'email' | 'note'; title: string; body: string }[]; traces: Trace[]; findings: Finding[] }
export interface Draft {
  id: number; kind: 'reminder' | 'followup' | 'reply' | 'plan'; plan: { instalments: Instalment[]; round: number; within_limits: boolean; state: string } | null; findings: Finding[]; stage: string | null; subject: string; body: string; reason: string; warning: string | null;
  drafted_by: string; state: 'pending' | 'failed' | 'needs_check'; error: string | null; invoice_id: number; number: string; client: string; contact: string; email: string;
  currency: string; message: string | null; analysis: any; read_by: string | null; message_on: string | null;
}
