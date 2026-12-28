export interface Totals { currency: string; owed: number; overdue: number; promised: number; disputed: number; upcoming: number; recovered: number }
export interface Activity { id: number; invoice_id: number | null; on_date: string; actor: 'agent' | 'owner' | 'client'; what: string; why: string | null; client?: string }
export interface Overview {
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
  hold: 'claimed_paid' | 'review' | null; waitingDraft: boolean; items: Item[]; promises: PromiseRow[]; usedStages: string[];
}
export interface Message { id: number; direction: 'in' | 'out'; subject: string; body: string; on_date: string; analysis: any; read_by: string | null; problems: string[] | null; processed: boolean }
export interface InvoiceDetail extends Invoice { messages: Message[]; activity: Activity[] }
export interface Draft {
  id: number; kind: 'reminder' | 'followup' | 'reply'; stage: string | null; subject: string; body: string; reason: string; warning: string | null;
  drafted_by: string; state: 'pending' | 'failed' | 'needs_check'; error: string | null; invoice_id: number; number: string; client: string; contact: string; email: string;
  message: string | null; analysis: any; read_by: string | null; message_on: string | null;
}
