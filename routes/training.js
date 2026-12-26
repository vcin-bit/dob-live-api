// Training records, SIA licence qualifications and site inductions. Managers see everyone,
// officers see only their own. Directors can add and sign, and so can an operations manager who
// has been given the training right; never on their own file. Officers sign their own part from
// their own login. Every change is logged. Nothing here can stop anyone being booked, signing
// on, doing a safety check or pressing SOS.
const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const T = require('../lib/training');

const VIEW_ROLES = ['SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'];
const PEOPLE_ROLES = ['OFFICER', 'OPS_MANAGER'];
const PAGE = 1000;
const LOOK_AHEAD_DAYS = 60;   // sites someone is booked at this far ahead count as theirs
const RECORD = 'id, user_id, course, site_id, completed_on, ends_on, provider, seen_by, seen_at, can_do_on, can_do_by, needs_trainee, trainee_signed_at, trainee_last_signed_at, covered, covered_last, redo_at, redo_by, cancelled_at, cancelled_by';
const PERSON = 'id, first_name, last_name, phone, active, left_on, sia_licence_type, sia_expiry_date, sia_licence_type_2, sia_expiry_date_2';

const isDirector = u => u.role === 'FD';
const canEdit = u => isDirector(u) || (u.role === 'OPS_MANAGER' && (u.permissions || []).includes('training'));

const bad = (message, status = 400) => Object.assign(new Error(message), { status, plain: true });
const must = ({ data, error }) => { if (error) throw error; return data; };
const nameOf = u => `${u?.first_name || ''} ${u?.last_name || ''}`.trim();
const nice = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const isId = v => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);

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
async function everyPage(query) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const rows = must(await query().order('id').range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

const recordsFor = async (companyId, userId) => must(await supabase.from('officer_training').select(RECORD)
  .eq('company_id', companyId).eq('user_id', userId).order('completed_on', { ascending: false }).order('seen_at', { ascending: false }));

// Every site, and whether it has the two documents an induction leans on.
async function loadSites(companyId) {
  const [sites, instructions, risks] = await Promise.all([
    supabase.from('sites').select('id, name').eq('company_id', companyId).order('name').then(must),
    supabase.from('site_assignment_instructions').select('site_id').eq('company_id', companyId).eq('status', 'published').then(must),
    supabase.from('risk_assessments').select('site_id').eq('company_id', companyId).eq('status', 'approved')
      .or(`expiry_date.is.null,expiry_date.gte.${T.londonDate()}`).then(must),
  ]);
  const has = rows => new Set(rows.map(r => r.site_id));
  const withInstructions = has(instructions), withRisk = has(risks);
  return sites.map(s => ({ ...s, instructions: withInstructions.has(s.id), risk: withRisk.has(s.id) }));
}

// Who works where: { person: { site: { last, next } } }, from the induction gap back to 60 days on.
async function loadWork(companyId, userId) {
  const today = T.londonDate(), out = {};
  const rows = await everyPage(() => {
    const q = supabase.from('shifts').select('id, officer_id, site_id, start_time').eq('company_id', companyId).not('officer_id', 'is', null)
      .gte('start_time', `${T.addMonths(today, -T.AWAY_MONTHS)}T00:00:00Z`).lte('start_time', `${T.addDays(today, LOOK_AHEAD_DAYS)}T23:59:59Z`);
    return userId ? q.eq('officer_id', userId) : q;
  });
  const now = new Date().toISOString();
  for (const s of rows) {
    const w = ((out[s.officer_id] ||= {})[s.site_id] ||= { last: null, next: null });
    const day = T.londonDate(s.start_time), past = new Date(s.start_time).toISOString() <= now;
    if (past && (!w.last || day > w.last)) w.last = day;
    if (!past && (!w.next || day < w.next)) w.next = day;
  }
  return out;
}
const sitesFor = (records, work = {}, sites) => sites
  .filter(s => work[s.id] || records.some(r => !r.cancelled_at && r.site_id === s.id))
  .map(s => T.siteStanding(records, s, work[s.id]));

async function dressed(records, companyId, sites) {
  const ids = [...new Set(records.flatMap(r => [r.seen_by, r.can_do_by, r.cancelled_by, r.redo_by]).filter(Boolean))];
  const people = ids.length ? must(await supabase.from('users').select('id, first_name, last_name').eq('company_id', companyId).in('id', ids)) : [];
  const names = Object.fromEntries(people.map(u => [u.id, nameOf(u)]));
  const siteNames = Object.fromEntries(sites.map(s => [s.id, s.name]));
  return records.map(({ seen_by, can_do_by, cancelled_by, redo_by, user_id, ...r }) => ({
    ...r, label: labelOf(r, siteNames), group: T.courseOf(r.course)?.group || 'training',
    seen_by_name: names[seen_by] || '', can_do_by_name: names[can_do_by] || '', cancelled_by_name: names[cancelled_by] || '', redo_by_name: names[redo_by] || '',
  }));
}
const labelOf = (r, siteNames) => `${T.courseOf(r.course)?.label || r.course}${r.site_id ? `: ${siteNames[r.site_id] || 'site'}` : ''}`;

// What the officer still has to sign on a record, if anything.
function toSign(r) {
  if (r.cancelled_at || r.redo_at || !r.needs_trainee) return null;
  if (!r.trainee_signed_at) return { step: 'first', lines: r.covered };
  if (r.course === 'site_induction' && r.can_do_on && !r.trainee_last_signed_at) return { step: 'last', lines: r.covered_last };
  return null;
}

// ── A person's own list, and their own signature ────────────────────────────
async function mine(user) {
  const { id, company_id: companyId } = user;
  const records = (await recordsFor(companyId, id)).filter(r => !r.cancelled_at);
  const sites = await loadSites(companyId);
  const states = {};
  for (const s of T.standing(records)) states[s.record_id] = s.state;
  for (const s of sites) { const st = T.siteStanding(records, s); if (st.record_id) states[st.record_id] = st.state; }
  const named = await dressed(records, companyId, sites);
  return {
    enabled: true, privacy: T.PRIVACY,
    data: named.map(({ cancelled_at, cancelled_by_name, redo_by_name, covered, covered_last, ...r }, i) => ({
      ...r, state: r.group === 'licence' ? 'held' : states[r.id] || 'older', to_sign: toSign(records[i]),
    })),
  };
}
router.get('/me', authenticate, handle(async (req, res) => { res.json(await mine(req.user)); }));

// POST /api/training/me/:id/sign: only their own record, only from their own login
router.post('/me/:id/sign', authenticate, handle(async (req, res) => {
  const me = req.user, body = req.body || {};
  if (!isId(req.params.id)) throw bad('That record has changed. Please look again.', 409);
  if (body.confirm !== true) throw bad('Please tick the box to confirm.');
  const records = await recordsFor(me.company_id, me.id);
  const record = records.find(r => r.id === req.params.id), due = record && toSign(record);
  if (!due || due.step !== body.step) throw bad('That record has changed. Please look again.', 409);
  const sites = await loadSites(me.company_id);
  const what = labelOf(record, Object.fromEntries(sites.map(s => [s.id, s.name])));
  const field = due.step === 'first' ? 'trainee_signed_at' : 'trainee_last_signed_at';
  await save(me, me.id, 'officer_signed', `${what}: signed by the officer${due.step === 'last' ? ', last step' : ''}`, () => supabase.from('officer_training')
    .update({ [field]: new Date().toISOString() }).eq('id', record.id).eq('company_id', me.company_id).eq('user_id', me.id)
    .is(field, null).is('cancelled_at', null).is('redo_at', null).select('id'));
  res.json(await mine(me));
}));

// ── The managers' grid ──────────────────────────────────────────────────────
router.get('/', authenticate, requireRole(...VIEW_ROLES), handle(async (req, res) => {
  const companyId = req.user.company_id;
  const [people, records, sites, work] = await Promise.all([
    supabase.from('users').select(PERSON).eq('company_id', companyId).eq('active', true).in('role', PEOPLE_ROLES).order('last_name').order('first_name').then(must),
    everyPage(() => supabase.from('officer_training').select(RECORD).eq('company_id', companyId).is('cancelled_at', null)),
    loadSites(companyId), loadWork(companyId),
  ]);
  const byPerson = {};
  for (const r of records) (byPerson[r.user_id] ||= []).push(r);
  const data = people.map(p => {
    const own = byPerson[p.id] || [];
    return { user_id: p.id, name: nameOf(p), courses: T.standing(own), licences: T.licenceStanding(own, p), sites: sitesFor(own, work[p.id], sites) };
  });
  const used = new Set(data.flatMap(p => p.sites.map(s => s.site_id)));
  res.json({
    enabled: true, courses: T.COURSES.filter(c => c.group === 'training'), warn_days: T.WARN_DAYS, away_months: T.AWAY_MONTHS,
    sites: sites.filter(s => used.has(s.id)).map(s => ({ id: s.id, name: s.name, waiting: T.siteGaps(s).map(k => T.NEED_NAMES[k]) })), data,
  });
}));

// ── One person, for managers ────────────────────────────────────────────────
async function personFor(req) {
  if (!isId(req.params.userId)) throw bad('Person not found', 404);
  const user = must(await supabase.from('users').select(PERSON).eq('id', req.params.userId).eq('company_id', req.user.company_id).maybeSingle());
  if (!user) throw bad('Person not found', 404);
  return user;
}
async function detail(req, user) {
  const companyId = req.user.company_id;
  const [records, sites, work, log] = await Promise.all([
    recordsFor(companyId, user.id), loadSites(companyId), loadWork(companyId, user.id),
    supabase.from('officer_training_log').select('id, action, detail, created_at, actor:users!officer_training_log_actor_id_fkey(first_name, last_name)')
      .eq('user_id', user.id).eq('company_id', companyId).order('created_at', { ascending: false }).limit(200).then(must),
  ]);
  const own = T.samePerson(req.user, user), today = T.londonDate();
  const byId = Object.fromEntries(sites.map(s => [s.id, s]));
  return {
    enabled: true, courses: T.COURSES, warn_days: T.WARN_DAYS, keep_years: T.KEEP_YEARS, away_months: T.AWAY_MONTHS,
    name: nameOf(user), active: user.active !== false, left_on: user.left_on, can_clear: isDirector(req.user) && !own && T.canClear(user, records) && records.length > 0,
    can_edit: canEdit(req.user) && !own, director: isDirector(req.user) && !own, own_file: own,
    standing: T.standing(records), licences: T.licenceStanding(records, user), site_standing: sitesFor(records, work[user.id], sites),
    sites: sites.map(s => ({ id: s.id, name: s.name, lines: T.firstLines(s), waiting: T.siteGaps(s).map(k => T.NEED_NAMES[k]) })),
    records: (await dressed(records, companyId, sites)).map((r, i) => ({
      ...r, waiting_for_officer: !!toSign(records[i]),
      site_waiting: r.site_id && byId[r.site_id] ? T.siteGaps(byId[r.site_id]).map(k => T.NEED_NAMES[k]) : [],
      // The last step of a site induction: never on the first day, and only once the papers exist.
      last_lines: r.course === 'site_induction' && !r.can_do_on && !r.redo_at && !r.cancelled_at && r.trainee_signed_at && r.completed_on < today && !T.siteGaps(byId[r.site_id]).length ? T.lastLines(r) : null,
    })),
    log,
  };
}
router.get('/:userId', authenticate, requireRole(...VIEW_ROLES), handle(async (req, res) => {
  res.json(await detail(req, await personFor(req)));
}));

function pastDate(value, what) {
  if (!T.isDate(value) || value < '1990-01-01') throw bad(`Please enter ${what}.`);
  if (value > T.londonDate()) throw bad('The date can\'t be in the future.');
  return value;
}

// What each action saves, and the line it leaves in the log.
async function changeFor(body, user, records, me) {
  const now = new Date().toISOString(), today = T.londonDate();
  if (body.action === 'add') {
    const course = T.courseOf(body.course);
    if (!course) throw bad('Please choose a course from the list.');
    let site = null;
    if (course.group === 'site') {
      site = (await loadSites(me.company_id)).find(s => s.id === body.site_id);
      if (!site) throw bad('Please choose the site.');
    }
    if (course.both && body.confirm !== true) throw bad('Please tick the box to confirm.');
    // Signed by both people on the day, so it is always today and never backdated.
    const completed_on = course.both ? today : pastDate(body.completed_on, 'the date they passed');
    const provider = typeof body.provider === 'string' ? body.provider.trim() : '';
    if (!provider) throw bad('Please enter who trained them.');
    if (provider.length > 80) throw bad('Please keep who trained them under 80 letters.');
    const latest = T.latestEnd(course, completed_on);
    const ends_on = course.both ? null : body.ends_on || latest;
    if (ends_on && !T.isDate(ends_on)) throw bad('Please check the end date.');
    if (ends_on && ends_on < completed_on) throw bad('The end date is before the date they passed.');
    if (latest && ends_on > latest) throw bad(`${course.label} lasts ${course.months} months at most, so it ends by ${nice(latest)}.`);
    if (records.some(r => !r.cancelled_at && !r.redo_at && r.course === course.key && r.site_id === (site?.id || null) && r.completed_on === completed_on)) throw bad('That is already recorded for that date.', 409);
    const label = `${course.label}${site ? `: ${site.name}` : ''}`;
    return {
      insert: { company_id: me.company_id, user_id: user.id, course: course.key, site_id: site?.id || null, completed_on, ends_on, provider, seen_by: me.id, seen_at: now, needs_trainee: course.both, covered: site ? T.firstLines(site) : [] },
      detail: course.both ? `${label}: signed by the manager on ${nice(completed_on)}, trained by ${provider}`
        : `${label}: passed ${nice(completed_on)}, ${ends_on ? `ends ${nice(ends_on)}` : 'no end date'}, trained by ${provider}`,
    };
  }
  if (['can_do', 'cancel', 'redo'].includes(body.action)) {
    const record = records.find(r => r.id === body.id);
    if (!record || record.cancelled_at) throw bad('That record has changed. Please look again.', 409);
    const course = T.courseOf(record.course);
    const site = record.site_id ? (await loadSites(me.company_id)).find(s => s.id === record.site_id) : null;
    const what = `${course?.label || record.course}${site ? `: ${site.name}` : ''}, ${nice(record.completed_on)}`;
    if (body.action === 'cancel') return { id: record.id, update: { cancelled_at: now, cancelled_by: me.id }, detail: `${what}: marked as a mistake` };
    if (body.action === 'redo') {
      if (!site) throw bad('Only a site induction can be done again this way.');
      if (record.redo_at) throw bad('This is already marked.', 409);
      return { id: record.id, onlyIfNull: 'redo_at', update: { redo_at: now, redo_by: me.id }, detail: `${what}: needs doing again` };
    }
    if (course?.group === 'licence') throw bad('This one doesn\'t need that signature.');
    if (body.confirm !== true) throw bad('Please tick the box to confirm you checked them yourself.');
    if (record.can_do_on) throw bad('This is already signed.', 409);
    if (record.redo_at) throw bad('This needs doing again first.', 409);
    if (record.needs_trainee && !record.trainee_signed_at) throw bad('The officer needs to sign their part first.');
    if (site) {
      const gaps = T.siteGaps(site);
      if (gaps.length) throw bad(`${gaps.map(k => T.NEED_NAMES[k]).join('. ')}. The induction can't be finished until it is there.`);
      if (record.completed_on >= today) throw bad('The last step can\'t be signed on the first day.');
      return { id: record.id, onlyIfNull: 'can_do_on', update: { can_do_on: today, can_do_by: me.id, covered_last: T.lastLines(record) }, detail: `${what}: last step signed by the manager` };
    }
    const can_do_on = pastDate(body.can_do_on, 'the date you checked them');
    if (can_do_on < record.completed_on) throw bad('That is before they passed the course.');
    return { id: record.id, onlyIfNull: 'can_do_on', update: { can_do_on, can_do_by: me.id }, detail: `${what}: checked they can do it on ${nice(can_do_on)}` };
  }
  if (body.action === 'left') {
    if (!isDirector(me)) throw bad('Only a director can do this.', 403);
    if (user.active !== false) throw bad('Make them inactive first.');
    const left_on = pastDate(body.left_on, 'the date they left');
    const newest = records.filter(r => !r.cancelled_at).flatMap(r => [r.completed_on, r.can_do_on]).filter(Boolean).sort().pop();
    if (newest && left_on < newest) throw bad(`That is before their newest training date, ${nice(newest)}. Please check the date.`);
    return { left_on, detail: `Left on ${nice(left_on)}` };
  }
  throw bad('Unknown action.');
}

// Logged first: if the log can't be written, nothing changes. If the change then fails, the
// line is taken out again.
async function save(me, userId, action, text, change) {
  const logged = must(await supabase.from('officer_training_log')
    .insert({ company_id: me.company_id, user_id: userId, actor_id: me.id, action, detail: text }).select('id').single());
  const result = await change();
  if (result.error || !result.data?.length) {
    must(await supabase.from('officer_training_log').delete().eq('id', logged.id));
    if (result.error && result.error.code !== '23505') throw result.error;
    throw bad('Someone else has just changed this. Please look again.', 409);
  }
}

router.post('/:userId', authenticate, requireRole('FD', 'OPS_MANAGER'), handle(async (req, res) => {
  const me = req.user, body = req.body || {}, companyId = me.company_id;
  if (!canEdit(me)) throw bad('Insufficient permissions', 403);
  const user = await personFor(req);
  if (T.samePerson(me, user)) throw bad('You can\'t change your own training record. Another manager must do it.', 403);

  if (body.action === 'clear') {
    if (!isDirector(me)) throw bad('Only a director can do this.', 403);
    if (body.confirm !== true) throw bad('Please confirm first.');
    if (!T.canClear(user, await recordsFor(companyId, user.id))) throw bad(`Records are kept for ${T.KEEP_YEARS} years after someone leaves, and for ${T.KEEP_YEARS} years after they were last changed.`);
    must(await supabase.rpc('clear_training_records', { p_company: companyId, p_user: user.id, p_actor: me.id, p_years: T.KEEP_YEARS }));
    return res.json(await detail(req, user));
  }

  const change = await changeFor(body, user, await recordsFor(companyId, user.id), me);
  await save(me, user.id, body.action, change.detail, () => {
    if (change.insert) return supabase.from('officer_training').insert(change.insert).select('id');
    if (change.left_on) return supabase.from('users').update({ left_on: change.left_on }).eq('id', user.id).eq('company_id', companyId).eq('active', false).select('id');
    const q = supabase.from('officer_training').update(change.update).eq('id', change.id).eq('company_id', companyId).eq('user_id', user.id).is('cancelled_at', null);
    return (change.onlyIfNull ? q.is(change.onlyIfNull, null) : q).select('id');
  });
  res.json(await detail(req, change.left_on ? { ...user, left_on: change.left_on } : user));
}));

module.exports = router;
