// Safety check calls: finds officers on duty whose check is overdue and works up the alert steps.
// shifts.safety_alert_level: 0 = clear, 1 = officer texted, 2 = officer called, 3 = called again, 4 = control told.
//
// Runs on a timer inside the API every five minutes. Each step is claimed on the shift row before
// anything is sent, so two runs at the same moment can never send the same alert twice.
const supabase = require('../lib/supabase');

const ESCALATION_PHONE = process.env.ESCALATION_PHONE_1 || '+447587865219';
const TICK_MS = 5 * 60 * 1000;
const RETRY_MS = 15 * 1000;          // three tries take about a minute at most
const QUERY_TIMEOUT_MS = 8 * 1000;
const REPEAT_WARNING_MS = 30 * 60 * 1000;

function getTwilio() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return null;
  return require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

const e164 = phone => (phone ? (phone.startsWith('+') ? phone : `+44${phone.replace(/^0/, '')}`) : null);

// The database client reports a failure in the answer rather than throwing, so an unchecked
// failure reads as "nothing found". Every read and write here goes through this.
async function must(what, query) {
  let timer;
  try {
    const result = await Promise.race([
      query,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), QUERY_TIMEOUT_MS); }),
    ]);
    if (result?.error) throw new Error(result.error.message || 'database error');
    return result?.data;
  } catch (e) {
    throw new Error(`${what}: ${e.message}`);
  } finally { clearTimeout(timer); }
}

// Move a shift from one level to the next. False means another run got there first.
async function moveLevel(shift, from, to, at) {
  let q = supabase.from('shifts').update({ safety_alert_level: to, last_safety_alert_at: at }).eq('id', shift.id);
  q = from ? q.eq('safety_alert_level', from) : q.or('safety_alert_level.is.null,safety_alert_level.eq.0');
  const rows = await must('update alert level', q.select('id'));
  return (rows || []).length > 0;
}

async function attempt(label, send) {
  try { await send(); return true; } catch (e) { console.error(`[safety-check] ${label} failed: ${e.message}`); return false; }
}

const sms = (twilio, to, body) => twilio.messages.create({ body, from: process.env.TWILIO_PHONE_NUMBER, to });
const call = (twilio, to, words) => twilio.calls.create({
  twiml: `<Response><Say voice="Polly.Amy" language="en-GB">${words}</Say></Response>`,
  from: process.env.TWILIO_PHONE_NUMBER, to,
});

const toldWithoutClaim = new Map(); // shift id -> when control was told although the level could not be saved

async function checkShift(shift, now, twilio, results) {
  const officerName = `${shift.officer.first_name} ${shift.officer.last_name}`;
  const siteName = shift.site?.name || 'Unknown site';
  const officerPhone = e164(shift.officer.phone);
  const level = shift.safety_alert_level || 0;
  const at = now.toISOString();

  // Rolling timer: 60 mins since the last check call this shift (or the start if none)
  const shiftStart = new Date(shift.checked_in_at || shift.start_time);
  const lastChecks = await must('read last checks', supabase
    .from('occurrence_logs')
    .select('occurred_at, type_data')
    .eq('officer_id', shift.officer.id)
    .eq('log_type', 'WELFARE_CHECK')
    .gte('occurred_at', shiftStart.toISOString())
    .order('occurred_at', { ascending: false })
    .limit(5));
  const lastCheck = (lastChecks || []).find(l => l.type_data?.check_call === true && !l.type_data?.missed_check);
  const minsSinceLastCheck = (now - (lastCheck ? new Date(lastCheck.occurred_at) : shiftStart)) / 60000;

  if (minsSinceLastCheck < 60) {
    if (level > 0 && lastCheck) await moveLevel(shift, level, 0, null);
    return;
  }

  const minsOverdue = Math.floor(minsSinceLastCheck - 60);
  results.overdue++;

  if (minsOverdue >= 5 && level < 1 && twilio && officerPhone) {
    if (!await moveLevel(shift, level, 1, at)) return;
    await attempt('text to officer', () => sms(twilio, officerPhone, `Risk Secured NCC: ${officerName}, your safety check is overdue. Please open the DOB Live app and complete your safety check now.`));
    results.alerts++;
  } else if (minsOverdue >= 10 && level < 2 && twilio && officerPhone) {
    if (!await moveLevel(shift, level, 2, at)) return;
    await attempt('call to officer', () => call(twilio, officerPhone, `This is Risk Secured national command centre. ${officerName}, your safety check is ${minsOverdue} minutes overdue. Please open the DOB Live app and complete your safety check immediately.`));
    results.alerts++;
  } else if (minsOverdue >= 15 && level < 3 && twilio && officerPhone) {
    if (!await moveLevel(shift, level, 3, at)) return;
    await attempt('second call to officer', () => call(twilio, officerPhone, `This is Risk Secured national command centre. Final attempt. ${officerName}, your safety check is now ${minsOverdue} minutes overdue. If you do not respond, your manager will be contacted immediately.`));
    results.alerts++;
  } else if (minsOverdue >= 20 && level < 4) {
    if (!twilio) throw new Error('control not told: texts and calls are not set up');
    // Telling control twice is better than not at all: if the claim itself fails we can't know
    // whether it was saved, so control is told anyway, once, and the failure is still reported.
    let claimError = null;
    try { if (!await moveLevel(shift, level, 4, at)) return; } catch (e) { claimError = e; }
    if (claimError && now - (toldWithoutClaim.get(shift.id) || 0) < REPEAT_WARNING_MS) throw claimError;
    const texted = await attempt('text to control', () => sms(twilio, ESCALATION_PHONE, `Risk Secured NCC ALERT: ${officerName} at ${siteName} — safety check ${minsOverdue} mins overdue. 3 contact attempts failed. Immediate welfare check required.`));
    const called = await attempt('call to control', () => call(twilio, ESCALATION_PHONE, `This is Risk Secured emergency national command centre. Officer ${officerName} at ${siteName} has failed to make their scheduled safety check. ${minsOverdue} minutes overdue. Three contact attempts have failed. Immediate welfare check required. Repeating. Officer ${officerName} at ${siteName}. Immediate action required.`));
    if (!texted && !called) {
      // Nobody was told, so hand the step back and let the next try send it
      if (!claimError) await moveLevel(shift, 4, level, shift.last_safety_alert_at || null);
      throw new Error('control not told: text and call both failed');
    }
    results.alerts++;
    if (claimError) { toldWithoutClaim.set(shift.id, +now); throw claimError; }
    await must('log missed check', supabase.from('occurrence_logs').insert({
      company_id: shift.officer.company_id,
      site_id: shift.site_id, shift_id: shift.id,
      officer_id: shift.officer.id, log_type: 'WELFARE_CHECK',
      title: `⚠ Missed Safety Check — ${officerName}`,
      description: `Officer safety check overdue by ${minsOverdue} minutes. 3 contact attempts failed. Escalated to control.`,
      occurred_at: at,
      type_data: { missed_check: true, minutes_overdue: minsOverdue, auto_escalated: true },
    }));
  }
}

// One pass over everyone on duty. Returns counts only. Throws if any part could not be done,
// but only after every other officer has been looked at.
async function runSafetyChecks(now = new Date()) {
  const results = { checked: 0, overdue: 0, alerts: 0 };
  const twilio = getTwilio();
  const shifts = await must('read active shifts', supabase
    .from('shifts')
    .select('*, officer:users!shifts_officer_id_fkey(id, first_name, last_name, phone, company_id), site:sites(id, name)')
    .eq('status', 'ACTIVE'));

  const problems = [];
  for (const shift of shifts || []) {
    if (!shift.officer?.id || !shift.officer?.first_name) continue;
    // A manager can mark a single shift as not needing safety check calls
    if (shift.check_calls_required === false) continue;
    results.checked++;
    try { await checkShift(shift, now, twilio, results); } catch (e) { problems.push(e.message); }
  }
  if (problems.length) throw new Error(problems.join('; '));
  return results;
}

let running = false;
let warnedAt = 0;

async function tellControl(body) {
  const twilio = getTwilio();
  if (!twilio) return false;
  return attempt('warning text to control', () => sms(twilio, ESCALATION_PHONE, body));
}

// Three tries in about a minute. If all fail, control is texted, and again every 30 minutes until it works.
async function tick({ retryMs = RETRY_MS, now = () => Date.now() } = {}) {
  if (running) return;
  running = true;
  try {
    for (let tries = 1; tries <= 3; tries++) {
      try {
        await runSafetyChecks(new Date(now()));
        if (warnedAt && await tellControl('Risk Secured NCC: DOB Live safety checks are working again.')) warnedAt = 0;
        return;
      } catch (e) {
        console.error(`[safety-check] try ${tries} of 3 failed: ${e.message}`);
        if (tries < 3) await new Promise(r => setTimeout(r, retryMs));
      }
    }
    if (now() - warnedAt >= REPEAT_WARNING_MS
      && await tellControl('Risk Secured NCC ALERT: DOB Live safety checks are not working properly. Missed checks may not be picked up. Please ring officers on duty until told it is working again.')) {
      warnedAt = now();
    }
  } finally { running = false; }
}

function start() {
  setTimeout(tick, 15 * 1000);
  setInterval(tick, TICK_MS);
}

module.exports = { start, tick, runSafetyChecks, ESCALATION_PHONE };
