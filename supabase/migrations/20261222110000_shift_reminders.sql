-- Text reminders to officers before a rostered shift: two hours before a shift that starts
-- at midday or later, and at 21:00 the evening before a shift that starts in the morning.
-- One row per shift and reminder, recorded before the text is sent, so a reminder is
-- never sent twice. Row security is on with no policies: only the API's service role
-- can reach it. A row with kind 'test' and status 'queued' is a one-off test text, sent on
-- the next check and not tied to a shift.
CREATE TABLE IF NOT EXISTS public.shift_reminders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  shift_id    uuid REFERENCES public.shifts(id) ON DELETE CASCADE,
  officer_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('two_hours_before','evening_before','test')),
  sent_to     text,
  body        text,
  status      text NOT NULL DEFAULT 'sent' CHECK (status IN ('queued','sent')),
  sent_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shift_id, officer_id, kind)
);
ALTER TABLE public.shift_reminders ENABLE ROW LEVEL SECURITY;

-- Reminders stay off for a company until it is switched on.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS shift_reminders_enabled boolean NOT NULL DEFAULT false;
