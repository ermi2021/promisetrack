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
`;
