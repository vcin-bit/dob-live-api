// Patrol alerts: if nobody at a site has finished a patrol for patrol_alert_minutes (or the
// site's patrol frequency, if that is blank), everyone on duty there is texted. The officer app shows the same thing from
// GET /api/patrols/due. Off for a site until site_playbooks.patrol_alerts_enabled is true.
//
// Runs on its own five-minute timer inside the API, apart from the safety checks, so a fault here
// can never hold those up. Each text is recorded in patrol_alerts first, which also stops it
// going out twice. If still no patrol is done, the text goes again after another full gap.
const supabase = require('../lib/supabase');
const { toE164 } = require('./shiftReminders');
const { sosSinceLastCheck } = require('./sosQuiet');

const TICK_MS = 5 * 60 * 1000;
const MIN = 60 * 1000;
const SETTLE_IN_MINS = 30;    // officers who have just come on duty get this long before their first alert
const IN_PROGRESS_MINS = 60;  // a patrol left running for longer than this was probably never ended

function getTwilio() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return null;
  return require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

async function rows(what, query) {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message || 'database error'}`);
  return data || [];
}

// When the next patrol is due. sessions: the site's recent patrols. onDuty: its ACTIVE shifts.
function patrolStatus({ sessions, onDuty, gapMins, minMins, ignoreShort }, now = new Date()) {
  if (!onDuty.length) return null;
  // Rounded the same way as the "Patrol completed in N minutes" log the officer sees
  const lasted = s => Math.round((new Date(s.ended_at) - new Date(s.started_at)) / MIN);
  // 'ended' is a patrol closed by starting another one
  const ended = sessions.filter(s => ['completed', 'ended'].includes(s.status) && s.started_at && s.ended_at);
  const counts = ignoreShort ? minMins : 1; // under a minute is a patrol started by mistake
  const last = Math.max(0, ...ended.filter(s => lasted(s) >= counts).map(s => +new Date(s.ended_at)));
  const signOn = Math.min(...onDuty.map(s => +new Date(s.checked_in_at || s.start_time)));
  const due = last ? Math.max(last + gapMins * MIN, signOn + SETTLE_IN_MINS * MIN) : signOn + gapMins * MIN;
  return {
    due_at: new Date(due).toISOString(),
    gap_minutes: gapMins,
    min_minutes: minMins,
    in_progress: sessions.some(s => String(s.status).toLowerCase() === 'active' && now - new Date(s.started_at) < IN_PROGRESS_MINS * MIN),
    // A patrol was done since, but it was too short to count
    too_short: !!ignoreShort && ended.some(s => lasted(s) < counts && +new Date(s.ended_at) > Math.max(last, signOn)),
  };
}

async function siteStatus(playbook, now = new Date()) {
  const gapMins = playbook.patrol_alert_minutes || Math.round(Number(playbook.patrol_frequency_hours) * 60);
  if (!(gapMins > 0)) return { status: null, onDuty: [] };
  const active = await rows('read shifts', supabase.from('shifts')
    .select('id, start_time, end_time, checked_in_at, officer:users!shifts_officer_id_fkey(id, first_name, phone)')
    .eq('site_id', playbook.site_id).eq('company_id', playbook.company_id).eq('status', 'ACTIVE'));
  // Someone who forgot to sign off is not on duty any more, and must not be texted at home
  const onDuty = active.filter(s => !s.end_time || new Date(s.end_time) > now);
  if (!onDuty.length) return { status: null, onDuty };
  const sessions = await rows('read patrols', supabase.from('patrol_sessions')
    .select('started_at, ended_at, status')
    .eq('site_id', playbook.site_id).eq('company_id', playbook.company_id)
    .gte('started_at', new Date(now - 24 * 60 * MIN).toISOString())
    .order('started_at', { ascending: false }).limit(200));
  return { status: patrolStatus({ sessions, onDuty, gapMins, minMins: playbook.patrol_min_minutes || 1, ignoreShort: playbook.patrol_short_ignored }, now), onDuty };
}

function alertText({ firstName, siteName, status }) {
  const min = status.min_minutes;
  const length = min > 1 ? (status.too_short ? ` The last one was under ${min} minutes, so it doesn't count.` : ` It must last at least ${min} minutes.`) : '';
  return `Hi ${firstName}, a patrol is due now at ${siteName || 'your site'}.${length} Please start one in DOB Live.`;
}

async function runPatrolAlerts(now = new Date()) {
  const playbooks = await rows('read sites', supabase.from('site_playbooks')
    .select('site_id, company_id, patrol_frequency_hours, patrol_alert_minutes, patrol_min_minutes, patrol_short_ignored, site:sites(id, name)')
    .eq('patrol_alerts_enabled', true));
  const twilio = getTwilio();
  let sent = 0;
  const problems = [];
  for (const playbook of playbooks) {
    try {
      const { status, onDuty } = await siteStatus(playbook, now);
      const late = status ? now - new Date(status.due_at) : -1;
      if (late < 0 || status.in_progress || !twilio) continue;
      const gap = status.gap_minutes * MIN;
      const dueAt = new Date(+new Date(status.due_at) + Math.floor(late / gap) * gap).toISOString();
      for (const shift of onDuty) {
        const to = toE164(shift.officer?.phone);
        if (!to || now - new Date(shift.checked_in_at || shift.start_time) < SETTLE_IN_MINS * MIN) continue;
        const recent = await rows('read safety logs', supabase.from('occurrence_logs')
          .select('occurred_at, type_data')
          .eq('officer_id', shift.officer.id).in('log_type', ['WELFARE_CHECK', 'EMERGENCY'])
          .gte('occurred_at', new Date(shift.checked_in_at || shift.start_time).toISOString())
          .order('occurred_at', { ascending: false }).limit(40));
        if (sosSinceLastCheck(recent)) continue;
        const body = alertText({ firstName: shift.officer.first_name, siteName: playbook.site?.name, status });
        // Record first: the unique key means only one process ever sends this one
        const { data: saved, error } = await supabase.from('patrol_alerts')
          .insert({ company_id: playbook.company_id, site_id: playbook.site_id, shift_id: shift.id, officer_id: shift.officer.id, due_at: dueAt, body })
          .select('id');
        if (error) { if (error.code !== '23505') problems.push(`save alert: ${error.message}`); continue; }
        try {
          await twilio.messages.create({ body, from: process.env.TWILIO_PHONE_NUMBER, to });
          sent++;
        } catch (e) {
          problems.push(`text: ${e.message}`);
          await supabase.from('patrol_alerts').delete().eq('id', saved[0].id); // so the next check tries again
        }
      }
    } catch (e) { problems.push(e.message); }
  }
  if (sent) console.log(`[patrol-alerts] ${sent} sent`);
  if (problems.length) throw new Error(problems.join('; '));
  return { sent };
}

let running = false;
function start() {
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runPatrolAlerts(); } catch (e) { console.error('[patrol-alerts] failed:', e.message); } finally { running = false; }
  };
  setTimeout(tick, 2 * MIN);
  setInterval(tick, TICK_MS);
}

module.exports = { start, runPatrolAlerts, siteStatus, patrolStatus, alertText };
