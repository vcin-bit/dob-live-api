// Ready to work: managers can see where each officer stands. Only a director can record
// anything, and nobody can record anything on their own file. Every change is logged.
const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { isOn, loadOne, loadAll, DIRECTOR_ROLES, nameOf } = require('../services/readyToWork');
const R = require('../lib/readiness');

const VIEW_ROLES = ['SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'];
const WORDING = { ticks: R.TICKS, sign_off: R.SIGN_OFF, full_pass: R.FULL_PASS, max_extension_weeks: R.MAX_EXTENSION_WEEKS };
const bad = (message, status = 400) => Object.assign(new Error(message), { status, plain: true });

// GET /api/readiness — one line per person, for the roster and the list of files
router.get('/', authenticate, requireRole(...VIEW_ROLES), async (req, res, next) => {
  try {
    if (!(await isOn(req.user.company_id))) return res.json({ enabled: false, data: [] });
    const people = await loadAll(req.user.company_id);
    res.json({ enabled: true, ticks: R.TICKS, data: people.map(p => ({ user_id: p.user.id, name: nameOf(p.user), ...R.statusOf(p) })) });
  } catch (err) { next(err); }
});

async function detail(req) {
  const companyId = req.user.company_id, userId = req.params.userId;
  const p = await loadOne(companyId, userId);
  if (!p) throw bad('Officer not found', 404);
  const { data: log, error } = await supabase.from('officer_readiness_log')
    .select('id, action, detail, created_at, actor:users!officer_readiness_log_actor_id_fkey(first_name, last_name)')
    .eq('user_id', userId).eq('company_id', companyId).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  const { sia_licence_ref, ...row } = p.row || {};
  return {
    enabled: true, ...WORDING, name: nameOf(p.user), record: row, status: R.statusOf(p),
    licence_complete: R.licenceComplete(p.user),
    can_edit: DIRECTOR_ROLES.includes(req.user.role) && req.user.id !== userId,
    log: log || [],
  };
}

router.get('/:userId', authenticate, requireRole(...VIEW_ROLES), async (req, res, next) => {
  try {
    if (!(await isOn(req.user.company_id))) return res.json({ enabled: false });
    res.json(await detail(req));
  } catch (err) { if (err.plain) return res.status(err.status).json({ error: err.message }); next(err); }
});

function pastDate(value, what) {
  const today = R.londonDate();
  if (!R.isDate(value) || value < '2020-01-01') throw bad(`Please enter the date for: ${what}.`);
  if (value > today) throw bad('The date can\'t be in the future.');
  return value;
}
function words(value, what, max) {
  const text = String(value || '').trim();
  if (!text) throw bad(`Please enter ${what}.`);
  if (text.length > max) throw bad(`Please keep ${what} under ${max} letters.`);
  return text;
}

// What each action changes, and the line it leaves in the log.
function changeFor(body, p, me) {
  const row = p.row || {}, status = R.statusOf(p), today = R.londonDate();
  const tick = R.TICKS.find(t => t.key === body.key);
  switch (body.action) {
    case 'tick': {
      if (!tick) throw bad('Unknown check.');
      if (tick.key === 'sia_licence') {
        if (!R.licenceComplete(p.user)) throw bad('Add their 16 digit SIA licence number and end date first.');
        if (status.licence_expired) throw bad('This SIA licence has ended.');
      }
      const on = pastDate(body.checked_on, tick.label), by = words(body.checked_by, 'who checked it', 80);
      return { updates: { [`${tick.key}_on`]: on, [`${tick.key}_by`]: by, ...(tick.key === 'sia_licence' ? { sia_licence_ref: R.licenceRef(p.user) } : {}) },
        detail: `${tick.label}: ${on}, by ${by}` };
    }
    case 'untick': {
      if (!tick) throw bad('Unknown check.');
      // The sign-off was given on the full set, so it goes too.
      return { updates: { [`${tick.key}_on`]: null, [`${tick.key}_by`]: null, ...(tick.key === 'sia_licence' ? { sia_licence_ref: null } : {}), signed_off_on: null, signed_off_by: null },
        detail: `${tick.label}: removed${row.signed_off_on ? ', and the sign-off with it' : ''}` };
    }
    case 'sign_off':
      if (body.confirm !== true) throw bad('Please tick the box to confirm.');
      if (status.missing.length) throw bad(`Still to do: ${status.missing.map(R.label).join('; ')}.`);
      return { updates: { signed_off_on: today, signed_off_by: me.id }, detail: R.SIGN_OFF };
    case 'undo_sign_off':
      return { updates: { signed_off_on: null, signed_off_by: null }, detail: 'Sign-off removed' };
    case 'full_pass': {
      if (body.confirm !== true) throw bad('Please tick the box to confirm.');
      if (status.missing.length) throw bad(`Still to do: ${status.missing.map(R.label).join('; ')}.`);
      const on = pastDate(body.passed_on, R.FULL_PASS);
      return { updates: { full_passed_on: on, full_passed_by: me.id }, detail: `${R.FULL_PASS}: ${on}` };
    }
    case 'undo_full_pass':
      return { updates: { full_passed_on: null, full_passed_by: null }, detail: `${R.FULL_PASS}: removed` };
    case 'extend': {
      const weeks = Number(body.weeks);
      if (row.extension_weeks) throw bad('They have already had their one extension.');
      if (!status.full_due_on) throw bad('They have not worked a shift yet, so there is no date to extend.');
      if (status.full_passed_on) throw bad('Full screening is already passed.');
      if (!Number.isInteger(weeks) || weeks < 1 || weeks > R.MAX_EXTENSION_WEEKS) throw bad(`Choose 1 to ${R.MAX_EXTENSION_WEEKS} weeks.`);
      if (body.chased !== true) throw bad('Please confirm the checks were chased in writing.');
      const reason = words(body.reason, 'the reason', 300);
      return { updates: { extension_weeks: weeks, extension_reason: reason, extended_on: today, extended_by: me.id }, onlyIfNull: 'extension_weeks',
        detail: `Extended by ${weeks} week${weeks > 1 ? 's' : ''}, chased in writing. Reason: ${reason}` };
    }
    default: throw bad('Unknown action.');
  }
}

router.post('/:userId', authenticate, requireRole(...DIRECTOR_ROLES), async (req, res, next) => {
  try {
    const companyId = req.user.company_id, userId = req.params.userId;
    if (userId === req.user.id) throw bad('You can\'t record checks on your own file. Another director must do it.', 403);
    if (!(await isOn(companyId))) throw bad('Ready to work is not switched on.');
    const p = await loadOne(companyId, userId);
    if (!p) throw bad('Officer not found', 404);
    const change = changeFor(req.body || {}, p, req.user);

    if (!p.row) {
      const { error } = await supabase.from('officer_readiness').insert({ user_id: userId, company_id: companyId });
      if (error && error.code !== '23505') throw error;
    }
    // Logged first: if the log can't be written, nothing changes.
    const { data: logged, error: logErr } = await supabase.from('officer_readiness_log')
      .insert({ user_id: userId, company_id: companyId, actor_id: req.user.id, action: req.body.action, detail: change.detail }).select('id').single();
    if (logErr) throw logErr;
    let q = supabase.from('officer_readiness').update({ ...change.updates, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('company_id', companyId);
    if (change.onlyIfNull) q = q.is(change.onlyIfNull, null);
    const { data, error } = await q.select('user_id');
    if (error) throw error;
    if (!data?.length) {
      await supabase.from('officer_readiness_log').delete().eq('id', logged.id);
      throw bad('Someone else has just changed this. Please look again.', 409);
    }
    res.json(await detail(req));
  } catch (err) { if (err.plain) return res.status(err.status).json({ error: err.message }); next(err); }
});

module.exports = router;
