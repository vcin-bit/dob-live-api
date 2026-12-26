// Ready to work: the checks an officer needs before their first shift, and the date by
// which full screening must be finished. Wording and rules only, no database here.
const crypto = require('crypto');

// The five checks. Change the wording here and the app follows. The proof itself is never
// kept in DOB Live, only the date and who checked.
const TICKS = [
  { key: 'right_to_work', label: 'Right to work checked',
    proof: 'Original seen by a person, or the online share code check, with a dated copy.' },
  { key: 'sia_licence', label: 'SIA licence checked on the register',
    proof: 'Dated copy of the register result. Seeing the card is not enough.' },
  { key: 'identity', label: 'Identity and current address checked',
    proof: 'Photo ID and proof of address, originals seen, copies kept, with who saw them.' },
  { key: 'sanctions_credit', label: 'Sanctions and credit checks done',
    proof: 'Both results are in the screening file. Record done or not done only, never the result.' },
  { key: 'history', label: 'Last 3 years of history confirmed, no breaks',
    proof: 'Each job or gap confirmed, with who confirmed it and how. Back to age 16 if that is more recent.' },
];
const SIGN_OFF = 'I have reviewed the screening file. Application, declaration and interview are done, and the offer says the job depends on passing full screening. This person can start.';
const FULL_PASS = 'Full screening passed';

const FULL_DAYS = 84;           // 12 weeks from the first shift signed on
const MAX_EXTENSION_WEEKS = 4;  // one extension only
const END_WARN_DAYS = 56;       // 8 weeks before a licence or right to work ends

const londonDate = (d = new Date()) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && addDays(s, 0) === s;
const day = v => (v ? String(v).slice(0, 10) : null);

// Ties the licence tick to the number and end date that were checked, so changing either
// one undoes the tick. It is a one-way mark, not the number.
const licenceRef = user => crypto.createHash('sha256')
  .update(`${String(user?.sia_licence_number || '').replace(/\s/g, '')}|${day(user?.sia_expiry_date) || ''}`).digest('hex');
const licenceComplete = user => /^\d{16}$/.test(String(user?.sia_licence_number || '').replace(/\s/g, '')) && !!user?.sia_expiry_date;

// Where one officer stands. `on` is the day the licence must still be valid.
function statusOf({ row, user, firstShift, today = londonDate(), on = today }) {
  const r = row || {};
  const expiry = day(user?.sia_expiry_date);
  const rtwEnds = day(r.right_to_work_ends);
  const ok = key => {
    if (!r[`${key}_on`]) return false;
    if (key === 'right_to_work') return !rtwEnds || rtwEnds >= on;
    return key !== 'sia_licence' || (r.sia_licence_ref === licenceRef(user) && !!expiry && expiry >= on);
  };
  const missing = TICKS.filter(t => !ok(t.key)).map(t => t.key);
  const first = day(r.first_shift_on) || day(firstShift);
  const passed = day(r.full_passed_on);
  const due = first ? addDays(first, FULL_DAYS + 7 * (r.extension_weeks || 0)) : null;
  return {
    already_working: !!r.already_working,
    missing,
    signed_off: !!r.signed_off_on,
    ready: missing.length === 0 && !!r.signed_off_on,
    first_shift_on: first,
    full_due_on: due,
    full_passed_on: passed,
    extended: !!r.extension_weeks,
    overdue: !!due && !passed && today > due,
    licence_expired: !!expiry && expiry < on,
    licence_ends_on: expiry,
    right_to_work_ends_on: rtwEnds,
    right_to_work_ended: !!rtwEnds && rtwEnds < on,
    // The last day they can be booked for, if there is one
    last_day: [rtwEnds, expiry].filter(Boolean).sort()[0] || null,
    vetting_status: passed && missing.length === 0 && r.signed_off_on ? 'COMPLETE' : TICKS.some(t => r[`${t.key}_on`]) ? 'IN_PROGRESS' : 'NOT_STARTED',
  };
}

const label = key => TICKS.find(t => t.key === key)?.label || key;

// Can this officer be given a shift? Officers already working are only warned about missing
// checks and dates, but nobody is booked past the end of their licence or right to work.
// `onlyEnded` says that is the only reason.
function bookingAnswer(status, name) {
  const problems = [];
  if (status.missing.length) problems.push(`Still to do: ${status.missing.map(label).join('; ')}.`);
  else if (!status.signed_off) problems.push('A director has not signed them off yet.');
  const endedLines = [];
  if (status.right_to_work_ended) endedLines.push('Right to work needs checking again before this shift.');
  if (status.licence_expired) endedLines.push('Their SIA licence will have ended by this shift.');
  problems.push(...endedLines);
  if (status.overdue) problems.push('Full screening is past its 12 week date.');
  if (!problems.length) return { block: null, warnings: [] };
  const ended = status.right_to_work_ended || status.licence_expired;
  if (status.already_working && !ended) return { block: null, warnings: problems };
  if (status.already_working) return { block: `${name} can't be given this shift. ${endedLines.join(' ')} See Ready to work in Personnel Files.`, onlyEnded: true, warnings: [] };
  return { block: `${name} can't be given a shift yet. ${problems.join(' ')} See Ready to work in Personnel Files.`, warnings: [] };
}

module.exports = { TICKS, SIGN_OFF, FULL_PASS, FULL_DAYS, MAX_EXTENSION_WEEKS, END_WARN_DAYS, londonDate, addDays, isDate, day, label, licenceRef, licenceComplete, statusOf, bookingAnswer };
