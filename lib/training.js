// Training records: the fixed course list, and how each person stands. No database here.
// Change a course, how long it lasts or why we ask for it here, and the app follows.
const RULES = { law: 'The law', sia: 'Needed for ACS', licence: 'Needed for the SIA licence', ours: 'Our own rule', role: 'Needed for some jobs' };

// months = how long it lasts. everyone = shown as missing until it is recorded. both = signed
// by the officer and the manager, each on their own login, dated the day they sign.
const COURSES = [
  { key: 'company_induction', label: 'Company induction', short: 'Induction', everyone: true, both: true, rule: 'sia' },
  { key: 'health_safety', label: 'Health and safety', short: 'Health and safety', everyone: true, both: true, rule: 'law' },
  { key: 'act_awareness', label: 'ACT Awareness', short: 'ACT Awareness', everyone: true, months: 12, rule: 'ours' },
  { key: 'act_security', label: 'ACT Security', short: 'ACT Security', everyone: true, months: 12, rule: 'ours' },
  { key: 'conflict_refresher', label: 'Conflict management refresher', short: 'Conflict refresher', everyone: true, months: 12, rule: 'ours' },
  { key: 'lone_working', label: 'Lone working', short: 'Lone working', both: true, rule: 'role' },
  { key: 'body_camera', label: 'Body-worn camera', short: 'Body camera', both: true, rule: 'role' },
  { key: 'fire_warden', label: 'Fire warden', short: 'Fire warden', rule: 'role' },
  { key: 'site_first_aider', label: 'Named first aider for a site', short: 'Named first aider', rule: 'role' },
  { key: 'control_room', label: 'Control room', short: 'Control room', rule: 'role' },
  { key: 'driving', label: 'Driving for work', short: 'Driving', rule: 'role' },
  { key: 'supervisor', label: 'Supervisor', short: 'Supervisor', rule: 'role' },
  { key: 'site_induction', label: 'Site induction', short: 'Site induction', both: true, group: 'site', rule: 'sia' },
  // From the SIA's pages on getting and renewing a licence, read 26 December 2026.
  { key: 'first_aid', label: 'Emergency first aid at work', months: 36, group: 'licence', rule: 'licence' },
  { key: 'first_aid_l3', label: 'First aid at work, level 3', months: 36, group: 'licence', rule: 'licence' },
  { key: 'qual_door', label: 'Door supervisor qualification', group: 'licence', rule: 'licence' },
  { key: 'qual_guard', label: 'Security officer qualification', group: 'licence', rule: 'licence' },
  { key: 'qual_cp', label: 'Close protection qualification', group: 'licence', rule: 'licence' },
  { key: 'qual_cctv', label: 'CCTV operator qualification', group: 'licence', rule: 'licence' },
  { key: 'refresher_door', label: 'Door supervisor refresher', group: 'licence', rule: 'licence' },
  { key: 'refresher_guard', label: 'Security officer refresher', group: 'licence', rule: 'licence' },
  { key: 'refresher_cp', label: 'Close protection refresher', group: 'licence', rule: 'licence' },
].map(c => ({ short: c.label, everyone: false, both: false, months: null, group: 'training', ...c, rule: RULES[c.rule] }));

// What each SIA licence needs. Level 3 first aid also covers the emergency one, not the other way.
const LICENCES = [
  { type: 'Door supervision', match: /door/i, qualification: 'qual_door', first_aid: ['first_aid', 'first_aid_l3'], refresher: 'refresher_door' },
  { type: 'Security guarding', match: /guard/i, qualification: 'qual_guard', first_aid: ['first_aid', 'first_aid_l3'], refresher: 'refresher_guard' },
  { type: 'Close protection', match: /close/i, qualification: 'qual_cp', first_aid: ['first_aid_l3'], refresher: 'refresher_cp' },
  { type: 'CCTV', match: /cctv/i, qualification: 'qual_cctv', first_aid: null, refresher: null },
];
const RENEW_MONTHS = 6;      // our own rule: start warning this long before the licence ends
const LICENCE_MONTHS = 36;   // how long an SIA licence runs
const FIRST_AID_LEFT = 12;   // the SIA wants this many months left when the course starts

// What both people sign for at a site. A line that needs a document waits until it exists.
const SITE_LINES = [
  { text: 'Shown round: entrances, exits, patrol route and areas they must not enter.' },
  { text: 'Has read the site instructions and knows where to find them.', needs: 'instructions' },
  { text: 'Has been shown the site risk assessment and knows the main dangers here.', needs: 'risk' },
  { text: 'Knows the fire alarm, the way out, the meeting point and what to do in a fire.' },
  { text: 'Knows where the first aid kit is, who the first aiders are and how to report an accident.' },
  { text: 'Knows who to call, and how to get help fast, including SOS.' },
  { text: 'Knows the lone working rules and safety checks for this site.' },
  { text: 'Knows how to handle keys, alarms, visitors and vehicles here.' },
  { text: 'Knows how to write up and report an incident here.' },
];
const LAST_LINE = 'Was supervised at the start and is ready to work here alone.';
const AWAY_MONTHS = 6;       // our own rule: do it again after this long away from the site
const NEED_NAMES = { instructions: 'No site instructions yet', risk: 'No risk assessment yet' };

const WARN_DAYS = 56;   // 8 weeks before a course ends
const KEEP_YEARS = 6;   // after the person leaves
const PRIVACY = `We keep a record of your training: your courses, site inductions and SIA licence qualifications, the dates, who trained you, who checked it and what you signed. We use it to keep you safe, to show you're trained for the job and for security industry checks. You, our managers and our auditors can see it. We keep it for ${KEEP_YEARS} years after you leave.`;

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
    && [r.seen_at, r.cancelled_at, r.trainee_signed_at, r.trainee_last_signed_at, r.redo_at].every(t => old(t && londonDate(t))));
}

const newestFirst = (a, b) => (a.completed_on !== b.completed_on ? (a.completed_on < b.completed_on ? 1 : -1) : String(a.seen_at) < String(b.seen_at) ? 1 : -1);
const newest = (records, test) => records.filter(r => !r.cancelled_at && test(r)).sort(newestFirst)[0];

// One line per course: ok, soon, ended, unsigned (waiting for the officer), missing, or none
// when a job-only course isn't held. The newest record counts.
function standing(records, today = londonDate()) {
  return COURSES.filter(c => c.group === 'training').map(c => {
    const r = newest(records, x => x.course === c.key);
    const state = !r ? (c.everyone ? 'missing' : 'none')
      : r.ends_on && r.ends_on < today ? 'ended'
      : r.needs_trainee && !r.trainee_signed_at ? 'unsigned'
      : r.ends_on && r.ends_on <= addDays(today, WARN_DAYS) ? 'soon' : 'ok';
    return { course: c.key, state, record_id: r?.id || null, completed_on: r?.completed_on || null, ends_on: r?.ends_on || null, can_do: !!r?.can_do_on };
  });
}

// Site inductions. site = { id, name, instructions, risk }. work = { last, next } shift days.
const siteGaps = site => Object.keys(NEED_NAMES).filter(k => !site[k]);
const firstLines = site => SITE_LINES.filter(l => !l.needs || site[l.needs]).map(l => l.text);
const lastLines = record => [...SITE_LINES.map(l => l.text).filter(t => !(record.covered || []).includes(t)), LAST_LINE];
function siteStanding(records, site, work = {}, today = londonDate()) {
  const r = newest(records, x => x.course === 'site_induction' && x.site_id === site.id);
  const cutoff = addMonths(today, -AWAY_MONTHS);
  // Coming back after a long gap: nothing worked there since the cut-off, and inducted before it.
  const away = !!r && !!work.next && !(work.last && work.last >= cutoff) && r.completed_on < cutoff;
  const state = !r ? 'missing' : r.redo_at || away ? 'redo'
    : !r.trainee_signed_at ? 'unsigned' : !r.can_do_on ? 'started' : !r.trainee_last_signed_at ? 'unsigned' : 'ok';
  const waiting = ['missing', 'started', 'redo'].includes(state) ? siteGaps(site).map(k => NEED_NAMES[k]) : [];
  return { site_id: site.id, site: site.name, state, away, waiting, record_id: r?.id || null, completed_on: r?.completed_on || null };
}

// SIA licence qualifications. Nothing here says anyone can't work: a gap is in our papers, or a
// job to do before the licence is renewed.
function licenceStanding(records, user, today = londonDate()) {
  const boxes = [[user.sia_licence_type, user.sia_expiry_date], [user.sia_licence_type_2, user.sia_expiry_date_2]];
  const seen = new Set();
  return boxes.flatMap(([type, end]) => {
    const need = type && LICENCES.find(l => l.match.test(type));
    if (!need || seen.has(need.type)) return [];
    seen.add(need.type);
    const ends = end ? String(end).slice(0, 10) : null;
    const renewing = !!ends && addMonths(ends, -RENEW_MONTHS) <= today;
    const held = newest(records, r => r.course === need.qualification);
    const out = { type: need.type, ends_on: ends, ended: !!ends && ends < today, qualification: held ? { state: 'ok', on: held.completed_on } : { state: 'nofile' } };
    if (need.first_aid) {
      // The one that lasts longest counts.
      const best = records.filter(r => !r.cancelled_at && need.first_aid.includes(r.course)).sort((a, b) => (a.ends_on < b.ends_on ? 1 : -1))[0];
      out.first_aid = !best ? { state: 'nofile' }
        : { on: best.completed_on, ends_on: best.ends_on, state: best.ends_on < today ? 'lapsed' : renewing && best.ends_on < addMonths(today, FIRST_AID_LEFT) ? 'renew' : 'ok' };
    }
    if (need.refresher) {
      // Our reading, the SIA doesn't say: a refresher counts for the renewal at the end of the
      // licence it was done under, so one from before this licence began doesn't count again.
      const r = newest(records, x => x.course === need.refresher && (!ends || x.completed_on > addMonths(ends, -LICENCE_MONTHS)));
      out.refresher = r ? { state: 'ok', on: r.completed_on } : { state: renewing ? 'renew' : 'before' };
    }
    return [out];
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

module.exports = { COURSES, AWAY_MONTHS, LAST_LINE, siteGaps, firstLines, lastLines, siteStanding, licenceStanding, NEED_NAMES, WARN_DAYS, KEEP_YEARS, PRIVACY, courseOf, londonDate, addDays, addMonths, isDate, latestEnd, canClear, standing, samePerson };
