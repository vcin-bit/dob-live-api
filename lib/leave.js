// lib/leave.js
// Holiday entitlement, balances and cost for employed officers.
//
// Two kinds of employed officer:
//   - fixed hours (officer_hr.contracted_weekly_hours set): 5.6 weeks x contracted hours a year,
//     counted from their first shift if that falls inside the leave year (a part-year starter
//     gets a part-year entitlement). A leave hour is paid at their average weekly pay /
//     contracted hours, so regular extra hours are reflected in holiday pay.
//   - hours vary (contracted_weekly_hours null): holiday builds up at 12.07% of hours worked,
//     paid at their average hourly pay.
// Averages look back 52 weeks. The leave year is the calendar year.
// companies.leave_start_date is when the scheme starts: nothing before it is counted.
//
// Year end: unused holiday is lost on 31 December, except that up to 1.6 of the 5.6 weeks
// (about 29% of the year's holiday) carries over and must be used by 31 January.
// Cost adds employer NI and pension on top of the holiday pay itself.

const supabase = require('./supabase');

const STATUTORY_WEEKS = 5.6;
const ACCRUAL_RATE = 0.1207;
const CARRY_FRACTION = 1.6 / 5.6;
const DEFAULT_RATES = { ni_rate: 15, pension_rate: 3 };
const DAY_MS = 86400000;

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const todayStr = () => new Date().toISOString().slice(0, 10);
const londonDate = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

function weekKey(iso) {
  const d = new Date(iso);
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
  return monday.toISOString().slice(0, 10);
}

async function fetchPayLines(companyId, fromIso, toIso, officerId) {
  const PAGE = 1000;
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    let q = supabase
      .from('shift_pay_lines')
      .select('id, officer_id, start_time, payable_hours, pay_amount')
      .eq('company_id', companyId)
      .not('officer_id', 'is', null)
      .gte('start_time', fromIso)
      .lt('start_time', toIso)
      .order('start_time', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (officerId) q = q.eq('officer_id', officerId);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  return rows;
}

// The part of a calendar year that counts, given the scheme's start date.
function yearWindow(year, schemeStart) {
  const calendarStart = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const start = schemeStart && schemeStart > calendarStart ? (schemeStart < end ? schemeStart : end) : calendarStart;
  return { calendarStart, start, end, counts: start < end };
}

/**
 * Holiday balances for a company's employed officers in one leave year.
 * @param {string} companyId
 * @param {number} [year]    calendar year; defaults to the current year, or the scheme's first year if later
 * @param {string} [officerId] limit to one officer
 * @returns {Promise<{ year, rates, on_cost_factor, starts_on, started, officers: object[] }>}
 */
async function getBalances(companyId, year, officerId) {
  const now = new Date();
  const { data: company } = await supabase.from('companies').select('pnl_oncost_rates, leave_start_date').eq('id', companyId).single();
  const startsOn = company?.leave_start_date || null;                 // 'YYYY-MM-DD' or null
  const schemeStart = startsOn ? new Date(`${startsOn}T00:00:00Z`) : null;
  const started = !schemeStart || now >= schemeStart;
  if (!year) year = Math.max(now.getUTCFullYear(), schemeStart ? schemeStart.getUTCFullYear() : 0);

  const cur = yearWindow(year, schemeStart);
  const prev = yearWindow(year - 1, schemeStart);
  const yearStart = cur.start, yearEnd = cur.end;
  const workedTo = now < yearEnd ? now : yearEnd;          // hours only count once worked
  const lookbackFrom = new Date(workedTo.getTime() - 364 * DAY_MS);
  const today = todayStr();
  const carryExpires = `${year}-01-31`;

  let hrQ = supabase.from('officer_hr').select('user_id, employment_status, contracted_weekly_hours')
    .eq('company_id', companyId).eq('employment_status', 'employed');
  if (officerId) hrQ = hrQ.eq('user_id', officerId);
  const { data: hr, error: hrErr } = await hrQ;
  if (hrErr) throw hrErr;
  const ids = (hr || []).map(h => h.user_id);

  const rates = { ...DEFAULT_RATES, ...(company?.pnl_oncost_rates || {}) };
  const onCostFactor = 1 + (Number(rates.ni_rate) || 0) / 100 + (Number(rates.pension_rate) || 0) / 100;
  const meta = { year, rates, on_cost_factor: round2(onCostFactor), starts_on: startsOn, started, carry_expires: carryExpires };
  if (ids.length === 0) return { ...meta, officers: [] };

  // Pay lines are needed for this year, for last year (carry-over) and for the 52-week pay average.
  let fetchFrom = lookbackFrom < yearStart ? lookbackFrom : yearStart;
  if (prev.counts && prev.start < fetchFrom) fetchFrom = prev.start;
  const [{ data: users, error: uErr }, lines, { data: leave, error: lErr }] = await Promise.all([
    supabase.from('users').select('id, first_name, last_name, email, active').eq('company_id', companyId).in('id', ids),
    fetchFrom < workedTo ? fetchPayLines(companyId, fetchFrom.toISOString(), workedTo.toISOString(), officerId) : Promise.resolve([]),
    supabase.from('leave_requests').select('officer_id, start_date, hours, status')
      .eq('company_id', companyId).in('officer_id', ids)
      .gte('start_date', `${year - 1}-01-01`).lte('start_date', `${year}-12-31`)
      .in('status', ['pending', 'approved']),
  ]);
  if (uErr) throw uErr;
  if (lErr) throw lErr;

  const userById = new Map((users || []).map(u => [u.id, u]));
  const agg = {};
  for (const id of ids) agg[id] = { yearHours: 0, prevHours: 0, lbHours: 0, lbPay: 0, lbWeeks: new Set(), firstEver: null, taken: 0, booked: 0, pending: 0, usedByCarryDate: 0, prevTaken: 0 };
  for (const r of lines) {
    const a = agg[r.officer_id]; if (!a) continue;
    const t = new Date(r.start_time);
    const h = Number(r.payable_hours) || 0;
    if (t >= yearStart && t < yearEnd) a.yearHours += h;
    if (prev.counts && t >= prev.start && t < prev.end) a.prevHours += h;
    if (t >= lookbackFrom) { a.lbHours += h; a.lbPay += Number(r.pay_amount) || 0; if (h > 0) a.lbWeeks.add(weekKey(r.start_time)); }
  }
  for (const l of leave || []) {
    const a = agg[l.officer_id]; if (!a) continue;
    const h = Number(l.hours) || 0;
    if (l.start_date < `${year}-01-01`) { if (l.status === 'approved') a.prevTaken += h; continue; }
    if (l.status === 'pending') { a.pending += h; continue; }
    if (l.start_date <= today) a.taken += h; else a.booked += h;
    if (l.start_date <= carryExpires) a.usedByCarryDate += h;
  }

  // Fixed-hours officers are counted from their first ever shift, so look that up exactly.
  await Promise.all((hr || []).filter(h => Number(h.contracted_weekly_hours) > 0).map(async h => {
    const { data: firstRows, error: fErr } = await supabase.from('shift_pay_lines').select('start_time')
      .eq('company_id', companyId).eq('officer_id', h.user_id)
      .order('start_time', { ascending: true }).limit(1);
    if (fErr) throw fErr;
    agg[h.user_id].firstEver = firstRows && firstRows[0] ? new Date(firstRows[0].start_time) : null;
  }));
  // Where in a year's window a fixed-hours officer starts counting: the window's start if they
  // were already working, their first shift if it falls inside, or the end if they had not started.
  const firstShiftIn = (a, w) => (!a.firstEver || a.firstEver <= w.start ? w.start : a.firstEver < w.end ? a.firstEver : w.end);

  const officers = (hr || []).map(h => {
    const a = agg[h.user_id];
    const u = userById.get(h.user_id);
    const contracted = Number(h.contracted_weekly_hours) || 0;
    const fixed = contracted > 0;
    const fullYear = STATUTORY_WEEKS * contracted;

    // This year
    const countedFrom = firstShiftIn(a, cur);
    const yearLen = cur.end - cur.calendarStart;
    const entitlement = fixed ? fullYear * (cur.end - countedFrom) / yearLen : ACCRUAL_RATE * a.yearHours;
    const earned = fixed ? fullYear * Math.max(0, workedTo - countedFrom) / yearLen : entitlement;

    // Carried over from last year: what was left, capped at 1.6 of the 5.6 weeks, usable until 31 January.
    let carry = 0;
    if (prev.counts) {
      const prevEntitlement = fixed ? fullYear * (prev.end - firstShiftIn(a, prev)) / (prev.end - prev.calendarStart) : ACCRUAL_RATE * a.prevHours;
      carry = Math.min(Math.max(0, prevEntitlement - a.prevTaken), prevEntitlement * CARRY_FRACTION);
    }
    const carryUsed = Math.min(carry, a.usedByCarryDate);
    const carryLeft = today <= carryExpires ? carry - carryUsed : 0;   // expires after 31 January

    const usedFromThisYear = a.taken + a.booked - carryUsed;
    const remainingThisYear = entitlement - usedFromThisYear;
    const remaining = remainingThisYear + carryLeft;
    const owed = Math.max(0, earned + carryUsed + carryLeft - a.taken);
    let rate = 0;
    if (fixed && a.lbWeeks.size > 0) rate = (a.lbPay / a.lbWeeks.size) / contracted;
    else if (a.lbHours > 0) rate = a.lbPay / a.lbHours;
    return {
      officer_id: h.user_id,
      name: u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : 'Unknown',
      first_name: u?.first_name || '',
      email: u?.email || null,
      active: u ? u.active !== false : false,
      basis: fixed ? 'fixed' : 'varies',
      contracted_weekly_hours: fixed ? contracted : null,
      counted_from: fixed ? countedFrom.toISOString().slice(0, 10) : null,
      hours_worked: round2(a.yearHours),
      entitlement_hours: round2(entitlement),
      earned_hours: round2(earned),
      carry_hours: round2(carry),
      carry_left_hours: round2(carryLeft),
      taken_hours: round2(a.taken),
      booked_hours: round2(a.booked),
      pending_hours: round2(a.pending),
      remaining_hours: round2(remaining),
      remaining_this_year_hours: round2(remainingThisYear),
      carry_over_cap_hours: round2(entitlement * CARRY_FRACTION),
      owed_hours: round2(owed),
      holiday_rate: round2(rate),
      owed_pay: round2(owed * rate),
      owed_cost: round2(owed * rate * onCostFactor),
    };
  }).sort((x, y) => x.name.localeCompare(y.name));

  return { ...meta, officers };
}

/**
 * Approved leave that overlaps a shift, if any. Used to stop an officer being rostered
 * while they are on holiday. Dates are compared in UK time.
 * @returns {Promise<{ start_date: string, end_date: string } | null>}
 */
async function findApprovedLeave(companyId, officerId, startIso, endIso) {
  if (!officerId || !startIso) return null;
  const from = londonDate(startIso);
  const to = endIso ? londonDate(endIso) : from;
  const { data, error } = await supabase.from('leave_requests').select('start_date, end_date')
    .eq('company_id', companyId).eq('officer_id', officerId).eq('status', 'approved')
    .lte('start_date', to).gte('end_date', from).limit(1);
  if (error) throw error;
  return (data || [])[0] || null;
}

module.exports = { getBalances, findApprovedLeave, round2, todayStr, CARRY_FRACTION };
