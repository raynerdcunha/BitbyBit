create table if not exists links (
  code text primary key,
  stop text not null,
  platform smallint not null default 0,
  issue smallint,
  unique nulls not distinct (stop, platform, issue)
);

create table if not exists reports (
  id bigint generated always as identity primary key,
  stop text not null,
  platform smallint not null,
  issue smallint not null check (issue between 0 and 6),
  answer smallint not null check (answer between 0 and 2),
  riders int not null default 1,
  status smallint not null default 0 check (status between 0 and 3),
  created_at timestamptz not null default now(),
  seen_at timestamptz,
  crew_at timestamptz,
  fixed_at timestamptz
);
-- One open report per problem, so riders join it. "I feel unsafe" (4) is always its own report.
create unique index if not exists one_open_report on reports (stop, platform, issue) where status < 3 and issue <> 4;

create table if not exists tickets (
  code text primary key,
  report_id bigint not null references reports (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- who is a scrambled network address, never the address itself.
alter table tickets add column if not exists answer smallint;

create table if not exists hits (
  who text not null,
  what text not null,
  at timestamptz not null default now()
);
create index if not exists hits_recent on hits (who, what, at);

-- No policies on purpose: Supabase's public API can read nothing. Only our server gets in.
alter table links enable row level security;
alter table reports enable row level security;
alter table tickets enable row level security;
alter table hits enable row level security;
