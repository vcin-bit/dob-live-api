-- Texts and emails telling an officer which shifts they have just been rostered on.
-- Recorded in shift_reminders with kind 'rostered', one row per shift and officer, so a
-- shift is never announced to the same officer twice.
ALTER TABLE public.shift_reminders DROP CONSTRAINT IF EXISTS shift_reminders_kind_check;
ALTER TABLE public.shift_reminders ADD CONSTRAINT shift_reminders_kind_check
  CHECK (kind IN ('two_hours_before','evening_before','test','rostered'));
-- 'skipped' marks a shift that was already on the roster when this was switched on.
ALTER TABLE public.shift_reminders DROP CONSTRAINT IF EXISTS shift_reminders_status_check;
ALTER TABLE public.shift_reminders ADD CONSTRAINT shift_reminders_status_check
  CHECK (status IN ('queued','sent','skipped'));

-- Off for a company until it is switched on with enable_roster_notices, never by hand:
-- the function first marks every shift already rostered, so officers are not texted about those.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS roster_notices_enabled boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.enable_roster_notices(p_company uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE n integer;
BEGIN
  INSERT INTO shift_reminders (company_id, shift_id, officer_id, kind, status)
  SELECT company_id, id, officer_id, 'rostered', 'skipped' FROM shifts
  WHERE company_id = p_company AND officer_id IS NOT NULL AND start_time > now()
  ON CONFLICT (shift_id, officer_id, kind) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE companies SET roster_notices_enabled = true WHERE id = p_company;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.enable_roster_notices(uuid) FROM PUBLIC, anon, authenticated;
