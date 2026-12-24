-- That David was asked to contact an officer, when, and whether the text and call were accepted for sending.
-- It never holds a reason or anything the officer wrote. Only the server can read it, and no page shows it.
create table if not exists public.welfare_alerts (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies(id) on delete cascade,
  officer_id  uuid not null references public.users(id) on delete cascade,
  kind        text not null check (kind in ('risk', 'contact')),
  texted      boolean not null,
  called      boolean not null,
  created_at  timestamptz not null default now()
);
alter table public.welfare_alerts enable row level security;
revoke all on public.welfare_alerts from anon, authenticated;
