-- A record of each "use your holiday" reminder emailed to an officer (1 October and
-- 1 December). One row per officer, year and reminder, so a reminder is never sent twice
-- and there is evidence that staff were encouraged to take their leave.
-- Row security is on with no policies: only the API's service role can reach it.
CREATE TABLE IF NOT EXISTS public.leave_reminders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  officer_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  year        integer NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('october','december')),
  hours_left  numeric NOT NULL,
  sent_to     text,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (officer_id, year, kind)
);
ALTER TABLE public.leave_reminders ENABLE ROW LEVEL SECURITY;
