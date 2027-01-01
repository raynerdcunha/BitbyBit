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

-- Staff, and what they do.
create table if not exists staff (
  username text primary key,
  name text not null,
  role smallint not null check (role in (1, 2)),
  city smallint check (city in (0, 1)),
  pass text not null,
  active boolean not null default true,
  must_change boolean not null default true,
  created_at timestamptz not null default now(),
  check (role = 2 or city is not null)
);
create table if not exists sessions (
  token text primary key,
  username text not null references staff (username) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists log (
  id bigint generated always as identity primary key,
  kind text not null,
  name text not null,
  what text not null,
  who text not null,
  near text,
  at timestamptz not null default now()
);
create table if not exists blocks (
  who text primary key,
  at timestamptz not null default now()
);
alter table tickets add column if not exists who text, add column if not exists near text, add column if not exists note text,
  add column if not exists name text, add column if not exists phone text, add column if not exists email text, add column if not exists photo text;
alter table staff enable row level security;
alter table sessions enable row level security;
alter table log enable row level security;
alter table blocks enable row level security;

-- Optional rider accounts. ref names a report to its rider without giving away its code.
create table if not exists riders (
  id bigint generated always as identity primary key,
  email text not null unique,
  name text not null,
  phone text,
  pass text not null,
  created_at timestamptz not null default now()
);
create table if not exists rider_sessions (
  token text primary key,
  rider bigint not null references riders (id) on delete cascade,
  expires_at timestamptz not null
);
alter table tickets add column if not exists ref uuid not null default gen_random_uuid(),
  add column if not exists rider bigint references riders (id) on delete set null,
  add column if not exists refused bigint references riders (id) on delete set null;
alter table riders enable row level security;
alter table rider_sessions enable row level security;

-- Settings that follow a person to any device, and accounts the admin can turn off or give a new password.
alter table staff add column if not exists prefs jsonb not null default '{}';
alter table riders add column if not exists prefs jsonb not null default '{}', add column if not exists active boolean not null default true,
  add column if not exists must_change boolean not null default false;

-- The log keeps everything. No city means it belongs to both. rider is who did it, or who the admin changed when name is set.
alter table log add column if not exists city smallint, add column if not exists code text, add column if not exists rider bigint references riders (id) on delete set null;
create index if not exists log_recent on log (at desc, id desc);
insert into log (kind, name, what, who, near, at, city, code, rider)
  select 'rep', case when issue = 4 then 'Rider' when t.rider is null then 'Rider without an account' else '' end,
    'Report: ' || (array['Ice or snow', 'Blocked path', 'Broken elevator', 'Lights out', 'I feel unsafe', 'Ticket machine', 'Vandalism'])[issue + 1] || ' at ' || substr(stop, 2),
    t.who, t.near, t.created_at, left(stop, 1)::smallint, case when issue <> 4 then t.code end, case when issue <> 4 then t.rider end
  from tickets t join reports r on r.id = t.report_id where t.who is not null and not exists (select 1 from log where kind = 'rep');

-- Who on staff has a report. Empty means it waits in the pool. Set while the report is still new means assigned, not accepted yet.
alter table reports add column if not exists owner text references staff (username) on update cascade on delete set null;

-- Riders following a report someone else sent. The code is the follower's own and only shows progress.
create table if not exists follows (
  code text primary key,
  report_id bigint not null references reports (id) on delete cascade,
  rider bigint references riders (id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists follow_once on follows (report_id, rider) where rider is not null;
alter table follows enable row level security;
