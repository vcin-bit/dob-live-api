-- P&L dashboard: one charge rate per site, bank holiday premium per site,
-- and company-level on-cost rates for employed staff.
--
-- 1. sites.bh_charge_rate: bank holiday premium (£ per bank holiday hour, added
--    on top of the normal charge) used when a shift has no bh_charge_rate of its own.
-- 2. companies.pnl_oncost_rates: employer NI / holiday pay / pension rates used by
--    the P&L dashboard to estimate on-costs for employed officers. NULL = defaults.
-- 3. shift_pay_lines: a shift with no charge_rate of its own now takes the site's
--    charge_rate (and bh_charge_rate), so the Finance page agrees with the P&L
--    dashboard. Pay columns are unchanged.

ALTER TABLE public.sites     ADD COLUMN IF NOT EXISTS bh_charge_rate   numeric;
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS pnl_oncost_rates jsonb;

CREATE OR REPLACE VIEW public.shift_pay_lines
  WITH (security_invoker = true)
AS
WITH base AS (
  SELECT
    s.*,
    EXTRACT(EPOCH FROM (s.end_time - s.start_time)) / 3600 AS rostered_hours,
    CASE
      WHEN s.checked_in_at IS NOT NULL AND s.checked_out_at IS NOT NULL
      THEN EXTRACT(EPOCH FROM (s.checked_out_at - s.checked_in_at)) / 3600
    END AS actual_hours
  FROM public.shifts s
),
computed AS (
  SELECT
    b.*,
    b.actual_hours - b.rostered_hours AS variance_hours,
    COALESCE(b.adjusted_hours, b.rostered_hours) AS payable_hours,
    -- cast keeps the view's charge_rate column type (numeric(10,2)) unchanged
    COALESCE(b.charge_rate, st.charge_rate)::numeric(10,2) AS eff_charge_rate,
    COALESCE(b.bh_charge_rate, st.bh_charge_rate) AS eff_bh_charge_rate
  FROM base b
  LEFT JOIN public.sites st ON st.id = b.site_id
)
SELECT
  c.id,
  c.company_id,
  c.site_id,
  c.officer_id,
  c.start_time,
  c.end_time,
  c.checked_in_at,
  c.checked_out_at,
  c.shift_type,
  c.approval_status,
  c.rostered_hours,
  c.actual_hours,
  c.variance_hours,
  c.payable_hours,
  c.pay_rate,
  c.eff_charge_rate    AS charge_rate,
  c.bh_hours,
  c.bh_pay_rate,
  c.eff_bh_charge_rate AS bh_charge_rate,
  c.payable_hours * COALESCE(c.pay_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.bh_pay_rate, 0)    AS pay_amount,
  c.payable_hours * COALESCE(c.eff_charge_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_charge_rate, 0) AS charge_amount,
  (c.payable_hours * COALESCE(c.eff_charge_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_charge_rate, 0))
  - (c.payable_hours * COALESCE(c.pay_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.bh_pay_rate, 0))   AS margin_amount
FROM computed c;
