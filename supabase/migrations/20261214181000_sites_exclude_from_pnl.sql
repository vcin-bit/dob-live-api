-- Lets a site (e.g. a test site) be left out of the P&L dashboard without deleting it or its shifts.
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS exclude_from_pnl boolean NOT NULL DEFAULT false;
