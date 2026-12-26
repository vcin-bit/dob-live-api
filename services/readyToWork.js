// Ready to work: loads each officer's checks, answers "can they be given a shift?", and
// emails the directors about dates coming up. Off for a company until
// companies.ready_to_work_enabled is true.
const supabase = require('../lib/supabase');
const { sendEmail } = require('./notifications');
const { statusOf, bookingAnswer, londonDate, addDays, day, END_WARN_DAYS } = require('../lib/readiness');

const DIRECTOR_ROLES = ['FD'];
const TICK_MS = 30 * 60 * 1000;
const SEND_FROM_HOUR = 9;
const SEND_TO_HOUR = 18;
const USER_FIELDS = 'id, first_name, last_name, role, active, sia_licence_number, sia_expiry_date';
const nameOf = u => `${u.first_name || ''} ${u.last_name || ''}`.trim();
const must = ({ data, error }) => { if (error) throw error; return data; };

async function isOn(companyId) {
  const { data, error } = await supabase.from('companies').select('ready_to_work_enabled').eq('id', companyId).maybeSingle();
  // The column is missing until the migration has run: that means off, not a fault.
  if (error) { if (error.code === '42703') return false; throw error; }
  return !!data?.ready_to_work_enabled;
}

// First shift each person signed on to. Only asked for people with no date saved.
async function firstShifts(companyId, ids) {
  const out = {};
  await Promise.all(ids.map(async id => {
    const rows = must(await supabase.from('shifts').select('checked_in_at').eq('company_id', companyId).eq('officer_id', id)
      .not('checked_in_at', 'is', null).order('checked_in_at', { ascending: true }).limit(1));
    if (rows?.[0]) out[id] = londonDate(rows[0].checked_in_at);
  }));
  return out;
}

async function loadOne(companyId, userId) {
  const [user, row] = await Promise.all([
    supabase.from('users').select(USER_FIELDS).eq('id', userId).eq('company_id', companyId).maybeSingle().then(must),
    supabase.from('officer_readiness').select('*').eq('user_id', userId).eq('company_id', companyId).maybeSingle().then(must),
  ]);
  if (!user) return null;
  const first = row?.first_shift_on ? null : (await firstShifts(companyId, [userId]))[userId];
  return { user, row, firstShift: first };
}

// Everyone who works shifts: officers, and managers who have signed on to one.
async function loadAll(companyId) {
  const [users, rows] = await Promise.all([
    supabase.from('users').select(USER_FIELDS).eq('company_id', companyId).eq('active', true).then(must),
    supabase.from('officer_readiness').select('*').eq('company_id', companyId).then(must),
  ]);
  const byId = Object.fromEntries((rows || []).map(r => [r.user_id, r]));
  const first = await firstShifts(companyId, (users || []).filter(u => !byId[u.id]?.first_shift_on).map(u => u.id));
  return (users || []).map(user => ({ user, row: byId[user.id] || null, firstShift: first[user.id] }))
    .filter(p => p.user.role === 'OFFICER' || p.row || p.firstShift);
}

// { block, warnings } for giving this officer a shift that starts at startTime.
async function checkBooking(companyId, officerId, startTime) {
  if (!officerId || !(await isOn(companyId))) return { block: null, warnings: [] };
  const p = await loadOne(companyId, officerId);
  if (!p) return { block: 'Officer not found.', warnings: [] };
  const today = londonDate();
  const start = startTime ? londonDate(startTime) : today;
  return bookingAnswer(statusOf({ ...p, today, on: start > today ? start : today }), nameOf(p.user) || 'This officer');
}

// ── Emails to the directors ─────────────────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nice = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// Which single warnings are due today for one person: [{ kind, ref_date, subject, text }]
function warningsDue(person, today = londonDate()) {
  const s = statusOf({ ...person, today });
  const name = nameOf(person.user);
  const out = [];
  if (s.full_due_on && !s.full_passed_on && !s.overdue) {
    const kind = today >= addDays(s.full_due_on, -7) ? 'screening_1_week' : today >= addDays(s.full_due_on, -28) ? 'screening_4_weeks' : null;
    if (kind) out.push({ kind, ref_date: s.full_due_on, subject: `Full screening due by ${nice(s.full_due_on)}: ${name}`,
      text: `Full screening for ${name} must be finished by ${nice(s.full_due_on)}. When it is, record "Full screening passed" in Personnel Files, under Ready to work.` });
  }
  if (s.licence_ends_on && s.licence_ends_on >= today && today >= addDays(s.licence_ends_on, -END_WARN_DAYS)) {
    out.push({ kind: 'licence_8_weeks', ref_date: s.licence_ends_on, subject: `SIA licence ends ${nice(s.licence_ends_on)}: ${name}`,
      text: `The SIA licence for ${name} ends on ${nice(s.licence_ends_on)}. The licence check in Ready to work stops counting after that day.` });
  }
  if (s.right_to_work_ends_on && s.right_to_work_ends_on >= today && today >= addDays(s.right_to_work_ends_on, -END_WARN_DAYS)) {
    out.push({ kind: 'right_to_work_8_weeks', ref_date: s.right_to_work_ends_on, subject: `Right to work check needed by ${nice(s.right_to_work_ends_on)}: ${name}`,
      text: `The right to work check for ${name} runs out on ${nice(s.right_to_work_ends_on)}. Please check it again before then and update Ready to work in Personnel Files.` });
  }
  return out;
}

// Mondays: everyone past their 12 week date, or with an ended licence or right to work, in one email.
function weeklySummary(people, today = londonDate()) {
  const lines = [];
  for (const p of people) {
    const s = statusOf({ ...p, today });
    const why = [];
    if (s.overdue) why.push(`full screening was due by ${nice(s.full_due_on)}`);
    if (s.right_to_work_ended) why.push(`right to work check ran out ${nice(s.right_to_work_ends_on)}`);
    if (s.licence_expired) why.push(`SIA licence ended ${nice(s.licence_ends_on)}`);
    if (why.length) lines.push(`${nameOf(p.user)}: ${why.join(', and ')}`);
  }
  return lines;
}

// Recorded before it is sent, so only one server sends it. Taken back if the email fails.
async function sendOnce({ companyId, userId, kind, ref_date, to, subject, html }) {
  const { data, error } = await supabase.from('officer_readiness_alerts')
    .insert({ company_id: companyId, user_id: userId, kind, ref_date }).select('id').single();
  if (error) { if (error.code === '23505') return false; throw error; }
  if (await sendEmail({ to, subject, html })) return true;
  await supabase.from('officer_readiness_alerts').delete().eq('id', data.id);
  return false;
}

async function runReadyToWork(now = new Date()) {
  const { data: companies, error } = await supabase.from('companies').select('id').eq('ready_to_work_enabled', true);
  if (error) { if (error.code === '42703') return { sent: 0 }; throw error; }
  const today = londonDate(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(now));
  let sent = 0;
  for (const c of companies || []) {
    const people = await loadAll(c.id);
    // Save the first shift date the first time it is seen, so it can't move later.
    for (const p of people) {
      if (!p.firstShift || p.row?.first_shift_on) continue;
      const { error: e } = p.row
        ? await supabase.from('officer_readiness').update({ first_shift_on: p.firstShift }).eq('user_id', p.user.id).is('first_shift_on', null)
        : await supabase.from('officer_readiness').insert({ user_id: p.user.id, company_id: c.id, first_shift_on: p.firstShift });
      if (e && e.code !== '23505') throw e;
    }
    if (hour < SEND_FROM_HOUR || hour >= SEND_TO_HOUR) continue;
    const directors = must(await supabase.from('users').select('email').eq('company_id', c.id).eq('active', true).in('role', DIRECTOR_ROLES));
    const to = (directors || []).map(d => d.email).filter(Boolean);
    if (!to.length) continue;
    const already = new Set((must(await supabase.from('officer_readiness_alerts').select('user_id, kind, ref_date').eq('company_id', c.id)
      .gte('created_at', `${addDays(today, -200)}T00:00:00Z`)) || []).map(a => `${a.user_id}|${a.kind}|${day(a.ref_date)}`));
    for (const p of people) {
      for (const w of warningsDue(p, today)) {
        if (already.has(`${p.user.id}|${w.kind}|${w.ref_date}`)) continue;
        if (await sendOnce({ companyId: c.id, userId: p.user.id, kind: w.kind, ref_date: w.ref_date, to, subject: w.subject, html: `<p>${esc(w.text)}</p>` })) sent++;
      }
    }
    if (new Date(`${today}T12:00:00Z`).getUTCDay() === 1 && !already.has(`null|weekly|${today}`)) {
      const lines = weeklySummary(people, today);
      if (lines.length && await sendOnce({ companyId: c.id, userId: null, kind: 'weekly', ref_date: today, to,
        subject: `Officer screening: ${lines.length} overdue`,
        html: `<p>These need attention:</p><ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul><p>See Ready to work in Personnel Files.</p>` })) sent++;
    }
  }
  if (sent) console.log(`[ready-to-work] ${sent} sent`);
  return { sent };
}

function start() {
  const tick = () => runReadyToWork().catch(e => console.error('[ready-to-work] failed:', e.message));
  setTimeout(tick, 150 * 1000);
  setInterval(tick, TICK_MS);
}

module.exports = { start, runReadyToWork, isOn, loadOne, loadAll, checkBooking, warningsDue, weeklySummary, DIRECTOR_ROLES, nameOf };
