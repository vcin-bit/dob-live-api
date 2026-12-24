-- That David was asked to contact an officer, when, and whether the text and call were accepted for sending.
-- It never holds a reason or anything the officer wrote. Only the server can read it, and no page shows it.
create table if not exists public.welfare_alerts (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  officer_id  uuid not null references public.users(id) on delete cascade,
  kind        text not null check (kind in ('risk', 'contact')),
  texted      boolean not null,
  called      boolean not null,
  second_told boolean,                       -- null when no second person was needed
  second_due  boolean not null default false, -- waiting to see whether David presses a key on his call
  claimed_at  timestamptz,                   -- when the server began telling the second person
  answered_at timestamptz,                   -- when he pressed it
  text_ids    text[] not null default '{}',  -- Twilio's ids, until the wording has been wiped there
  created_at  timestamptz not null default now()
);
create index if not exists welfare_alerts_created_at on public.welfare_alerts (created_at);
create index if not exists welfare_alerts_second_due on public.welfare_alerts (created_at) where second_due;

-- What is left after 6 months: how many in a quarter, with no names.
create table if not exists public.welfare_totals (
  company_id  uuid not null references public.companies(id) on delete cascade,
  quarter     date not null,
  kind        text not null check (kind in ('risk', 'contact')),
  total       integer not null,
  primary key (company_id, quarter, kind)
);

-- Deletes and counts in one step, so nothing is lost or counted twice.
create or replace function public.clear_old_welfare_alerts() returns void
language sql security invoker set search_path = '' as $$
  with gone as (
    delete from public.welfare_alerts where created_at < now() - interval '6 months'
    returning company_id, kind, date_trunc('quarter', created_at at time zone 'Europe/London')::date as quarter
  )
  insert into public.welfare_totals (company_id, quarter, kind, total)
  select company_id, quarter, kind, count(*) from gone group by company_id, quarter, kind
  on conflict (company_id, quarter, kind) do update set total = public.welfare_totals.total + excluded.total;
$$;

-- Which officers have read Sam's privacy wording, and which version.
create table if not exists public.sam_notice_seen (
  officer_id  uuid not null references public.users(id) on delete cascade,
  version     text not null,
  seen_at     timestamptz not null default now(),
  primary key (officer_id, version)
);

alter table public.welfare_alerts enable row level security;
alter table public.welfare_totals enable row level security;
alter table public.sam_notice_seen enable row level security;
revoke all on public.welfare_alerts, public.welfare_totals, public.sam_notice_seen from anon, authenticated;
revoke all on function public.clear_old_welfare_alerts() from public, anon, authenticated;
grant execute on function public.clear_old_welfare_alerts() to service_role;
