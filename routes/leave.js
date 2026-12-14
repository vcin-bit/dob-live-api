const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { sendEmail } = require('../services/notifications');
const { getBalances, round2, todayStr } = require('../lib/leave');

// Service role key bypasses RLS — every query must filter by company_id.
// Who can see everyone's holiday and its cost, and who can authorise leave (directors and FD).
const viewRoles   = requireRole('SUPER_ADMIN', 'COMPANY', 'FD');
const decideRoles = requireRole('SUPER_ADMIN', 'COMPANY', 'FD');
const DECIDERS = ['SUPER_ADMIN', 'COMPANY', 'FD'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmtDate = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Returns the year asked for, or null to let getBalances pick the default year.
function parseYear(v) {
  const y = parseInt(v, 10);
  return Number.isInteger(y) && y >= 2020 && y <= 2100 ? y : null;
}
const notStartedMsg = startsOn => `Holiday booking starts on ${fmtDate(startsOn)}`;

// Validates a leave payload. Returns { error } or { value }.
function readLeaveBody(body) {
  const { start_date, end_date, hours, note } = body || {};
  if (!DATE_RE.test(start_date || '') || !DATE_RE.test(end_date || '')) return { error: 'A first day and last day are required' };
  if (end_date < start_date) return { error: 'The last day cannot be before the first day' };
  if (start_date.slice(0, 4) !== end_date.slice(0, 4)) return { error: 'Leave must start and end in the same holiday year. Book two requests if it runs over New Year.' };
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0 || h > 400) return { error: 'Hours of leave must be more than 0' };
  return { value: { start_date, end_date, hours: round2(h), note: note ? String(note).slice(0, 500) : null } };
}

async function hasOverlap(companyId, officerId, start, end, ignoreId) {
  let q = supabase.from('leave_requests').select('id')
    .eq('company_id', companyId).eq('officer_id', officerId)
    .in('status', ['pending', 'approved'])
    .lte('start_date', end).gte('end_date', start).limit(1);
  if (ignoreId) q = q.neq('id', ignoreId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).length > 0;
}

// ── OFFICER ──────────────────────────────────────────────────────────────────

// GET /api/leave/me — my holiday balance and my requests for a year
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const bal = await getBalances(req.user.company_id, parseYear(req.query.year), req.user.id);
    const { year, starts_on, started } = bal;
    const mine = bal.officers[0] || null;
    if (!mine) return res.json({ data: { eligible: false, year, starts_on, started } });
    const { data: requests, error } = await supabase.from('leave_requests')
      .select('id, start_date, end_date, hours, status, note, decision_note, created_at')
      .eq('company_id', req.user.company_id).eq('officer_id', req.user.id)
      .gte('start_date', `${year}-01-01`).lte('start_date', `${year}-12-31`)
      .order('start_date', { ascending: false });
    if (error) throw error;
    // An officer sees hours only — never the cost figures.
    const { owed_pay, owed_cost, owed_hours, holiday_rate, email, ...balance } = mine;
    res.json({ data: { eligible: true, year, starts_on, started, carry_expires: bal.carry_expires, balance, requests } });
  } catch (err) { next(err); }
});

// POST /api/leave — request leave for myself
router.post('/', authenticate, async (req, res, next) => {
  try {
    const parsed = readLeaveBody(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    if (v.start_date < todayStr()) return res.status(400).json({ error: 'Leave cannot be requested for a date in the past. Ask your manager to record it.' });

    const year = parseInt(v.start_date.slice(0, 4), 10);
    const { officers, starts_on, started } = await getBalances(req.user.company_id, year, req.user.id);
    const mine = officers[0];
    if (!mine) return res.status(403).json({ error: 'Holiday booking is for employed staff only' });
    if (!started || (starts_on && v.start_date < starts_on)) return res.status(400).json({ error: notStartedMsg(starts_on) });
    // Hours carried over from last year can only be used for leave that ends by 31 January.
    const usesCarry = v.end_date <= `${year}-01-31`;
    const available = mine.remaining_this_year_hours + (usesCarry ? mine.carry_left_hours : 0) - mine.pending_hours;
    if (v.hours > available + 0.001) return res.status(400).json({ error: `You have ${Math.max(0, available).toFixed(1)} hours of holiday available to request for those dates` });
    if (await hasOverlap(req.user.company_id, req.user.id, v.start_date, v.end_date)) return res.status(400).json({ error: 'You already have leave requested or booked on those dates' });

    const { data, error } = await supabase.from('leave_requests')
      .insert({ ...v, company_id: req.user.company_id, officer_id: req.user.id, status: 'pending', created_by: req.user.id })
      .select().single();
    if (error) throw error;

    // Tell whoever authorises leave. Never blocks the request.
    const { data: approvers } = await supabase.from('users').select('email')
      .eq('company_id', req.user.company_id).in('role', DECIDERS).eq('active', true);
    const name = `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim();
    for (const a of approvers || []) {
      if (!a.email) continue;
      sendEmail({
        to: a.email,
        subject: `Holiday request from ${name}`,
        html: `<p><strong>${esc(name)}</strong> has asked for <strong>${v.hours} hours</strong> of holiday, ${fmtDate(v.start_date)} to ${fmtDate(v.end_date)}.</p>${v.note ? `<p>Note: ${esc(v.note)}</p>` : ''}<p>Approve or decline it in DOB Live under Holiday.</p>`,
      });
    }
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// POST /api/leave/:id/cancel — an officer cancels their own request (pending, or approved and not yet started);
// a director or FD can cancel anyone's.
router.post('/:id/cancel', authenticate, async (req, res, next) => {
  try {
    const { data: row, error } = await supabase.from('leave_requests').select('*')
      .eq('id', req.params.id).eq('company_id', req.user.company_id).single();
    if (error || !row) return res.status(404).json({ error: 'Leave request not found' });
    const isDirector = DECIDERS.includes(req.user.role);
    if (!isDirector) {
      if (row.officer_id !== req.user.id) return res.status(403).json({ error: 'Insufficient permissions' });
      if (!(row.status === 'pending' || (row.status === 'approved' && row.start_date > todayStr()))) return res.status(400).json({ error: 'This leave can no longer be cancelled. Speak to your manager.' });
    }
    if (!['pending', 'approved'].includes(row.status)) return res.status(400).json({ error: 'This request is already closed' });
    const { data, error: upErr } = await supabase.from('leave_requests')
      .update({ status: 'cancelled', decided_by: req.user.id, decided_at: new Date().toISOString() })
      .eq('id', row.id).eq('company_id', req.user.company_id).select().single();
    if (upErr) throw upErr;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── DIRECTORS / FINANCE ──────────────────────────────────────────────────────

// GET /api/leave/admin — every employed officer's balance and cost, plus the year's requests
router.get('/admin', authenticate, viewRoles, async (req, res, next) => {
  try {
    const balances = await getBalances(req.user.company_id, parseYear(req.query.year));
    const year = balances.year;
    const { data: requests, error } = await supabase.from('leave_requests')
      .select('id, officer_id, start_date, end_date, hours, status, note, decision_note, decided_at, created_at, officer:users!leave_requests_officer_id_fkey(first_name, last_name)')
      .eq('company_id', req.user.company_id)
      .gte('start_date', `${year}-01-01`).lte('start_date', `${year}-12-31`)
      .order('start_date', { ascending: false });
    if (error) throw error;

    // Flag open leave that clashes with shifts already on the roster.
    const today = todayStr();
    const open = (requests || []).filter(r => ['pending', 'approved'].includes(r.status) && r.end_date >= today);
    const clashes = {};
    if (open.length > 0) {
      const from = open.reduce((m, r) => (r.start_date < m ? r.start_date : m), open[0].start_date);
      const to = open.reduce((m, r) => (r.end_date > m ? r.end_date : m), open[0].end_date);
      const { data: shifts, error: sErr } = await supabase.from('shifts')
        .select('officer_id, start_time')
        .eq('company_id', req.user.company_id)
        .in('officer_id', [...new Set(open.map(r => r.officer_id))])
        .gte('start_time', `${from}T00:00:00Z`).lte('start_time', `${to}T23:59:59Z`);
      if (sErr) throw sErr;
      for (const r of open) {
        clashes[r.id] = (shifts || []).filter(s => s.officer_id === r.officer_id && s.start_time.slice(0, 10) >= r.start_date && s.start_time.slice(0, 10) <= r.end_date).length;
      }
    }

    const { data: reminders, error: rErr } = await supabase.from('leave_reminders')
      .select('officer_id, kind, hours_left, sent_to, sent_at')
      .eq('company_id', req.user.company_id).eq('year', year).order('sent_at', { ascending: false });
    if (rErr) throw rErr;
    const nameById = Object.fromEntries(balances.officers.map(o => [o.officer_id, o.name]));

    const totals = balances.officers.reduce((t, o) => ({
      owed_hours: t.owed_hours + o.owed_hours, owed_pay: t.owed_pay + o.owed_pay, owed_cost: t.owed_cost + o.owed_cost,
    }), { owed_hours: 0, owed_pay: 0, owed_cost: 0 });

    res.json({
      data: {
        year, rates: balances.rates, on_cost_factor: balances.on_cost_factor,
        starts_on: balances.starts_on, started: balances.started, carry_expires: balances.carry_expires,
        reminders: (reminders || []).map(r => ({ ...r, officer_name: nameById[r.officer_id] || 'Unknown' })),
        can_decide: DECIDERS.includes(req.user.role),
        officers: balances.officers,
        totals: { owed_hours: round2(totals.owed_hours), owed_pay: round2(totals.owed_pay), owed_cost: round2(totals.owed_cost) },
        requests: (requests || []).map(r => ({ ...r, officer_name: r.officer ? `${r.officer.first_name || ''} ${r.officer.last_name || ''}`.trim() : 'Unknown', officer: undefined, rostered_shifts: clashes[r.id] || 0 })),
      },
    });
  } catch (err) { next(err); }
});

// POST /api/leave/:id/decide — approve or decline a pending request
router.post('/:id/decide', authenticate, decideRoles, async (req, res, next) => {
  try {
    const { status, note } = req.body || {};
    if (!['approved', 'declined'].includes(status)) return res.status(400).json({ error: 'status must be approved or declined' });
    const { data: row, error } = await supabase.from('leave_requests').select('*')
      .eq('id', req.params.id).eq('company_id', req.user.company_id).single();
    if (error || !row) return res.status(404).json({ error: 'Leave request not found' });
    if (row.status !== 'pending') return res.status(400).json({ error: 'This request has already been dealt with' });
    const { data, error: upErr } = await supabase.from('leave_requests')
      .update({ status, decision_note: note ? String(note).slice(0, 500) : null, decided_by: req.user.id, decided_at: new Date().toISOString() })
      .eq('id', row.id).eq('company_id', req.user.company_id).select().single();
    if (upErr) throw upErr;

    const { data: officer } = await supabase.from('users').select('email, first_name').eq('id', row.officer_id).eq('company_id', req.user.company_id).single();
    if (officer?.email) {
      sendEmail({
        to: officer.email,
        subject: `Your holiday request has been ${status}`,
        html: `<p>Hi ${esc(officer.first_name || '')},</p><p>Your request for <strong>${row.hours} hours</strong> of holiday, ${fmtDate(row.start_date)} to ${fmtDate(row.end_date)}, has been <strong>${status}</strong>.</p>${note ? `<p>Note: ${esc(note)}</p>` : ''}`,
      });
    }
    res.json({ data });
  } catch (err) { next(err); }
});

// POST /api/leave/admin/record — record leave on an officer's behalf (already approved).
// Used for leave taken before the system existed, or agreed in person.
router.post('/admin/record', authenticate, decideRoles, async (req, res, next) => {
  try {
    const parsed = readLeaveBody(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    const officerId = req.body.officer_id;
    const { data: hr } = await supabase.from('officer_hr').select('user_id, employment_status')
      .eq('company_id', req.user.company_id).eq('user_id', officerId).single();
    if (!hr || hr.employment_status !== 'employed') return res.status(400).json({ error: 'Leave can only be recorded for an employed officer' });
    const { data: co } = await supabase.from('companies').select('leave_start_date').eq('id', req.user.company_id).single();
    if (co?.leave_start_date && v.start_date < co.leave_start_date) return res.status(400).json({ error: `Holiday is only counted from ${fmtDate(co.leave_start_date)}, so earlier leave is not recorded` });
    if (await hasOverlap(req.user.company_id, officerId, v.start_date, v.end_date)) return res.status(400).json({ error: 'This officer already has leave requested or booked on those dates' });
    const { data, error } = await supabase.from('leave_requests')
      .insert({ ...v, company_id: req.user.company_id, officer_id: officerId, status: 'approved', created_by: req.user.id, decided_by: req.user.id, decided_at: new Date().toISOString() })
      .select().single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// PUT /api/leave/admin/officer/:id — set an officer's contracted weekly hours (blank = hours vary)
router.put('/admin/officer/:id', authenticate, decideRoles, async (req, res, next) => {
  try {
    const raw = req.body?.contracted_weekly_hours;
    const hours = raw === null || raw === '' || raw === undefined ? null : Number(raw);
    if (hours !== null && (!Number.isFinite(hours) || hours <= 0 || hours > 60)) return res.status(400).json({ error: 'Contracted hours must be between 1 and 60, or blank if hours vary' });
    const { data, error } = await supabase.from('officer_hr')
      .update({ contracted_weekly_hours: hours, updated_at: new Date().toISOString() })
      .eq('company_id', req.user.company_id).eq('user_id', req.params.id).eq('employment_status', 'employed')
      .select('user_id, contracted_weekly_hours').single();
    if (error || !data) return res.status(404).json({ error: 'Employed officer not found' });
    res.json({ data });
  } catch (err) { next(err); }
});

module.exports = router;
