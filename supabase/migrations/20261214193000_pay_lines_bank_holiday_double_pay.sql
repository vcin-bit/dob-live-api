-- Bank holidays are paid to officers at double time, from 1 December 2026 onwards.
--
-- bh_pay_rate is the extra paid per bank holiday hour on top of normal pay. Where a
-- shift starting on or after 1 December 2026 has none, the extra now equals the
-- shift's pay rate (double time), matching the roster and the P&L dashboard.
-- Earlier shifts are deliberately left as they were: their pay is already approved.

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
    COALESCE(NULLIF(b.charge_rate, 0), NULLIF(st.charge_rate, 0))::numeric(10,2) AS eff_charge_rate,
    COALESCE(NULLIF(b.bh_charge_rate, 0), NULLIF(st.bh_charge_rate, 0),
             NULLIF(b.charge_rate, 0), NULLIF(st.charge_rate, 0))             AS eff_bh_charge_rate,
    COALESCE(NULLIF(b.bh_pay_rate, 0),
             CASE WHEN b.start_time >= TIMESTAMPTZ '2026-12-01 00:00:00 Europe/London'
                  THEN b.pay_rate END)                                        AS eff_bh_pay_rate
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
  c.eff_bh_pay_rate    AS bh_pay_rate,
  c.eff_bh_charge_rate AS bh_charge_rate,
  c.payable_hours * COALESCE(c.pay_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_pay_rate, 0)    AS pay_amount,
  c.payable_hours * COALESCE(c.eff_charge_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_charge_rate, 0) AS charge_amount,
  (c.payable_hours * COALESCE(c.eff_charge_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_charge_rate, 0))
  - (c.payable_hours * COALESCE(c.pay_rate, 0)
    + COALESCE(c.bh_hours, 0) * COALESCE(c.eff_bh_pay_rate, 0))   AS margin_amount
FROM computed c;
