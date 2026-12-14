-- A one-off item (a delivery charge, a one-day event job) belongs to one date.
-- Without a date it was counted in every month of the P&L. NULL falls back to created_at.
ALTER TABLE public.site_products ADD COLUMN IF NOT EXISTS item_date date;
