-- Training records, SIA licence qualifications and site inductions: what was done, the dates,
-- who trained the person and who checked it, signed by both where it matters. Passes
-- only. Certificates, scores, fails, certificate numbers and health details are never kept here.
-- Safe to run before the code. Until it has run, the app shows no training screens.

-- The day someone left. Training records are kept for a set time after it (lib/training.js).
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS left_on date;

-- Someone who comes back has not left, so an old date must never lead to a clear-out.
CREATE OR REPLACE FUNCTION public.clear_left_on_when_active() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  NEW.left_on := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS users_clear_left_on ON public.users;
CREATE TRIGGER users_clear_left_on BEFORE UPDATE ON public.users
  FOR EACH ROW WHEN (NEW.active AND NEW.left_on IS NOT NULL) EXECUTE FUNCTION public.clear_left_on_when_active();

CREATE TABLE IF NOT EXISTS public.officer_training (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id),
  user_id       uuid NOT NULL REFERENCES public.users(id),
  course        text NOT NULL,
  site_id       uuid REFERENCES public.sites(id),   -- site inductions only
  completed_on  date NOT NULL,
  ends_on       date,
  provider      text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 80),
  seen_by       uuid NOT NULL REFERENCES public.users(id),
  seen_at       timestamptz NOT NULL DEFAULT now(),
  can_do_on     date,
  can_do_by     uuid REFERENCES public.users(id),
  -- The person's own signatures, from their own login: the first part, then a site induction's
  -- last step. covered and covered_last keep the exact lines both people signed.
  needs_trainee boolean NOT NULL DEFAULT false,
  trainee_signed_at      timestamptz,
  trainee_last_signed_at timestamptz,
  covered       text[] NOT NULL DEFAULT '{}',
  covered_last  text[] NOT NULL DEFAULT '{}',
  redo_at       timestamptz,
  redo_by       uuid REFERENCES public.users(id),
  cancelled_at  timestamptz,
  cancelled_by  uuid REFERENCES public.users(id),
  CHECK (ends_on >= completed_on),
  CHECK (can_do_on >= completed_on),
  CHECK ((can_do_on IS NULL) = (can_do_by IS NULL)),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  CHECK ((redo_at IS NULL) = (redo_by IS NULL)),
  CHECK ((course = 'site_induction') = (site_id IS NOT NULL)),
  CHECK (trainee_last_signed_at IS NULL OR (trainee_signed_at IS NOT NULL AND can_do_on IS NOT NULL)),
  -- Nobody signs their own record.
  CHECK (seen_by <> user_id AND can_do_by IS DISTINCT FROM user_id AND cancelled_by IS DISTINCT FROM user_id AND redo_by IS DISTINCT FROM user_id)
);
CREATE INDEX IF NOT EXISTS officer_training_company ON public.officer_training (company_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS officer_training_once ON public.officer_training
  (user_id, course, (coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid)), completed_on) WHERE cancelled_at IS NULL AND redo_at IS NULL;

-- Who changed what, and when. user_id is empty only on the line left by a clear-out.
CREATE TABLE IF NOT EXISTS public.officer_training_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id),
  user_id     uuid REFERENCES public.users(id),
  actor_id    uuid NOT NULL REFERENCES public.users(id),
  action      text NOT NULL,
  detail      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS officer_training_log_user ON public.officer_training_log (user_id, created_at DESC);

-- Row security on with no policies: only the API's service role can reach these.
ALTER TABLE public.officer_training     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.officer_training_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.officer_training, public.officer_training_log FROM anon, authenticated;

-- Deletes one leaver's training records for good, all or nothing. It checks the leaving date
-- itself, and refuses if any record was added, signed or cancelled since the cut-off, so a
-- mistyped leaving date can't delete recent records. It leaves one line saying a clear-out was
-- done, with no name. Never runs on its own.
CREATE OR REPLACE FUNCTION public.clear_training_records(p_company uuid, p_user uuid, p_actor uuid, p_years integer) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE n integer; gone date; cutoff date;
BEGIN
  SELECT left_on INTO gone FROM users WHERE id = p_user AND company_id = p_company AND active = false FOR UPDATE;
  cutoff := (now() AT TIME ZONE 'Europe/London')::date - make_interval(years => p_years);
  IF gone IS NULL OR p_years IS NULL OR p_years < 6 OR gone > cutoff OR EXISTS (
    SELECT 1 FROM officer_training WHERE user_id = p_user AND company_id = p_company
      AND greatest(completed_on, can_do_on, (seen_at AT TIME ZONE 'Europe/London')::date, (cancelled_at AT TIME ZONE 'Europe/London')::date,
        (trainee_signed_at AT TIME ZONE 'Europe/London')::date, (trainee_last_signed_at AT TIME ZONE 'Europe/London')::date, (redo_at AT TIME ZONE 'Europe/London')::date) > cutoff
  ) THEN
    RAISE EXCEPTION 'These records must still be kept' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM officer_training WHERE user_id = p_user AND company_id = p_company;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM officer_training_log WHERE user_id = p_user AND company_id = p_company;
  INSERT INTO officer_training_log (company_id, actor_id, action, detail)
  VALUES (p_company, p_actor, 'clear', n || ' training records cleared for a person who left more than ' || p_years || ' years ago');
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.clear_training_records(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_training_records(uuid, uuid, uuid, integer) TO service_role;
