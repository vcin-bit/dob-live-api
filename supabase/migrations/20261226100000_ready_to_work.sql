-- Ready to work: the checks each officer needs before their first shift, signed off by a
-- director, and the 12 week date for full screening. Dates and who checked only. The papers
-- themselves are never kept here.
-- Safe to run before or after the code, and does nothing until a company is switched on with
--   select public.enable_ready_to_work('<company id>');
-- Off switch: update companies set ready_to_work_enabled = false where id = '<company id>';
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS ready_to_work_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.officer_readiness (
  user_id             uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  company_id          uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  already_working     boolean NOT NULL DEFAULT false,
  first_shift_on      date,
  right_to_work_on    date, right_to_work_by    text, right_to_work_ends date,
  sia_licence_on      date, sia_licence_by      text, sia_licence_ref text,
  identity_on         date, identity_by         text,
  sanctions_credit_on date, sanctions_credit_by text,
  history_on          date, history_by          text,
  signed_off_on       date, signed_off_by       uuid REFERENCES public.users(id),
  full_passed_on      date, full_passed_by      uuid REFERENCES public.users(id),
  extension_weeks     integer CHECK (extension_weeks BETWEEN 1 AND 4),
  extension_reason    text,
  extended_on         date, extended_by         uuid REFERENCES public.users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (signed_off_by IS DISTINCT FROM user_id AND full_passed_by IS DISTINCT FROM user_id AND extended_by IS DISTINCT FROM user_id)
);
CREATE INDEX IF NOT EXISTS officer_readiness_company ON public.officer_readiness (company_id);

-- Who changed what, and when. A person with lines here can't be deleted, only made inactive.
CREATE TABLE IF NOT EXISTS public.officer_readiness_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id),
  actor_id    uuid REFERENCES public.users(id),
  action      text NOT NULL,
  detail      text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS officer_readiness_log_user ON public.officer_readiness_log (user_id, created_at DESC);

-- One row per email to the directors, so none goes twice. user_id is empty for the weekly one.
CREATE TABLE IF NOT EXISTS public.officer_readiness_alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id     uuid REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  ref_date    date NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS officer_readiness_alerts_once ON public.officer_readiness_alerts
  (company_id, (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid)), kind, ref_date);

-- Row security on with no policies: only the API's service role can reach these.
ALTER TABLE public.officer_readiness        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.officer_readiness_log    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.officer_readiness_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.officer_readiness, public.officer_readiness_log, public.officer_readiness_alerts FROM anon, authenticated;

-- Switches a company on. Anyone whose first shift was signed on by 26 December 2026 is marked
-- as already working, so they are only ever warned about, never stopped. The list is fixed the
-- first time: running it again adds nobody after that date.
CREATE OR REPLACE FUNCTION public.enable_ready_to_work(p_company uuid) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  INSERT INTO officer_readiness (user_id, company_id, already_working, first_shift_on)
  SELECT s.officer_id, p_company, true, min((s.checked_in_at AT TIME ZONE 'Europe/London')::date)
  FROM shifts s JOIN users u ON u.id = s.officer_id AND u.company_id = p_company
  WHERE s.company_id = p_company AND s.checked_in_at IS NOT NULL
  GROUP BY s.officer_id
  HAVING min((s.checked_in_at AT TIME ZONE 'Europe/London')::date) <= DATE '2026-12-26'
  ON CONFLICT (user_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  -- The old vetting status now follows this page. Any old value other than "not started" is
  -- written to the log first, so nothing is lost.
  INSERT INTO officer_readiness_log (company_id, user_id, action, detail)
  SELECT p_company, h.user_id, 'old_vetting_status', 'Vetting status before Ready to work: ' || lower(replace(h.vetting_status, '_', ' '))
  FROM officer_hr h WHERE h.company_id = p_company AND coalesce(h.vetting_status, 'NOT_STARTED') <> 'NOT_STARTED'
    AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = p_company AND c.ready_to_work_enabled)
    AND NOT EXISTS (SELECT 1 FROM officer_readiness_log l WHERE l.user_id = h.user_id);
  UPDATE officer_hr h SET vetting_status = 'NOT_STARTED'
  WHERE h.company_id = p_company AND coalesce(h.vetting_status, 'NOT_STARTED') <> 'NOT_STARTED'
    AND NOT EXISTS (SELECT 1 FROM officer_readiness_log l WHERE l.user_id = h.user_id AND l.action <> 'old_vetting_status');
  UPDATE companies SET ready_to_work_enabled = true WHERE id = p_company;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.enable_ready_to_work(uuid) FROM PUBLIC, anon, authenticated;
