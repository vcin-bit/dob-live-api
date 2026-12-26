// Training records: the fixed course list, and how each person stands. No database here.
// Change a course, how long it lasts or why we ask for it here, and the app follows.
const RULES = { law: 'The law', hse: 'HSE guidance', sia: 'Needed for ACS', ours: 'Our own rule', role: 'Needed for some jobs' };

// months = how long it lasts. everyone = shown as missing until it is recorded.
const COURSES = [
  { key: 'company_induction', label: 'Company induction', short: 'Induction', everyone: true, rule: 'sia' },
  { key: 'health_safety', label: 'Health and safety', short: 'Health and safety', everyone: true, rule: 'law' },
  { key: 'act_awareness', label: 'ACT Awareness', short: 'ACT Awareness', everyone: true, months: 12, rule: 'ours' },
  { key: 'act_security', label: 'ACT Security', short: 'ACT Security', everyone: true, months: 12, rule: 'ours' },
  { key: 'conflict_refresher', label: 'Conflict management refresher', short: 'Conflict refresher', everyone: true, months: 12, rule: 'ours' },
  { key: 'first_aid', label: 'First aid at work', short: 'First aid', months: 36, rule: 'hse' },
  { key: 'first_aid_cp', label: 'Level 3 first aid for close protection', short: 'First aid, close protection', months: 36, rule: 'role' },
  { key: 'lone_working', label: 'Lone working', short: 'Lone working', rule: 'role' },
  { key: 'body_camera', label: 'Body-worn camera', short: 'Body camera', rule: 'role' },
  { key: 'fire_warden', label: 'Fire warden', short: 'Fire warden', rule: 'role' },
  { key: 'control_room', label: 'Control room', short: 'Control room', rule: 'role' },
  { key: 'driving', label: 'Driving for work', short: 'Driving', rule: 'role' },
  { key: 'supervisor', label: 'Supervisor', short: 'Supervisor', rule: 'role' },
].map(c => ({ everyone: false, months: null, ...c, rule: RULES[c.rule] }));

const WARN_DAYS = 56;   // 8 weeks before a course ends
const KEEP_YEARS = 6;   // after the person leaves
const PRIVACY = `We keep a record of your training: the course, the dates, who trained you and who checked it. We use it to keep you safe, to show you're trained for the job and for security industry checks. You, our managers and our auditors can see it. We keep it for ${KEEP_YEARS} years after you leave.`;

const courseOf = key => COURSES.find(c => c.key === key);
const londonDate = (d = new Date()) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && addDays(s, 0) === s;

// The same day n months on, or the last day of that month if it is shorter (29 Feb, 31 Aug).
function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last), 12)).toISOString().slice(0, 10);
}
const latestEnd = (course, completedOn) => (course.months ? addMonths(completedOn, course.months) : null);

// Records can go only when the person left long enough ago AND nothing on them is newer than
// that, so a mistyped leaving date can't lead to a clear-out. The database checks the same.
function canClear(user, records, today = londonDate()) {
  const cutoff = addMonths(today, -KEEP_YEARS * 12);
  const old = d => !d || d <= cutoff;
  return user.active === false && !!user.left_on && old(user.left_on) && records.every(r => old(r.completed_on) && old(r.can_do_on)
    && old(r.seen_at && londonDate(r.seen_at)) && old(r.cancelled_at && londonDate(r.cancelled_at)));
}

// One line per course: ok, soon, ended, missing, or none when a job-only course isn't held.
// The newest record counts. Where two were done on one day can't happen (see the migration).
function standing(records, today = londonDate()) {
  return COURSES.map(c => {
    const r = records.filter(x => x.course === c.key && !x.cancelled_at).sort((a, b) => (a.completed_on < b.completed_on ? 1 : -1))[0];
    const state = !r ? (c.everyone ? 'missing' : 'none')
      : r.ends_on && r.ends_on < today ? 'ended'
      : r.ends_on && r.ends_on <= addDays(today, WARN_DAYS) ? 'soon' : 'ok';
    return { course: c.key, state, completed_on: r?.completed_on || null, ends_on: r?.ends_on || null, can_do: !!r?.can_do_on };
  });
}

// One person can have two logins (an officer one and a director one). Nobody signs their own
// record, so both count as the same person.
const letters = s => String(s || '').toLowerCase().replace(/[^\p{L}]/gu, '');
const digits = s => String(s || '').replace(/\D/g, '').slice(-10);
function samePerson(a, b) {
  if (a.id === b.id) return true;
  const name = u => letters(u.first_name) + letters(u.last_name);
  return (!!name(a) && name(a) === name(b)) || (digits(a.phone).length === 10 && digits(a.phone) === digits(b.phone));
}

module.exports = { COURSES, WARN_DAYS, KEEP_YEARS, PRIVACY, courseOf, londonDate, addDays, addMonths, isDate, latestEnd, canClear, standing, samePerson };
