-- A Route Planner can mark the most vulnerable checkpoints on a route as critical.
-- The officer's phone sounds a louder alert and says "critical checkpoint" on arrival.
ALTER TABLE public.named_patrol_checkpoints ADD COLUMN IF NOT EXISTS is_critical boolean NOT NULL DEFAULT false;
