-- Assignment Instructions are for security staff. They are shown in a client's portal
-- only at a site where this is switched on.
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS ai_in_client_portal boolean NOT NULL DEFAULT false;
