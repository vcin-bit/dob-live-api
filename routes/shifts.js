const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { checkBooking, tellIfEnded } = require('../services/readyToWork');
const { londonDate } = require('../lib/readiness');
const { stripFinancialFields, canWriteFinancialFields, dropFinancialWrites } = require('../lib/redact');
const { resolvePayRate } = require('../lib/resolvePayRate');
const { findApprovedLeave } = require('../lib/leave');

// An officer on approved holiday cannot be rostered. Returns the message to send back, or null.
async function leaveClash(companyId, officerId, startTime, endTime) {
  const leave = await findApprovedLeave(companyId, officerId, startTime, endTime);
  if (!leave) return null;
  const d = s => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const when = leave.start_date === leave.end_date ? `on ${d(leave.start_date)}` : `from ${d(leave.start_date)} to ${d(leave.end_date)}`;
  return `This officer is on approved holiday ${when}. Choose another officer, or cancel the leave on the Holiday page first.`;
}

// An officer cannot be rostered on two shifts at the same time, at another site or the same one.
// Shifts that only touch end to start (one finishes as the next begins) are fine.
// Returns the message to send back, or null.
async function shiftClash(companyId, officerId, siteId, startTime, endTime, ignoreShiftId) {
  if (!officerId || !startTime) return null;
  const end = endTime || new Date(new Date(startTime).getTime() + 12 * 60 * 60 * 1000).toISOString();
  let q = supabase.from('shifts')
    .select('id, site_id, start_time, end_time, site:sites(name)')
    .eq('company_id', companyId).eq('officer_id', officerId)
    .lt('start_time', end).gt('end_time', startTime)
    .order('start_time', { ascending: true }).limit(1);
  if (ignoreShiftId) q = q.neq('id', ignoreShiftId);
  const { data, error } = await q;
  if (error) throw error;
  const other = (data || [])[0];
  if (!other) return null;
  const t = iso => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
  const where = other.site_id === siteId ? 'this site' : (other.site?.name || 'another site');
  return `This officer is already on a shift at ${where}, ${t(other.start_time)} to ${t(other.end_time)}. An officer cannot be on two shifts at once. Choose another officer or change the times.`;
}

// GET /api/shifts
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { site_id, officer_id, status, from, to } = req.query;

    let query = supabase
      .from('shifts')
      .select(`*, officer:users!shifts_officer_id_fkey(id, first_name, last_name, employee_number), site:sites(id, name)`)
      .eq('company_id', req.user.company_id)
      .order('start_time', { ascending: false });

    if (site_id)   query = query.eq('site_id', site_id);
    if (status)    query = query.eq('status', status);
    if (from)      query = query.gte('start_time', from);
    if (to)        query = query.lte('start_time', to);

    if (req.user.role === 'OFFICER') {
      query = query.eq('officer_id', req.user.id);
    } else if (officer_id) {
      query = query.eq('officer_id', officer_id);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// ── Bank Holidays ────────────────────────────────────────────────────────────

// GET /api/shifts/bank-holidays
router.get('/bank-holidays', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('company_bank_holidays')
      .select('*')
      .eq('company_id', req.user.company_id)
      .order('holiday_date', { ascending: true });
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// POST /api/shifts/bank-holidays
router.post('/bank-holidays', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { holiday_date, holiday_name } = req.body;
    if (!holiday_date || !holiday_name) return res.status(400).json({ error: 'holiday_date and holiday_name required' });
    const { data, error } = await supabase
      .from('company_bank_holidays')
      .insert({ company_id: req.user.company_id, holiday_date, holiday_name })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// DELETE /api/shifts/bank-holidays/:id
router.delete('/bank-holidays/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { error } = await supabase
      .from('company_bank_holidays')
      .delete()
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

// GET /api/shifts/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('shifts')
      .select(`*, officer:users!shifts_officer_id_fkey(id, first_name, last_name, employee_number), site:sites(id, name)`)
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .single();
    if (error || !data) return res.status(404).json({ error: 'Shift not found' });
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// POST /api/shifts
router.post('/', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    // pay_rate from the client is ignored — always resolved server-side from officer_rates.
    // pattern_id is optional: if provided, its pay_rate is used as a fallback.
    const { site_id, officer_id, start_time, end_time, notes, shift_type, pattern_id } = req.body;
    // Charge rates and bank holiday figures are only accepted from roles that can see them.
    const { charge_rate, bh_hours, bh_pay_rate, bh_charge_rate } = canWriteFinancialFields(req.user) ? req.body : {};

    const clash = await leaveClash(req.user.company_id, officer_id, start_time, end_time)
      || await shiftClash(req.user.company_id, officer_id, site_id, start_time, end_time);
    if (clash) return res.status(409).json({ error: clash });
    // A new officer can't be given a shift until a director has signed them off.
    const readiness = await checkBooking(req.user.company_id, officer_id, start_time);
    if (readiness.block) return res.status(409).json({ error: readiness.block });

    // Resolve pay_rate from officer_rates. Fetch pattern rate as fallback if pattern_id given.
    let patternPayRate = null;
    if (pattern_id) {
      const { data: pat } = await supabase.from('shift_patterns').select('pay_rate').eq('id', pattern_id).eq('company_id', req.user.company_id).single();
      patternPayRate = pat?.pay_rate ?? null;
    }
    const { rate: resolvedPayRate, warning } = await resolvePayRate({
      companyId: req.user.company_id,
      officerId: officer_id,
      siteId: site_id,
      shiftStart: start_time,
      patternPayRate,
    });

    // Auto-fill bh_pay_rate from site's shift-pattern when bh_hours is set but bh_pay_rate not provided.
    // bh_pay_rate = pay_rate × (bank_hol_pay_mult - 1), so double-time (mult=2) gives 1× pay_rate as premium.
    let resolvedBhPayRate = bh_pay_rate || null;
    if (parseFloat(bh_hours) > 0 && !bh_pay_rate && resolvedPayRate != null) {
      const { data: pattern } = await supabase
        .from('shift_patterns')
        .select('bank_hol_pay_mult')
        .eq('site_id', site_id)
        .eq('company_id', req.user.company_id)
        .limit(1)
        .maybeSingle();
      const mult = parseFloat(pattern?.bank_hol_pay_mult) || 2;
      resolvedBhPayRate = parseFloat((Number(resolvedPayRate) * (mult - 1)).toFixed(2));
    }

    const { data, error } = await supabase
      .from('shifts')
      .insert({
        company_id: req.user.company_id,
        site_id, officer_id, start_time, end_time,
        pay_rate: resolvedPayRate,
        charge_rate: charge_rate || null,
        notes,
        shift_type: shift_type || 'regular',
        bh_hours: bh_hours || 0,
        bh_pay_rate: resolvedBhPayRate,
        bh_charge_rate: bh_charge_rate || null,
      })
      .select()
      .single();
    if (error) throw error;

    const response = { data: stripFinancialFields(data, req.user) };
    if (warning) response.warning = warning;
    res.status(201).json(response);
  } catch (err) { next(err); }
});

// PATCH /api/shifts/:id
router.patch('/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const allowed = ['site_id', 'officer_id', 'start_time', 'end_time', 'status', 'pay_rate', 'charge_rate', 'notes', 'checked_in_at', 'checked_out_at', 'shift_type', 'bh_hours', 'bh_pay_rate', 'bh_charge_rate', 'roster_locked'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    // A role that cannot see pay, charge and bank holiday figures is sent them blank, so anything
    // it sends back for them is dropped rather than saved over the real values.
    dropFinancialWrites(updates, req.user);

    // Block putting an officer on a shift that falls in their approved holiday, or that overlaps
    // another shift of theirs. Only checked when the officer or times actually change, so other
    // edits to a shift (including one that already overlaps) still save.
    if ('officer_id' in updates || 'start_time' in updates || 'end_time' in updates) {
      const { data: current, error: currentErr } = await supabase.from('shifts').select('officer_id, site_id, start_time, end_time, status')
        .eq('id', req.params.id).eq('company_id', req.user.company_id).single();
      // Without this read none of the checks below can run, so nothing is saved.
      if (currentErr) { if (currentErr.code === 'PGRST116') return res.status(404).json({ error: 'Shift not found' }); throw currentErr; }
      if (current) {
        const officerId = 'officer_id' in updates ? updates.officer_id : current.officer_id;
        const startTime = updates.start_time || current.start_time;
        const endTime   = 'end_time' in updates ? updates.end_time : current.end_time;
        const sameTime = (a, b) => (a && b ? new Date(a).getTime() === new Date(b).getTime() : a === b);
        const siteId    = updates.site_id || current.site_id;
        const timesChanged = officerId !== current.officer_id || !sameTime(startTime, current.start_time) || !sameTime(endTime, current.end_time);
        if (timesChanged) {
          const clash = await leaveClash(req.user.company_id, officerId, startTime, endTime)
            || await shiftClash(req.user.company_id, officerId, siteId, startTime, endTime, req.params.id);
          if (clash) return res.status(409).json({ error: clash });
        }
        // Moving a shift to someone else, or to another day, counts as giving them a shift.
        // A change of time on the same day doesn't, nor does anything on a shift being worked now.
        const newDay = current.status !== 'ACTIVE' && londonDate(startTime) !== londonDate(current.start_time);
        if (officerId && (officerId !== current.officer_id || newDay)) {
          const readiness = await checkBooking(req.user.company_id, officerId, startTime);
          if (readiness.block) return res.status(409).json({ error: readiness.block });
        }
      }
    }

    // Fetch existing shift when officer/site may be changing, pay_rate may need filling,
    // or bh_pay_rate needs auto-calculating from the site's shift pattern.
    const settingBhHours = 'bh_hours' in updates && parseFloat(updates.bh_hours) > 0 &&
                           (!('bh_pay_rate' in updates) || updates.bh_pay_rate == null);
    const needsExisting  = ('officer_id' in updates) || ('site_id' in updates) ||
                           ('pay_rate' in updates && updates.pay_rate == null) ||
                           settingBhHours;

    if (needsExisting) {
      const { data: existing, error: fetchErr } = await supabase
        .from('shifts')
        .select('site_id, start_time, roster_locked, officer_id, pay_rate')
        .eq('id', req.params.id)
        .eq('company_id', req.user.company_id)
        .single();
      if (fetchErr) throw fetchErr;
      if (!existing) return res.status(404).json({ error: 'Shift not found' });

      if (!existing.roster_locked) {
        const effectiveOfficerId = updates.officer_id ?? existing.officer_id;
        const effectiveSiteId    = updates.site_id    ?? existing.site_id;

        const officerChanged = 'officer_id' in updates && updates.officer_id !== existing.officer_id;
        const siteChanged    = 'site_id'    in updates && updates.site_id    !== existing.site_id;
        // pay_rate that would persist if we do nothing — null means the shift has no rate
        const pendingPayRate = ('pay_rate' in updates) ? updates.pay_rate : existing.pay_rate;
        const payRateMissing = pendingPayRate == null;

        // Re-resolve when officer or site genuinely changes, or when the shift has no pay_rate at all
        if ((officerChanged || siteChanged || payRateMissing) && effectiveOfficerId) {
          const { rate } = await resolvePayRate({
            companyId: req.user.company_id,
            officerId: effectiveOfficerId,
            siteId:    effectiveSiteId,
            shiftStart: updates.start_time || existing.start_time,
          });
          if (rate !== null) {
            // Known rate — use it; this is authoritative for officer/site changes
            updates.pay_rate = rate;
          } else if (!('pay_rate' in req.body)) {
            // No rate found and manager didn't type one — preserve existing DB value
            delete updates.pay_rate;
          }
          // else: no rate in officer_rates but manager explicitly typed a value — keep it
        }

        // Auto-fill bh_pay_rate = pay_rate × (bank_hol_pay_mult - 1) when bh_hours is set
        // and bh_pay_rate was not provided. Double-time (mult=2) gives 1× pay_rate as premium.
        if (settingBhHours) {
          const effectivePayRate = updates.pay_rate ?? existing.pay_rate;
          if (effectivePayRate != null) {
            const { data: pattern } = await supabase
              .from('shift_patterns')
              .select('bank_hol_pay_mult')
              .eq('site_id', effectiveSiteId)
              .eq('company_id', req.user.company_id)
              .limit(1)
              .maybeSingle();
            const mult = parseFloat(pattern?.bank_hol_pay_mult) || 2;
            updates.bh_pay_rate = parseFloat((Number(effectivePayRate) * (mult - 1)).toFixed(2));
          }
        }
      }
    }

    const { data, error } = await supabase
      .from('shifts')
      .update(updates)
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .select()
      .single();
    if (error) throw error;
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// POST /api/shifts/expire — auto-expire shifts past their end_time (called by cron)
router.post('/expire', async (req, res, next) => {
  try {
    const secret = req.headers['x-cron-secret'];
    if (secret !== process.env.CRON_SECRET && process.env.CRON_SECRET) {
      return res.status(401).json({ error: 'Unauthorised' });
    }
    const { data, error } = await supabase
      .from('shifts')
      .update({ status: 'COMPLETED', checked_out_at: new Date().toISOString() })
      .eq('status', 'ACTIVE')
      .lt('end_time', new Date().toISOString())
      .not('end_time', 'is', null)
      .not('checked_in_at', 'is', null)
      .is('checked_out_at', null)
      .select('id, officer_id, end_time, site_id, company_id');
    if (error) throw error;
    // Create auto off-duty log for each expired shift
    for (const s of (data || [])) {
      try {
        const { data: officer } = await supabase.from('users').select('first_name, last_name').eq('id', s.officer_id).single();
        const name = officer ? `${officer.first_name} ${officer.last_name}` : 'Unknown';
        await supabase.from('occurrence_logs').insert({
          company_id: s.company_id, site_id: s.site_id, shift_id: s.id,
          officer_id: s.officer_id, log_type: 'GENERAL',
          title: `${name} — Off Duty (Auto)`,
          description: `Shift auto-expired at scheduled end time.`,
          occurred_at: new Date().toISOString(),
          type_data: { shift_event: 'OFF_DUTY', auto_expired: true },
        });
      } catch {}
    }
    console.log(`Auto-expired ${data?.length || 0} shifts`);
    res.json({ expired: data?.length || 0, shifts: data });
  } catch (err) { next(err); }
});

// POST /api/shifts/start — officer starts an ad-hoc shift
router.post('/start', authenticate, async (req, res, next) => {
  try {
    const { site_id, lat, lng, end_time } = req.body;
    if (!site_id) return res.status(400).json({ error: 'site_id required' });

    // Check no active shift already
    const { data: existing } = await supabase
      .from('shifts')
      .select('id')
      .eq('officer_id', req.user.id)
      .eq('status', 'ACTIVE')
      .single();
    if (existing) return res.status(400).json({ error: 'You already have an active shift' });

    // This shift was never booked, so a new officer needs the same sign-off as for a booking.
    // If the check itself fails, the officer is let through: nobody is stopped by a fault.
    const readiness = await checkBooking(req.user.company_id, req.user.id, null)
      .catch(e => { console.error('[ready-to-work] check failed at sign-on:', e.message); return { block: null }; });
    // Someone already working for us is never stopped from signing on.
    if (readiness.block && !readiness.onlyEnded) return res.status(403).json({ error: 'You can\'t start a shift yet. Your checks are not finished. Please speak to your manager.' });

    const startTime = new Date().toISOString();
    const { rate: resolvedPayRate } = await resolvePayRate({
      companyId: req.user.company_id,
      officerId: req.user.id,
      siteId: site_id,
      shiftStart: startTime,
    });

    const { data, error } = await supabase
      .from('shifts')
      .insert({
        company_id: req.user.company_id,
        site_id,
        officer_id: req.user.id,
        start_time: startTime,
        pay_rate: resolvedPayRate,
        status: 'ACTIVE',
        checked_in_at: startTime,
        check_in_lat: lat || null,
        check_in_lng: lng || null,
        end_time: end_time || null,
      })
      .select('*, site:sites(id,name)')
      .single();
    if (error) throw error;
    // Create on-duty log
    try {
      await supabase.from('occurrence_logs').insert({
        company_id: req.user.company_id, site_id, shift_id: data.id,
        officer_id: req.user.id, log_type: 'GENERAL',
        title: `${req.user.first_name} ${req.user.last_name} — On Duty`,
        description: `Officer signed on duty at ${data.site?.name || 'site'}.`,
        occurred_at: new Date().toISOString(),
        type_data: { shift_event: 'ON_DUTY' },
      });
    } catch {}
    // Not waited for: signing on never depends on it.
    tellIfEnded(req.user.company_id, req.user.id).catch(e => console.error('[ready-to-work] directors not told:', e.message));
    res.status(201).json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// POST /api/shifts/:id/checkin — officer checks in to a scheduled shift
router.post('/:id/checkin', authenticate, async (req, res, next) => {
  try {
    const { lat, lng } = req.body;

    // Fetch shift and enforce check-in time window
    const { data: shift, error: fetchErr } = await supabase
      .from('shifts')
      .select('id, start_time, end_time, status, checked_in_at')
      .eq('id', req.params.id)
      .eq('officer_id', req.user.id)
      .single();
    if (fetchErr || !shift) return res.status(404).json({ error: 'Shift not found' });

    const now = new Date();
    const opensAt = new Date(new Date(shift.start_time).getTime() - 60 * 60 * 1000);
    const closesAt = shift.end_time
      ? new Date(shift.end_time)
      : new Date(new Date(shift.start_time).getTime() + 12 * 60 * 60 * 1000);

    if (now < opensAt) {
      const fmt = opensAt.toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short', timeZone: 'Europe/London' });
      return res.status(400).json({ error: 'check_in_window', message: `This shift can't be started yet. Check-in opens at ${fmt}.` });
    }
    if (now > closesAt) {
      return res.status(400).json({ error: 'check_in_window', message: 'This shift has ended and can no longer be started.' });
    }

    // An officer who signed off before the rostered finish signs back on to the same shift:
    // reopen it and keep the original check-in time and position.
    const resuming = shift.status === 'COMPLETED' && !!shift.checked_in_at;

    const { data, error } = await supabase
      .from('shifts')
      .update(resuming ? {
        status: 'ACTIVE',
        checked_out_at: null,
      } : {
        status: 'ACTIVE',
        checked_in_at: new Date().toISOString(),
        checked_out_at: null,
        check_in_lat: lat || null,
        check_in_lng: lng || null,
      })
      .eq('id', req.params.id)
      .eq('officer_id', req.user.id)
      .select('*, site:sites(id,name)')
      .single();
    if (error) throw error;
    // Create on-duty log
    try {
      await supabase.from('occurrence_logs').insert({
        company_id: req.user.company_id, site_id: data.site_id, shift_id: data.id,
        officer_id: req.user.id, log_type: 'GENERAL',
        title: `${req.user.first_name} ${req.user.last_name} — ${resuming ? 'Back On Duty' : 'On Duty'}`,
        description: resuming
          ? `Officer signed back on duty at ${data.site?.name || 'site'} after signing off before the rostered finish.`
          : `Officer signed on duty at ${data.site?.name || 'site'}.`,
        occurred_at: new Date().toISOString(),
        type_data: resuming ? { shift_event: 'ON_DUTY', resumed: true } : { shift_event: 'ON_DUTY' },
      });
    } catch {}
    // Not waited for: signing on never depends on it.
    tellIfEnded(req.user.company_id, req.user.id).catch(e => console.error('[ready-to-work] directors not told:', e.message));
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// POST /api/shifts/:id/checkout — officer checks out
router.post('/:id/checkout', authenticate, async (req, res, next) => {
  try {
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('shifts')
      .update({
        status: 'COMPLETED',
        checked_out_at: now,
      })
      .eq('id', req.params.id)
      .eq('officer_id', req.user.id)
      .select('*, site:sites(id,name)')
      .single();
    if (error) throw error;
    // Create off-duty log
    try {
      const hrs = data.checked_in_at ? ((new Date(now) - new Date(data.checked_in_at)) / 3600000).toFixed(1) : '?';
      await supabase.from('occurrence_logs').insert({
        company_id: req.user.company_id, site_id: data.site_id, shift_id: data.id,
        officer_id: req.user.id, log_type: 'GENERAL',
        title: `${req.user.first_name} ${req.user.last_name} — Off Duty`,
        description: `Officer signed off duty. Shift duration: ${hrs} hours.`,
        occurred_at: now,
        type_data: { shift_event: 'OFF_DUTY', duration_hours: hrs },
      });
    } catch {}
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// GET /api/shifts/previous — get the last completed shift at a site by a different officer (for handover)
router.get('/previous', authenticate, async (req, res, next) => {
  try {
    const { site_id } = req.query;
    if (!site_id) return res.status(400).json({ error: 'site_id required' });
    const { data, error } = await supabase
      .from('shifts')
      .select('*, officer:users!shifts_officer_id_fkey(id, first_name, last_name, employee_number), site:sites(id, name)')
      .eq('company_id', req.user.company_id)
      .eq('site_id', site_id)
      .eq('status', 'COMPLETED')
      .neq('officer_id', req.user.id)
      .not('checked_out_at', 'is', null)
      .order('checked_out_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

// DELETE /api/shifts/:id
router.delete('/:id', authenticate, requireRole('SUPER_ADMIN','COMPANY','OPS_MANAGER','FD'), async (req, res, next) => {
  try {
    const { error } = await supabase.from('shifts').delete()
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
