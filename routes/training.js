// Training records. Managers see everyone, officers see only their own. Only a director can
// change anything, never on their own file, and every change is logged. Nothing here can stop
// anyone signing on, doing a safety check or pressing SOS.
const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const T = require('../lib/training');

const VIEW_ROLES = ['SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'];
const EDIT_ROLES = ['FD'];
const PEOPLE_ROLES = ['OFFICER', 'OPS_MANAGER'];
const PAGE = 1000;
const RECORD = 'id, user_id, course, completed_on, ends_on, provider, seen_by, seen_at, can_do_on, can_do_by, cancelled_at, cancelled_by';

const bad = (message, status = 400) => Object.assign(new Error(message), { status, plain: true });
const must = ({ data, error }) => { if (error) throw error; return data; };
const nameOf = u => `${u?.first_name || ''} ${u?.last_name || ''}`.trim();
const nice = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// The tables are missing until the migration has run: that means off, not a fault.
const notThere = err => ['42P01', 'PGRST205', '42703'].includes(err.code);
const handle = fn => async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store'); await fn(req, res); }
  catch (err) {
    if (err.plain) return res.status(err.status).json({ error: err.message });
    if (req.method === 'GET' && notThere(err)) return res.json({ enabled: false });
    next(err);
  }
};

async function withNames(records, companyId) {
  const ids = [...new Set(records.flatMap(r => [r.seen_by, r.can_do_by, r.cancelled_by]).filter(Boolean))];
  const people = ids.length ? must(await supabase.from('users').select('id, first_name, last_name').eq('company_id', companyId).in('id', ids)) : [];
  const names = Object.fromEntries(people.map(u => [u.id, nameOf(u)]));
  return records.map(({ seen_by, can_do_by, cancelled_by, user_id, ...r }) => ({
    ...r, label: T.courseOf(r.course)?.label || r.course,
    seen_by_name: names[seen_by] || '', can_do_by_name: names[can_do_by] || '', cancelled_by_name: names[cancelled_by] || '',
  }));
}
const recordsFor = async (companyId, userId) => must(await supabase.from('officer_training').select(RECORD)
  .eq('company_id', companyId).eq('user_id', userId).order('completed_on', { ascending: false }));

// GET /api/training/me: a person's own records
router.get('/me', authenticate, handle(async (req, res) => {
  const { id, company_id: companyId } = req.user;
  const records = (await recordsFor(companyId, id)).filter(r => !r.cancelled_at);
  const states = Object.fromEntries(T.standing(records).map(s => [`${s.course} ${s.completed_on}`, s.state]));
  const named = await withNames(records, companyId);
  res.json({
    enabled: true, privacy: T.PRIVACY,
    data: named.map(({ cancelled_at, cancelled_by_name, ...r }) => ({ ...r, state: states[`${r.course} ${r.completed_on}`] || 'older' })),
  });
}));

// GET /api/training: the managers' grid
router.get('/', authenticate, requireRole(...VIEW_ROLES), handle(async (req, res) => {
  const companyId = req.user.company_id;
  const people = must(await supabase.from('users').select('id, first_name, last_name').eq('company_id', companyId)
    .eq('active', true).in('role', PEOPLE_ROLES).order('last_name').order('first_name'));
  const byPerson = {};
  for (let from = 0; ; from += PAGE) {
    const rows = must(await supabase.from('officer_training').select('id, user_id, course, completed_on, ends_on, can_do_on')
      .eq('company_id', companyId).is('cancelled_at', null).order('id').range(from, from + PAGE - 1));
    for (const r of rows) (byPerson[r.user_id] ||= []).push(r);
    if (rows.length < PAGE) break;
  }
  res.json({ enabled: true, courses: T.COURSES, warn_days: T.WARN_DAYS, data: people.map(p => ({ user_id: p.id, name: nameOf(p), courses: T.standing(byPerson[p.id] || []) })) });
}));

async function personFor(req) {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) throw bad('Person not found', 404);
  const user = must(await supabase.from('users').select('id, first_name, last_name, phone, active, left_on')
    .eq('id', req.params.userId).eq('company_id', req.user.company_id).maybeSingle());
  if (!user) throw bad('Person not found', 404);
  return user;
}
async function detail(req, user) {
  const companyId = req.user.company_id;
  const records = await recordsFor(companyId, user.id);
  const log = must(await supabase.from('officer_training_log')
    .select('id, action, detail, created_at, actor:users!officer_training_log_actor_id_fkey(first_name, last_name)')
    .eq('user_id', user.id).eq('company_id', companyId).order('created_at', { ascending: false }).limit(200));
  const own = T.samePerson(req.user, user);
  return {
    enabled: true, courses: T.COURSES, warn_days: T.WARN_DAYS, keep_years: T.KEEP_YEARS,
    name: nameOf(user), active: user.active !== false, left_on: user.left_on, can_clear: T.canClear(user, records) && records.length > 0,
    can_edit: EDIT_ROLES.includes(req.user.role) && !own, own_file: own,
    standing: T.standing(records), records: await withNames(records, companyId), log,
  };
}

// GET /api/training/:userId: one person, for managers
router.get('/:userId', authenticate, requireRole(...VIEW_ROLES), handle(async (req, res) => {
  res.json(await detail(req, await personFor(req)));
}));

function pastDate(value, what) {
  if (!T.isDate(value) || value < '1990-01-01') throw bad(`Please enter ${what}.`);
  if (value > T.londonDate()) throw bad('The date can\'t be in the future.');
  return value;
}

// What each action saves, and the line it leaves in the log.
function changeFor(body, user, records, me) {
  const now = new Date().toISOString();
  if (body.action === 'add') {
    const course = T.courseOf(body.course);
    if (!course) throw bad('Please choose a course from the list.');
    const completed_on = pastDate(body.completed_on, 'the date they passed');
    const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
    if (!provider) throw bad('Please enter who trained them.');
    if (provider.length > 80) throw bad('Please keep who trained them under 80 letters.');
    const latest = T.latestEnd(course, completed_on);
    const ends_on = body.ends_on || latest;
    if (ends_on && !T.isDate(ends_on)) throw bad('Please check the end date.');
    if (ends_on && ends_on < completed_on) throw bad('The end date is before the date they passed.');
    if (latest && ends_on > latest) throw bad(`${course.label} lasts ${course.months} months at most, so it ends by ${nice(latest)}.`);
    if (records.some(r => !r.cancelled_at && r.course === course.key && r.completed_on === completed_on)) throw bad('That course and date is already recorded.', 409);
    return {
      insert: { company_id: me.company_id, user_id: user.id, course: course.key, completed_on, ends_on, provider, seen_by: me.id, seen_at: now },
      detail: `${course.label}: passed ${nice(completed_on)}, ${ends_on ? `ends ${nice(ends_on)}` : 'no end date'}, trained by ${provider}`,
    };
  }
  if (body.action === 'can_do' || body.action === 'cancel') {
    const record = records.find(r => r.id === body.id);
    if (!record || record.cancelled_at) throw bad('That record has changed. Please look again.', 409);
    const what = `${T.courseOf(record.course)?.label || record.course}, passed ${nice(record.completed_on)}`;
    if (body.action === 'cancel') return { id: record.id, update: { cancelled_at: now, cancelled_by: me.id }, detail: `${what}: marked as a mistake` };
    if (body.confirm !== true) throw bad('Please tick the box to confirm you checked them yourself.');
    if (record.can_do_on) throw bad('This is already signed.', 409);
    const can_do_on = pastDate(body.can_do_on, 'the date you checked them');
    if (can_do_on < record.completed_on) throw bad('That is before they passed the course.');
    return { id: record.id, onlyIfNull: 'can_do_on', update: { can_do_on, can_do_by: me.id }, detail: `${what}: checked they can do it on ${nice(can_do_on)}` };
  }
  if (body.action === 'left') {
    if (user.active !== false) throw bad('Make them inactive first.');
    const left_on = pastDate(body.left_on, 'the date they left');
    const newest = records.filter(r => !r.cancelled_at).flatMap(r => [r.completed_on, r.can_do_on]).filter(Boolean).sort().pop();
    if (newest && left_on < newest) throw bad(`That is before their newest training date, ${nice(newest)}. Please check the date.`);
    return { left_on, detail: `Left on ${nice(left_on)}` };
  }
  throw bad('Unknown action.');
}

// POST /api/training/:userId: directors only
router.post('/:userId', authenticate, requireRole(...EDIT_ROLES), handle(async (req, res) => {
  const me = req.user, body = req.body || {}, companyId = me.company_id;
  const user = await personFor(req);
  if (T.samePerson(me, user)) throw bad('You can\'t change your own training record. Another director must do it.', 403);

  if (body.action === 'clear') {
    if (body.confirm !== true) throw bad('Please confirm first.');
    if (!T.canClear(user, await recordsFor(companyId, user.id))) throw bad(`Records are kept for ${T.KEEP_YEARS} years after someone leaves, and for ${T.KEEP_YEARS} years after they were last changed.`);
    must(await supabase.rpc('clear_training_records', { p_company: companyId, p_user: user.id, p_actor: me.id, p_years: T.KEEP_YEARS }));
    return res.json(await detail(req, user));
  }

  const change = changeFor(body, user, await recordsFor(companyId, user.id), me);
  // Logged first: if the log can't be written, nothing changes.
  const logged = must(await supabase.from('officer_training_log')
    .insert({ company_id: companyId, user_id: user.id, actor_id: me.id, action: body.action, detail: change.detail }).select('id').single());
  let result;
  if (change.insert) result = await supabase.from('officer_training').insert(change.insert).select('id');
  else if (change.left_on) result = await supabase.from('users').update({ left_on: change.left_on }).eq('id', user.id).eq('company_id', companyId).eq('active', false).select('id');
  else {
    let q = supabase.from('officer_training').update(change.update).eq('id', change.id).eq('company_id', companyId).eq('user_id', user.id).is('cancelled_at', null);
    if (change.onlyIfNull) q = q.is(change.onlyIfNull, null);
    result = await q.select('id');
  }
  if (result.error || !result.data?.length) {
    must(await supabase.from('officer_training_log').delete().eq('id', logged.id));
    if (result.error && result.error.code !== '23505') throw result.error;
    throw bad('Someone else has just changed this. Please look again.', 409);
  }
  res.json(await detail(req, change.left_on ? { ...user, left_on: change.left_on } : user));
}));

module.exports = router;
