// Shift reminders: a text to each officer before a rostered shift.
//   - A shift starting at midday or later: two hours before it starts.
//   - A shift starting in the morning: at 21:00 the evening before.
// Each send is recorded in shift_reminders first, which also stops a reminder going out
// twice. Off for a company until companies.shift_reminders_enabled is true.
//
// Runs inside the API on a five-minute check. Each reminder has a window rather than an
// exact minute, so a restart or a slow check does not lose it.

const supabase = require('../lib/supabase');
const { sendSms } = require('./notifications');

const TICK_MS = 5 * 60 * 1000;
const TZ = 'Europe/London';

// London wall-clock parts of a moment
function london(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), time: `${p.hour}:${p.minute}` };
}
const dayLabel = d => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d);

function toE164(phone) {
  const p = String(phone || '').replace(/[\s()-]/g, '');
  if (!p) return null;
  if (p.startsWith('+')) return p;
  if (p.startsWith('00')) return `+${p.slice(2)}`;
  return `+44${p.replace(/^0/, '')}`;
}

// Which reminder, if any, is due for this shift right now
function reminderDue(shift, now = new Date()) {
  const start = new Date(shift.start_time);
  const minsToStart = (start - now) / 60000;
  if (london(start).hour >= 12) {
    // Two hours before; still worth sending if we are late, but not in the last half hour
    return minsToStart <= 120 && minsToStart >= 30 ? 'two_hours_before' : null;
  }
  // Morning shift tomorrow: send between 21:00 and 23:00 tonight
  const n = london(now);
  const tomorrow = london(new Date(now.getTime() + 24 * 60 * 60 * 1000)).date;
  return n.hour >= 21 && n.hour < 23 && london(start).date === tomorrow ? 'evening_before' : null;
}

function reminderText(kind, { firstName, siteName, companyName, shift }) {
  const start = new Date(shift.start_time);
  const from = london(start).time;
  const hours = shift.end_time ? `${from}-${london(new Date(shift.end_time)).time}` : `from ${from}`;
  const site = siteName || 'your site';
  const sign = (companyName || 'Your control room').replace(/\s+(ltd|limited)\.?$/i, '');
  if (kind === 'evening_before') {
    return `Hi ${firstName}, a friendly reminder you're on shift tomorrow (${dayLabel(start)}) at ${site}, ${hours}. Have a good evening. ${sign}`;
  }
  const when = london(start).hour >= 17 ? 'tonight' : 'today';
  return `Hi ${firstName}, a friendly reminder you're on shift ${when} at ${site}, ${hours}. Have a safe shift. ${sign}`;
}

async function runShiftReminders(now = new Date()) {
  const { data: companies, error } = await supabase.from('companies').select('id, name').eq('shift_reminders_enabled', true);
  if (error) throw error;
  let sent = 0;
  for (const c of companies || []) {
    const { data: shifts, error: sErr } = await supabase
      .from('shifts')
      .select('id, start_time, end_time, officer:users!shifts_officer_id_fkey(id, first_name, phone, active), site:sites(id, name)')
      .eq('company_id', c.id)
      .eq('status', 'SCHEDULED')
      .not('officer_id', 'is', null)
      .gte('start_time', now.toISOString())
      .lte('start_time', new Date(now.getTime() + 36 * 60 * 60 * 1000).toISOString());
    if (sErr) throw sErr;
    for (const shift of shifts || []) {
      const kind = reminderDue(shift, now);
      const to = toE164(shift.officer?.phone);
      if (!kind || !to || shift.officer?.active === false) continue;
      const body = reminderText(kind, { firstName: shift.officer.first_name, siteName: shift.site?.name, companyName: c.name, shift });
      // Record first: the unique key means only one process ever sends this reminder.
      const { error: insErr } = await supabase.from('shift_reminders')
        .insert({ company_id: c.id, shift_id: shift.id, officer_id: shift.officer.id, kind, sent_to: to, body });
      if (insErr) continue;
      await sendSms({ to, body });
      sent++;
    }
  }
  if (sent) console.log(`[shift-reminders] ${sent} sent`);
  return { sent };
}

// Test texts: a row added to shift_reminders with kind 'test' and status 'queued' is sent
// on the next check, whether or not reminders are switched on for the company.
async function sendQueuedTests() {
  const { data: queued, error } = await supabase.from('shift_reminders')
    .select('id, sent_to, body').eq('kind', 'test').eq('status', 'queued');
  if (error) throw error;
  for (const row of queued || []) {
    // Claim the row first so only one process sends it.
    const { data: claimed } = await supabase.from('shift_reminders')
      .update({ status: 'sent', sent_at: new Date().toISOString() })
      .eq('id', row.id).eq('status', 'queued').select('id');
    if (!claimed || claimed.length === 0 || !row.sent_to || !row.body) continue;
    await sendSms({ to: row.sent_to, body: row.body });
    console.log('[shift-reminders] test text sent');
  }
}

function start() {
  const tick = () => {
    runShiftReminders().catch(e => console.error('[shift-reminders] failed:', e.message));
    sendQueuedTests().catch(e => console.error('[shift-reminders] test failed:', e.message));
  };
  setTimeout(tick, 90 * 1000);
  setInterval(tick, TICK_MS);
}

module.exports = { start, runShiftReminders, sendQueuedTests, reminderDue, reminderText, toE164, london, dayLabel };
