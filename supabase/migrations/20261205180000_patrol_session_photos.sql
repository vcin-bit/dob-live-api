-- Photos an officer takes during a patrol, attached to the patrol itself.
-- Each item: { url, ts, lat, lng, note, by }.
ALTER TABLE public.patrol_sessions
  ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]'::jsonb;
