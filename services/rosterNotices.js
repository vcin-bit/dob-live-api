// Roster notices: when an officer is put on shifts, one text listing the dates and one
// email with the full details. Shifts added close together go out as one message.
// Each shift is recorded in shift_reminders (kind 'rostered') before anything is sent, which
// also stops a shift being announced to the same officer twice. Off for a company until
// companies.roster_notices_enabled is true.
//
// Runs inside the API on a one-minute check, so it also covers shifts not added in the app.

const supabase = require('../lib/supabase');
const { sendSms, sendEmail } = require('./notifications');
const { london, dayLabel, toE164 } = require('./shiftReminders');

const TICK_MS = 60 * 1000;
const SETTLE_MS = 10 * 60 * 1000;            // wait until the manager has stopped changing this officer's shifts
const URGENT_MS = 3 * 60 * 60 * 1000;        // unless one starts this soon
const OVERNIGHT_MS = 12 * 60 * 60 * 1000;    // the soonest start that is worth a text at night
const HANDOVER = 'Please arrive 15 minutes before each shift for handover.';
const MAX_LISTED = 8;                        // longer rosters are summed up in the text and listed in the email

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const signOff = name => (name || 'Your control room').replace(/\s+(ltd|limited)\.?$/i, '');

// A shift starting from 17:00 to 04:59 is a night
function dayOrNight(shift) {
  const { hour } = london(new Date(shift.start_time));
  return hour >= 17 || hour < 5 ? 'NIGHT' : 'DAY';
}
function hours(shift) {
  const from = london(new Date(shift.start_time)).time;
  return shift.end_time ? `${from} to ${london(new Date(shift.end_time)).time}` : `from ${from}`;
}
const line = shift => `${dayOrNight(shift)} ${dayLabel(new Date(shift.start_time))} ${hours(shift)}`;

function noticeDue(shifts, now = new Date()) {
  const firstStart = Math.min(...shifts.map(s => new Date(s.start_time).getTime())) - now;
  if (firstStart <= URGENT_MS) return true;
  const { hour } = london(now);
  if ((hour < 8 || hour >= 21) && firstStart > OVERNIGHT_MS) return false;
  return now - Math.max(...shifts.map(s => new Date(s.updated_at).getTime())) >= SETTLE_MS;
}

function bySite(shifts) {
  const groups = new Map();
  for (const s of shifts) {
    const name = s.site?.name || 'your site';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(s);
  }
  return [...groups];
}

function noticeText({ firstName, companyName, shifts, emailed }) {
  const end = `${HANDOVER} ${emailed ? 'Full details to follow by email. ' : ''}${signOff(companyName)}`;
  if (shifts.length > MAX_LISTED) {
    const nights = shifts.filter(s => dayOrNight(s) === 'NIGHT').length;
    const count = [[shifts.length - nights, 'day'], [nights, 'night']].filter(([n]) => n).map(([n, w]) => `${n} ${w}${n > 1 ? 's' : ''}`).join(', ');
    const first = dayLabel(new Date(shifts[0].start_time)), last = dayLabel(new Date(shifts[shifts.length - 1].start_time));
    return `Hi ${firstName}, you are rostered in for ${shifts.length} shifts (${count}) from ${first} to ${last} at ${bySite(shifts).map(([n]) => n).join(', ')}.\nFirst shift: ${line(shifts[0])}\n${end}`;
  }
  const groups = bySite(shifts);
  if (groups.length === 1) return `Hi ${firstName}, you are rostered in at ${groups[0][0]}:\n${shifts.map(line).join('\n')}\n${end}`;
  return `Hi ${firstName}, you are rostered in:\n${groups.map(([n, list]) => `${n}:\n${list.map(line).join('\n')}`).join('\n')}\n${end}`;
}

function noticeEmail({ firstName, companyName, shifts }) {
  const sites = bySite(shifts).map(([name, list]) => {
    const s = list[0].site || {};
    const address = [s.address, s.city, s.postcode].map(x => String(x || '').trim().replace(/[\s,]+$/, '')).filter(Boolean).join(', ');
    return `<h3>${esc(name)}</h3>${address ? `<p>${esc(address)}</p>` : ''}
<ul>${list.map(x => `<li>${esc(line(x))}</li>`).join('')}</ul>`;
  }).join('\n');
  return {
    subject: `Your shifts: ${shifts.length === 1 ? dayLabel(new Date(shifts[0].start_time)) : `${shifts.length} shifts from ${dayLabel(new Date(shifts[0].start_time))}`}`,
    html: `<p>Hi ${esc(firstName)},</p>
<p>You are rostered in for the following ${shifts.length === 1 ? 'shift' : 'shifts'}.</p>
${sites}
<p>${HANDOVER}</p>
<p>To start a shift, sign in at <a href="https://app.doblive.co.uk">app.doblive.co.uk</a>, choose the site and check in. Check-in opens one hour before the start time.</p>
<p>If you cannot cover a shift, tell your manager straight away.</p>
<p>${esc(signOff(companyName))}</p>`,
  };
}

async function runRosterNotices(now = new Date()) {
  const { data: companies, error } = await supabase.from('companies').select('id, name').eq('roster_notices_enabled', true);
  if (error) throw error;
  let sent = 0;
  for (const c of companies || []) {
    const { data, error: sErr } = await supabase
      .from('shifts')
      .select('id, start_time, end_time, updated_at, officer:users!shifts_officer_id_fkey(id, first_name, phone, email, active), site:sites(id, name, address, city, postcode), notices:shift_reminders(kind, officer_id)')
      .eq('company_id', c.id)
      .eq('status', 'SCHEDULED')
      .not('officer_id', 'is', null)
      .gte('start_time', now.toISOString())
      .order('start_time', { ascending: true });
    if (sErr) throw sErr;

    const byOfficer = new Map();
    for (const s of data || []) {
      if (!s.officer || s.officer.active === false) continue;
      if (!toE164(s.officer.phone) && !s.officer.email) continue;
      if ((s.notices || []).some(n => n.kind === 'rostered' && n.officer_id === s.officer.id)) continue;
      if (!byOfficer.has(s.officer.id)) byOfficer.set(s.officer.id, []);
      byOfficer.get(s.officer.id).push(s);
    }

    for (const pending of byOfficer.values()) {
      if (!noticeDue(pending, now)) continue;
      const { officer } = pending[0];
      const to = toE164(officer.phone);
      const details = { firstName: officer.first_name, companyName: c.name, emailed: !!officer.email };
      const body = noticeText({ ...details, shifts: pending });
      // Record first: the unique key means only one process ever announces a shift.
      const { data: claimed, error: insErr } = await supabase.from('shift_reminders')
        .upsert(pending.map(s => ({ company_id: c.id, shift_id: s.id, officer_id: officer.id, kind: 'rostered', sent_to: to || officer.email, body })),
          { onConflict: 'shift_id,officer_id,kind', ignoreDuplicates: true })
        .select('shift_id');
      if (insErr) { console.error('[roster-notices] could not record:', insErr.message); continue; }
      const mine = new Set((claimed || []).map(r => r.shift_id));
      const shifts = pending.filter(s => mine.has(s.id));
      if (!shifts.length) continue;
      if (to) await sendSms({ to, body: noticeText({ ...details, shifts }) });
      if (officer.email) await sendEmail({ to: officer.email, ...noticeEmail({ ...details, shifts }) });
      sent++;
    }
  }
  if (sent) console.log(`[roster-notices] ${sent} sent`);
  return { sent };
}

function start() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runRosterNotices(); } catch (e) { console.error('[roster-notices] failed:', e.message); }
    running = false;
  };
  setTimeout(tick, 90 * 1000);
  setInterval(tick, TICK_MS);
}

module.exports = { start, runRosterNotices, noticeDue, noticeText, noticeEmail };
