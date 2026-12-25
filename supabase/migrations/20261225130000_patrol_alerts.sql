-- Patrol alerts: when no patrol has been finished at a site for longer than patrol_alert_minutes
-- (or its patrol frequency, if that is blank), everyone on duty there is texted and sees it in
-- the app. Off for every site until patrol_alerts_enabled is true.
-- patrol_min_minutes is how long officers are told a patrol must last. Shorter ones still reset
-- the clock unless patrol_short_ignored is true.
ALTER TABLE public.site_playbooks ADD COLUMN IF NOT EXISTS patrol_alerts_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.site_playbooks ADD COLUMN IF NOT EXISTS patrol_min_minutes integer CHECK (patrol_min_minutes BETWEEN 1 AND 240);
ALTER TABLE public.site_playbooks ADD COLUMN IF NOT EXISTS patrol_alert_minutes integer CHECK (patrol_alert_minutes BETWEEN 15 AND 1440);
ALTER TABLE public.site_playbooks ADD COLUMN IF NOT EXISTS patrol_short_ignored boolean NOT NULL DEFAULT false;

-- One row per officer and missed patrol, recorded before the text is sent, so nobody is texted
-- twice. Row security is on with no policies: only the API's service role can reach it.
CREATE TABLE IF NOT EXISTS public.patrol_alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  shift_id    uuid REFERENCES public.shifts(id) ON DELETE CASCADE,
  officer_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  due_at      timestamptz NOT NULL,
  body        text,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, officer_id, due_at)
);
ALTER TABLE public.patrol_alerts ENABLE ROW LEVEL SECURITY;

-- To undo: DROP TABLE public.patrol_alerts; and drop the four site_playbooks columns.
