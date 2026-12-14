-- Holiday entitlement and leave booking for employed officers.
--
-- officer_hr.contracted_weekly_hours: set for an officer on fixed hours (entitlement is
--   5.6 weeks x these hours). NULL means hours vary, and holiday builds up at 12.07% of
--   hours worked.
-- leave_requests: a request for paid leave, in hours. An officer creates it as 'pending';
--   a director approves or declines it. Leave recorded on an officer's behalf is created
--   already 'approved'. Server-side access only (service role), like the other HR tables.

ALTER TABLE public.officer_hr ADD COLUMN IF NOT EXISTS contracted_weekly_hours numeric;

CREATE TABLE IF NOT EXISTS public.leave_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  officer_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  start_date    date NOT NULL,
  end_date      date NOT NULL,
  hours         numeric NOT NULL CHECK (hours > 0),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','cancelled')),
  note          text,
  decision_note text,
  decided_by    uuid REFERENCES public.users(id),
  decided_at    timestamptz,
  created_by    uuid REFERENCES public.users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS leave_requests_company_officer_idx ON public.leave_requests (company_id, officer_id, start_date);

ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_requests_service ON public.leave_requests;
CREATE POLICY leave_requests_service ON public.leave_requests FOR ALL USING (current_setting('role'::text) = 'service_role'::text);
REVOKE ALL ON public.leave_requests FROM anon, authenticated;
