const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { sendEmail } = require('../services/notifications');

// Service role key bypasses RLS — every query must filter by company_id.
const fdOnly = requireRole('SUPER_ADMIN', 'FD');

function round2(n) {
  if (n === null || n === undefined) return null;
  return Math.round(Number(n) * 100) / 100;
}

const PAY_LINE_SELECT = `
  id, company_id, site_id, officer_id,
  start_time, end_time, checked_in_at, checked_out_at,
  shift_type, approval_status,
  rostered_hours, actual_hours, variance_hours, payable_hours,
  pay_rate, charge_rate, bh_hours, bh_pay_rate, bh_charge_rate,
  pay_amount, charge_amount, margin_amount,
  officer:users(first_name, last_name),
  site:sites(name)
`.trim();

function roundPayLine(r) {
  return {
    ...r,
    rostered_hours: round2(r.rostered_hours),
    actual_hours:   round2(r.actual_hours),
    variance_hours: round2(r.variance_hours),
    payable_hours:  round2(r.payable_hours),
    pay_amount:     round2(r.pay_amount),
    charge_amount:  round2(r.charge_amount),
    margin_amount:  round2(r.margin_amount),
  };
}

// GET /api/finance/pay-lines
// Query params: from (required), to (required), site_id, officer_id, approval_status
router.get('/pay-lines', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { from, to, site_id, officer_id, approval_status } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

    let query = supabase
      .from('shift_pay_lines')
      .select(PAY_LINE_SELECT)
      .eq('company_id', req.user.company_id)
      .gte('start_time', from)
      .lte('start_time', to)
      .order('start_time', { ascending: false })
      .limit(501);

    if (site_id)         query = query.eq('site_id', site_id);
    if (officer_id)      query = query.eq('officer_id', officer_id);
    if (approval_status) query = query.eq('approval_status', approval_status);

    const { data, error } = await query;
    if (error) throw error;

    const truncated = data.length > 500;
    const rows = truncated ? data.slice(0, 500) : data;
    res.json({ data: rows.map(roundPayLine), ...(truncated && { truncated: true, returned: 500 }) });
  } catch (err) { next(err); }
});

// GET /api/finance/summary
// Query params: from (required), to (required), site_id, officer_id
router.get('/summary', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { from, to, site_id, officer_id } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

    let query = supabase
      .from('shift_pay_lines')
      .select('approval_status, site_id, rostered_hours, actual_hours, payable_hours, pay_amount, charge_amount, margin_amount, site:sites(name)')
      .eq('company_id', req.user.company_id)
      .gte('start_time', from)
      .lte('start_time', to);

    if (site_id)    query = query.eq('site_id', site_id);
    if (officer_id) query = query.eq('officer_id', officer_id);

    const { data, error } = await query;
    if (error) throw error;

    let totalRostered = 0, totalActual = 0, totalPayable = 0;
    let totalPay = 0, totalCharge = 0, totalMargin = 0;
    const byStatus = {};
    const siteMap = {};

    for (const r of data) {
      totalRostered += Number(r.rostered_hours) || 0;
      totalActual   += Number(r.actual_hours)   || 0;
      totalPayable  += Number(r.payable_hours)  || 0;
      totalPay      += Number(r.pay_amount)     || 0;
      totalCharge   += Number(r.charge_amount)  || 0;
      totalMargin   += Number(r.margin_amount)  || 0;

      byStatus[r.approval_status] = (byStatus[r.approval_status] || 0) + 1;

      if (!siteMap[r.site_id]) {
        siteMap[r.site_id] = {
          site_id:      r.site_id,
          site_name:    r.site?.name || null,
          payable_hours: 0,
          pay_amount:    0,
          charge_amount: 0,
          margin_amount: 0,
        };
      }
      siteMap[r.site_id].payable_hours  += Number(r.payable_hours)  || 0;
      siteMap[r.site_id].pay_amount     += Number(r.pay_amount)     || 0;
      siteMap[r.site_id].charge_amount  += Number(r.charge_amount)  || 0;
      siteMap[r.site_id].margin_amount  += Number(r.margin_amount)  || 0;
    }

    const by_site = Object.values(siteMap).map(s => ({
      ...s,
      payable_hours: round2(s.payable_hours),
      pay_amount:    round2(s.pay_amount),
      charge_amount: round2(s.charge_amount),
      margin_amount: round2(s.margin_amount),
    }));

    res.json({
      data: {
        total_rostered_hours: round2(totalRostered),
        total_actual_hours:   round2(totalActual),
        total_payable_hours:  round2(totalPayable),
        total_pay_amount:     round2(totalPay),
        total_charge_amount:  round2(totalCharge),
        total_margin_amount:  round2(totalMargin),
        shifts_by_status:     byStatus,
        by_site,
      },
    });
  } catch (err) { next(err); }
});

// On-cost rates the P&L dashboard uses to estimate what employed officers cost on top of pay.
// Thresholds are per month; the dashboard scales them for a weekly view.
const DEFAULT_ONCOST_RATES = {
  ni_rate: 15, ni_threshold_monthly: 417,
  holiday_rate: 12.07,
  pension_rate: 3, pension_threshold_monthly: 520,
};
const pnlRoles = requireRole('SUPER_ADMIN', 'COMPANY', 'FD');

// GET /api/finance/pnl-settings
// Returns the on-cost rates and each officer's employment status (employed / self_employed / ltd_company).
router.get('/pnl-settings', authenticate, pnlRoles, async (req, res, next) => {
  try {
    const [{ data: company, error: cErr }, { data: hr, error: hErr }] = await Promise.all([
      supabase.from('companies').select('pnl_oncost_rates').eq('id', req.user.company_id).single(),
      supabase.from('officer_hr').select('user_id, employment_status').eq('company_id', req.user.company_id),
    ]);
    if (cErr) throw cErr;
    if (hErr) throw hErr;
    const employment = {};
    for (const r of hr || []) employment[r.user_id] = r.employment_status || null;
    res.json({ data: { rates: { ...DEFAULT_ONCOST_RATES, ...(company?.pnl_oncost_rates || {}) }, employment } });
  } catch (err) { next(err); }
});

// PUT /api/finance/pnl-settings — save the on-cost rates
router.put('/pnl-settings', authenticate, pnlRoles, async (req, res, next) => {
  try {
    const rates = {};
    for (const k of Object.keys(DEFAULT_ONCOST_RATES)) {
      const n = Number(req.body?.[k]);
      if (req.body?.[k] === undefined || req.body?.[k] === null || req.body?.[k] === '' || !Number.isFinite(n) || n < 0) {
        return res.status(400).json({ error: `${k} must be a number of 0 or more` });
      }
      rates[k] = n;
    }
    const { error } = await supabase.from('companies').update({ pnl_oncost_rates: rates }).eq('id', req.user.company_id);
    if (error) throw error;
    res.json({ data: { rates } });
  } catch (err) { next(err); }
});

// GET /api/finance/pay-summary
// Per-officer pay for a period, broken down by site and hourly rate. Rostered-hours basis (shift_pay_lines).
// A site appears once per pay rate so that hours x rate matches the pay shown.
// Query params: from (required), to (required)
router.get('/pay-summary', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

    // Page through every pay line so a busy month is never silently cut short.
    const PAGE = 1000;
    const lines = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase
        .from('shift_pay_lines')
        .select('id, site_id, officer_id, payable_hours, pay_rate, bh_hours, bh_pay_rate, pay_amount, officer:users(first_name, last_name, employee_number), site:sites(name)')
        .eq('company_id', req.user.company_id)
        .not('officer_id', 'is', null)
        .gte('start_time', from)
        .lte('start_time', to)
        .order('start_time', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (error) throw error;
      lines.push(...data);
      if (data.length < PAGE) break;
    }

    const officerMap = {};
    let totalShifts = 0, totalHours = 0, totalPay = 0;

    for (const r of lines) {
      const hours = Number(r.payable_hours) || 0;
      const pay   = Number(r.pay_amount)    || 0;

      if (!officerMap[r.officer_id]) {
        officerMap[r.officer_id] = {
          officer_id:      r.officer_id,
          officer_name:    r.officer ? `${r.officer.first_name || ''} ${r.officer.last_name || ''}`.trim() : 'Unknown',
          employee_number: r.officer?.employee_number || null,
          shifts: 0, hours: 0, pay: 0,
          siteMap: {},
        };
      }
      const o = officerMap[r.officer_id];
      const rate = r.pay_rate === null || r.pay_rate === undefined ? null : Number(r.pay_rate);
      const siteKey = `${r.site_id || 'none'}|${rate === null ? 'none' : rate}`;
      if (!o.siteMap[siteKey]) {
        o.siteMap[siteKey] = { site_id: r.site_id, site_name: r.site?.name || 'No site', pay_rate: rate, shifts: 0, hours: 0, pay: 0, bh_pay: 0 };
      }
      const s = o.siteMap[siteKey];

      s.shifts++; s.hours += hours; s.pay += pay;
      s.bh_pay += (Number(r.bh_hours) || 0) * (Number(r.bh_pay_rate) || 0);
      o.shifts++; o.hours += hours; o.pay += pay;
      totalShifts++; totalHours += hours; totalPay += pay;
    }

    // Employment status (PAYE / self-employed / ltd company) from each officer's HR record.
    const statusByOfficer = {};
    const officerIds = Object.keys(officerMap);
    if (officerIds.length) {
      const { data: hrRows, error: hrErr } = await supabase
        .from('officer_hr')
        .select('user_id, employment_status')
        .eq('company_id', req.user.company_id)
        .in('user_id', officerIds);
      if (hrErr) throw hrErr;
      for (const h of hrRows) statusByOfficer[h.user_id] = h.employment_status || null;
    }

    const officers = Object.values(officerMap)
      .map(({ siteMap, ...o }) => ({
        ...o,
        employment_status: statusByOfficer[o.officer_id] || null,
        hours: round2(o.hours),
        pay:   round2(o.pay),
        sites: Object.values(siteMap)
          .map(s => ({ ...s, hours: round2(s.hours), pay: round2(s.pay), bh_pay: round2(s.bh_pay) }))
          .sort((a, b) => a.site_name.localeCompare(b.site_name) || (a.pay_rate ?? -1) - (b.pay_rate ?? -1)),
      }))
      .sort((a, b) => a.officer_name.localeCompare(b.officer_name));

    res.json({
      data: {
        officers,
        total_shifts: totalShifts,
        total_hours:  round2(totalHours),
        total_pay:    round2(totalPay),
      },
    });
  } catch (err) { next(err); }
});

// GET /api/finance/variances
// Returns shifts where |variance_hours| >= 15 min, or past shifts with missing clockings.
// Query params: from (required), to (required), site_id, officer_id
router.get('/variances', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { from, to, site_id, officer_id } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to are required' });

    let query = supabase
      .from('shift_pay_lines')
      .select(PAY_LINE_SELECT)
      .eq('company_id', req.user.company_id)
      .gte('start_time', from)
      .lte('start_time', to)
      .order('start_time', { ascending: false })
      .limit(501);

    if (site_id)    query = query.eq('site_id', site_id);
    if (officer_id) query = query.eq('officer_id', officer_id);

    const { data, error } = await query;
    if (error) throw error;

    // Truncation detected on source scan — variances in rows 501+ would be missed.
    const truncated = data.length > 500;
    const rows = truncated ? data.slice(0, 500) : data;

    const now = new Date();
    const FIFTEEN_MINS_IN_HOURS = 0.25;

    const flagged = rows.filter(r => {
      const bigVariance = r.variance_hours !== null
        && Math.abs(Number(r.variance_hours)) >= FIFTEEN_MINS_IN_HOURS;
      const missingClockings = (r.checked_in_at === null || r.checked_out_at === null)
        && new Date(r.end_time) < now;
      return bigVariance || missingClockings;
    });

    res.json({ data: flagged.map(roundPayLine), ...(truncated && { truncated: true, source_rows: 500 }) });
  } catch (err) { next(err); }
});

// GET /api/finance/self-bill-invoices
// Query params: from, to (ISO dates, filter on sent_at), officer_id — all optional
router.get('/self-bill-invoices', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { from, to, officer_id } = req.query;

    let query = supabase
      .from('self_bill_invoices')
      .select('*, officer:users!self_bill_invoices_officer_id_fkey(first_name, last_name)')
      .eq('company_id', req.user.company_id)
      .order('sent_at', { ascending: false });

    if (from)       query = query.gte('sent_at', from);
    if (to)         query = query.lte('sent_at', to);
    if (officer_id) query = query.eq('officer_id', officer_id);

    const { data, error } = await query;
    if (error) throw error;

    res.json({ data });
  } catch (err) { next(err); }
});

// POST /api/finance/self-bill-invoices/:id/cancel
router.post('/self-bill-invoices/:id/cancel', authenticate, fdOnly, async (req, res, next) => {
  try {
    const { reason, replaced_by } = req.body;

    const { data: invoice, error: fetchErr } = await supabase
      .from('self_bill_invoices')
      .select('id, invoice_number, status, sent_cc')
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .maybeSingle();
    if (fetchErr) throw fetchErr;
    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
    if (invoice.status === 'cancelled') return res.status(409).json({ error: 'Invoice is already cancelled' });

    const { error: updateErr } = await supabase
      .from('self_bill_invoices')
      .update({
        status:            'cancelled',
        cancelled_at:      new Date().toISOString(),
        cancelled_reason:  reason  || null,
        replaced_by:       replaced_by || null,
      })
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);
    if (updateErr) throw updateErr;

    if (invoice.sent_cc) {
      const fromEmail = process.env.RS_INSPECTION_FROM_EMAIL || 'reports@risksecured.co.uk';
      await sendEmail({
        to:   invoice.sent_cc,
        from: { email: fromEmail, name: 'DOB Live' },
        subject: `Invoice ${invoice.invoice_number} has been cancelled`,
        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#374151;">
          <p>Hi,</p>
          <p>Invoice <strong>${invoice.invoice_number}</strong> has been cancelled and replaced. Please disregard it.</p>
          ${reason ? `<p style="color:#6b7280;">Reason: ${reason}</p>` : ''}
          <p>A replacement invoice will be issued separately. If you have any questions please contact accounts.</p>
        </div>`,
      }).catch(e => console.error('[Invoice cancel] Email failed:', e.message));
    }

    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
