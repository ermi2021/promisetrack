export const schema = `
create table if not exists workspaces (
  id text primary key,
  kind text not null check (kind in ('demo','live')),
  agency text not null,
  mode text not null default 'manual' check (mode in ('manual','autopilot')),
  grace_days int not null default 1,
  timezone text not null default 'UTC',
  demo_date date,
  created_at timestamptz not null default now()
);
create table if not exists clients (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  name text not null, contact text not null, email text not null,
  unique (workspace, email)
);
create table if not exists invoices (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  client_id int not null references clients on delete cascade,
  number text not null, currency text not null default 'USD',
  issued_on date not null, due_on date not null,
  paid_cents int not null default 0,
  hold text check (hold in ('claimed_paid','review')),
  thread_id text,
  unique (workspace, number)
);
create table if not exists invoice_items (
  id serial primary key,
  invoice_id int not null references invoices on delete cascade,
  position int not null, description text not null,
  amount_cents int not null check (amount_cents >= 0),
  state text not null default 'ok' check (state in ('ok','disputed','credited')),
  dispute_note text
);
create table if not exists messages (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  invoice_id int not null references invoices on delete cascade,
  direction text not null check (direction in ('in','out')),
  from_email text, subject text not null, body text not null, on_date date not null,
  gmail_id text, header_id text,
  analysis jsonb, read_by text, problems jsonb,
  processed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace, gmail_id)
);
-- One invoice can have several promises ("$500 Friday, the rest next week").
create table if not exists promises (
  id serial primary key,
  invoice_id int not null references invoices on delete cascade,
  message_id int references messages on delete set null,
  amount_cents int not null check (amount_cents > 0),
  paid_cents int not null default 0,
  due_on date not null,
  state text not null default 'active' check (state in ('active','kept','missed','late','replaced')),
  quote text not null, calendar_event_id text,
  created_at timestamptz not null default now()
);
create table if not exists actions (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  invoice_id int not null references invoices on delete cascade,
  kind text not null check (kind in ('reminder','followup','reply')),
  stage text, promise_id int references promises on delete cascade, message_id int references messages on delete cascade,
  subject text not null, body text not null, amount_cents int,
  reason text not null, warning text, drafted_by text not null default 'template',
  unique_key text not null,
  state text not null default 'pending'
    check (state in ('pending','sending','sent','rejected','failed','needs_check','cancelled')),
  error text, on_date date not null, created_at timestamptz not null default now(), claimed_at timestamptz,
  unique (workspace, unique_key) -- the database itself blocks duplicate emails
);
create table if not exists payments (
  id serial primary key,
  invoice_id int not null references invoices on delete cascade,
  amount_cents int not null check (amount_cents > 0), on_date date not null,
  after_contact boolean not null default false
);
create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  workspace text not null references workspaces on delete cascade,
  kind text not null check (kind in ('daily','replies')),
  state text not null default 'queued' check (state in ('queued','running','done','failed')),
  progress text not null default 'Waiting to start', result jsonb, error text,
  attempts int not null default 0, lease_until timestamptz,
  created_at timestamptz not null default now(), finished_at timestamptz
);
-- Only one unfinished job per workspace: the schedule and the button cannot overlap.
create unique index if not exists one_open_job on jobs (workspace) where state in ('queued','running');
create table if not exists activity (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  invoice_id int references invoices on delete cascade,
  on_date date not null, actor text not null check (actor in ('agent','owner','client')),
  what text not null, why text, created_at timestamptz not null default now()
);
create table if not exists google_accounts (
  workspace text primary key references workspaces on delete cascade,
  email text not null, refresh_token text not null, connected_at timestamptz not null default now()
);
create index if not exists items_by_invoice on invoice_items (invoice_id);
create index if not exists messages_by_invoice on messages (invoice_id);
create index if not exists promises_by_invoice on promises (invoice_id);
create index if not exists actions_by_invoice on actions (invoice_id);
create index if not exists activity_by_workspace on activity (workspace, id desc);

-- ---------------------------------------------------------------------------
-- Second version. Every line can run again safely, so an existing database upgrades itself.
-- ---------------------------------------------------------------------------
alter table workspaces add column if not exists max_instalments int not null default 3;
alter table workspaces add column if not exists max_plan_days int not null default 60;
alter table workspaces add column if not exists min_first_pct int not null default 25;
alter table clients add column if not exists group_override text;
alter table invoices drop constraint if exists invoices_hold_check;
alter table invoices add constraint invoices_hold_check check (hold in ('claimed_paid','review','owner'));

-- A payment plan the agent offered. An agreed plan becomes promises.
create table if not exists plans (
  id serial primary key,
  invoice_id int not null references invoices on delete cascade,
  round int not null, state text not null default 'draft'
    check (state in ('draft','offered','agreed','closed')),
  instalments jsonb not null, total_cents int not null,
  within_limits boolean not null, offered_on date, created_at timestamptz not null default now()
);
alter table promises add column if not exists plan_id int references plans on delete set null;

-- Contracts and past emails, cut into passages so Postgres can search them.
create table if not exists documents (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  invoice_id int not null references invoices on delete cascade,
  kind text not null check (kind in ('contract','email','note')),
  title text not null, body text not null, created_at timestamptz not null default now()
);
create table if not exists passages (
  id serial primary key,
  document_id int not null references documents on delete cascade,
  position int not null, body text not null,
  search tsvector generated always as (to_tsvector('english', body)) stored
);
create index if not exists passages_search on passages using gin (search);

-- What the evidence says about one disputed line. The owner always decides.
create table if not exists findings (
  id serial primary key,
  invoice_id int not null references invoices on delete cascade,
  item_id int not null references invoice_items on delete cascade,
  message_id int not null references messages on delete cascade,
  advice text not null check (advice in ('keep','credit','ask')),
  choice text not null check (choice in ('keep','credit','ask')),
  reason text not null, quotes jsonb not null, found_by text not null,
  state text not null default 'open' check (state in ('open','decided')),
  unique (message_id, item_id)
);

alter table actions drop constraint if exists actions_kind_check;
alter table actions add constraint actions_kind_check check (kind in ('reminder','followup','reply','plan'));
alter table actions add column if not exists plan_id int references plans on delete set null;
alter table actions add column if not exists draft_body text;
alter table actions add column if not exists auto boolean not null default false; -- the agent may send this alone
alter table actions add column if not exists verdict text check (verdict in ('unchanged','edited','rejected'));

-- Bank payments. The fingerprint stops the same payment being imported twice.
create table if not exists bank_payments (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  booked_on date not null, amount_cents int not null, currency text not null,
  payer text not null, reference text not null, fingerprint text not null,
  state text not null check (state in ('recorded','suggested','unmatched','ignored')),
  why text not null, parts jsonb not null default '[]',
  created_at timestamptz not null default now(),
  unique (workspace, fingerprint)
);
alter table payments add column if not exists bank_payment_id int references bank_payments on delete set null;
alter table payments add column if not exists fee_cents int not null default 0;

-- Wording preferences the agent suggests and the owner confirms.
create table if not exists preferences (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  client_id int references clients on delete cascade,
  body text not null, action_id int references actions on delete set null,
  state text not null default 'suggested' check (state in ('suggested','active','removed')),
  created_at timestamptz not null default now()
);

-- Why the agent acted or waited, step by step.
create table if not exists traces (
  id serial primary key,
  workspace text not null references workspaces on delete cascade,
  invoice_id int references invoices on delete cascade,
  on_date date not null, title text not null, outcome text not null, steps jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists traces_by_invoice on traces (invoice_id, id desc);
create index if not exists plans_by_invoice on plans (invoice_id);
create index if not exists documents_by_invoice on documents (invoice_id);
create index if not exists payments_by_invoice on payments (invoice_id);
`;
