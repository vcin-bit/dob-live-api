// lib/leave.js
// Holiday entitlement, balances and cost for employed officers.
//
// Two kinds of employed officer:
//   - fixed hours (officer_hr.contracted_weekly_hours set): 5.6 weeks x contracted hours a year,
//     counted from their first shift if that falls inside the leave year (a part-year starter
//     gets a part-year entitlement).
//     A leave hour is paid at their average weekly pay / contracted hours, so regular extra
//     hours are reflected in holiday pay.
//   - hours vary (contracted_weekly_hours null): holiday builds up at 12.07% of hours worked,
//     paid at their average hourly pay.
// Averages look back 52 weeks. The leave year is the calendar year.
// companies.leave_start_date is when the scheme starts: nothing before it is counted.
// Cost adds employer NI and pension on top of the holiday pay itself.

const supabase = require('./supabase');

const STATUTORY_WEEKS = 5.6;
const ACCRUAL_RATE = 0.1207;
const DEFAULT_RATES = { ni_rate: 15, pension_rate: 3 };
const DAY_MS = 86400000;

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const todayStr = () => new Date().toISOString().slice(0, 10);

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

/**
 * Holiday balances for a company's employed officers in one leave year.
 * @param {string} companyId
 * @param {number} [year]    calendar year; defaults to the current year, or the scheme's first year if later
 * @param {string} [officerId] limit to one officer
 * @returns {Promise<{ year, rates, officers: object[] }>}
 */
async function getBalances(companyId, year, officerId) {
  const now = new Date();
  const { data: company } = await supabase.from('companies').select('pnl_oncost_rates, leave_start_date').eq('id', companyId).single();
  const startsOn = company?.leave_start_date || null;                 // 'YYYY-MM-DD' or null
  const schemeStart = startsOn ? new Date(`${startsOn}T00:00:00Z`) : null;
  const started = !schemeStart || now >= schemeStart;
  if (!year) year = Math.max(now.getUTCFullYear(), schemeStart ? schemeStart.getUTCFullYear() : 0);
  const calendarStart = new Date(Date.UTC(year, 0, 1));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1));
  // Nothing before the scheme's start date counts towards holiday.
  const yearStart = schemeStart && schemeStart > calendarStart ? (schemeStart < yearEnd ? schemeStart : yearEnd) : calendarStart;
  const workedTo = now < yearEnd ? now : yearEnd;          // hours only count once worked
  const lookbackFrom = new Date(workedTo.getTime() - 364 * DAY_MS);
  const today = todayStr();

  let hrQ = supabase.from('officer_hr').select('user_id, employment_status, contracted_weekly_hours')
    .eq('company_id', companyId).eq('employment_status', 'employed');
  if (officerId) hrQ = hrQ.eq('user_id', officerId);
  const { data: hr, error: hrErr } = await hrQ;
  if (hrErr) throw hrErr;
  const ids = (hr || []).map(h => h.user_id);

  const rates = { ...DEFAULT_RATES, ...(company?.pnl_oncost_rates || {}) };
  const onCostFactor = 1 + (Number(rates.ni_rate) || 0) / 100 + (Number(rates.pension_rate) || 0) / 100;
  const meta = { year, rates, on_cost_factor: round2(onCostFactor), starts_on: startsOn, started };
  if (ids.length === 0) return { ...meta, officers: [] };

  const fromIso = (lookbackFrom < yearStart ? lookbackFrom : yearStart).toISOString();
  const [{ data: users, error: uErr }, lines, { data: leave, error: lErr }] = await Promise.all([
    supabase.from('users').select('id, first_name, last_name, active').eq('company_id', companyId).in('id', ids),
    workedTo > yearStart || lookbackFrom < workedTo ? fetchPayLines(companyId, fromIso, workedTo.toISOString(), officerId) : Promise.resolve([]),
    supabase.from('leave_requests').select('officer_id, start_date, hours, status')
      .eq('company_id', companyId).in('officer_id', ids)
      .gte('start_date', `${year}-01-01`).lte('start_date', `${year}-12-31`)
      .in('status', ['pending', 'approved']),
  ]);
  if (uErr) throw uErr;
  if (lErr) throw lErr;

  const userById = new Map((users || []).map(u => [u.id, u]));
  const agg = {};
  for (const id of ids) agg[id] = { yearHours: 0, lbHours: 0, lbPay: 0, lbWeeks: new Set(), taken: 0, booked: 0, pending: 0, first: null };
  for (const r of lines) {
    const a = agg[r.officer_id]; if (!a) continue;
    const t = new Date(r.start_time);
    const h = Number(r.payable_hours) || 0;
    if (h > 0 && (!a.first || t < a.first)) a.first = t;
    if (t >= yearStart && t < yearEnd) a.yearHours += h;
    if (t >= lookbackFrom) { a.lbHours += h; a.lbPay += Number(r.pay_amount) || 0; if (h > 0) a.lbWeeks.add(weekKey(r.start_time)); }
  }
  for (const l of leave || []) {
    const a = agg[l.officer_id]; if (!a) continue;
    const h = Number(l.hours) || 0;
    if (l.status === 'pending') a.pending += h;
    else if (l.start_date <= today) a.taken += h;
    else a.booked += h;
  }

  const officers = (hr || []).map(h => {
    const a = agg[h.user_id];
    const u = userById.get(h.user_id);
    const contracted = Number(h.contracted_weekly_hours) || 0;
    const fixed = contracted > 0;
    // Fixed hours: count from the first shift when it falls inside this leave year.
    const countedFrom = a.first && a.first > yearStart && a.first < yearEnd ? a.first : yearStart;
    const yearLen = yearEnd - calendarStart;
    const fullYear = STATUTORY_WEEKS * contracted;
    const entitlement = fixed ? fullYear * (yearEnd - countedFrom) / yearLen : ACCRUAL_RATE * a.yearHours;
    const earned = fixed ? fullYear * Math.max(0, workedTo - countedFrom) / yearLen : entitlement;
    const remaining = entitlement - a.taken - a.booked;
    const owed = Math.max(0, earned - a.taken);
    let rate = 0;
    if (fixed && a.lbWeeks.size > 0) rate = (a.lbPay / a.lbWeeks.size) / contracted;
    else if (a.lbHours > 0) rate = a.lbPay / a.lbHours;
    return {
      officer_id: h.user_id,
      name: u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : 'Unknown',
      active: u ? u.active !== false : false,
      basis: fixed ? 'fixed' : 'varies',
      contracted_weekly_hours: fixed ? contracted : null,
      counted_from: fixed ? countedFrom.toISOString().slice(0, 10) : null,
      hours_worked: round2(a.yearHours),
      entitlement_hours: round2(entitlement),
      earned_hours: round2(earned),
      taken_hours: round2(a.taken),
      booked_hours: round2(a.booked),
      pending_hours: round2(a.pending),
      remaining_hours: round2(remaining),
      owed_hours: round2(owed),
      holiday_rate: round2(rate),
      owed_pay: round2(owed * rate),
      owed_cost: round2(owed * rate * onCostFactor),
    };
  }).sort((x, y) => x.name.localeCompare(y.name));

  return { ...meta, officers };
}

module.exports = { getBalances, round2, todayStr };
