-- Vehicle registrations a manager wants officers alerted to if they are seen on any site.
-- registration is stored upper-case with spaces removed so "hj11 gat" and "HJ11GAT" match.
CREATE TABLE IF NOT EXISTS public.vehicle_watchlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  registration text NOT NULL,
  reason text,
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, registration)
);

-- Reached only through the API (service role); no direct client access.
ALTER TABLE public.vehicle_watchlist ENABLE ROW LEVEL SECURITY;
