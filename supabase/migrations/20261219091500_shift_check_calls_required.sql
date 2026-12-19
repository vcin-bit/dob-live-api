-- Lets a manager mark one shift as not needing the hourly safety check calls.
-- Every existing and future shift keeps check calls on unless this is set to false.
alter table public.shifts add column if not exists check_calls_required boolean not null default true;
