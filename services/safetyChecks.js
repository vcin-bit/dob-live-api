// Safety check calls: finds officers on duty whose check is overdue and works up the alert steps.
// shifts.safety_alert_level: 0 = clear, 1 = officer texted, 2 = officer called, 3 = called again, 4 = control told.
//
// Runs on a timer inside the API every five minutes. Each step is claimed on the shift row before
// anything is sent, so two runs at the same moment can never send the same alert twice.
const supabase = require('../lib/supabase');
const { sendEmail } = require('./notifications');
const { sosSinceLastCheck, isRealCheck } = require('./sosQuiet');

const ESCALATION_PHONE = process.env.ESCALATION_PHONE_1 || '+447587865219';
const OFFICE_EMAIL = process.env.CONTROL_OFFICE_EMAIL || 'david@risksecured.co.uk';
const TICK_MS = 5 * 60 * 1000;
const RETRY_MS = 15 * 1000;          // three tries take about a minute at most
const QUERY_TIMEOUT_MS = 8 * 1000;
const REPEAT_WARNING_MS = 30 * 60 * 1000;
const STEP_GAP_MS = 4 * 60 * 1000;     // least time between steps to the officer; control never waits
const UNSENT_AFTER_MS = 2 * 60 * 1000; // a claim for control with no log to show for it by now was never sent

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

// Move a shift on, but only if the row is still exactly as we read it. False means another run
// got there first. Uses .eq and .is only: the database layer rejects .or on an update.
async function claim(shift, to, at) {
  const same = (q, col) => (shift[col] == null ? q.is(col, null) : q.eq(col, shift[col]));
  let q = supabase.from('shifts').update({ safety_alert_level: to, last_safety_alert_at: at }).eq('id', shift.id);
  q = same(same(q, 'safety_alert_level'), 'last_safety_alert_at');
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

const DUE_EMAIL = `<p>Your DOB Live safety check is due.</p>
<p>Please open DOB Live and do your safety check now: <a href="https://app.doblive.co.uk">app.doblive.co.uk</a></p>
<p>If you have just done it, ignore this email.</p>
<p>Risk Secured control room</p>`;

const emailed = new Map(); // shift id -> the check the officer was emailed about, so each late check gets one email
const told = new Map(); // shift id -> when control was last told, so a failed save can't repeat it over and over
const owed = new Set(); // shift ids where we know control was claimed for but not reached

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
    .in('log_type', ['WELFARE_CHECK', 'EMERGENCY'])
    .gte('occurred_at', shiftStart.toISOString())
    .order('occurred_at', { ascending: false })
    .limit(40));
  const lastCheck = (lastChecks || []).find(isRealCheck);
  const minsSinceLastCheck = (now - (lastCheck ? new Date(lastCheck.occurred_at) : shiftStart)) / 60000;

  if (minsSinceLastCheck < 60) {
    if (level > 0 && lastCheck) await claim(shift, 0, null);
    told.delete(shift.id); owed.delete(shift.id); emailed.delete(shift.id);
    return;
  }

  const minsOverdue = Math.floor(minsSinceLastCheck - 60);
  results.overdue++;
  const sinceLastStep = shift.last_safety_alert_at ? now - new Date(shift.last_safety_alert_at) : Infinity;
  // After an SOS a text, call or email could give away an officer who is hiding. Only control is told.
  const afterSos = sosSinceLastCheck(lastChecks);
  const canRing = twilio && officerPhone && !afterSos;
  const tooSoon = level > 0 && sinceLastStep < STEP_GAP_MS;

  // A free nudge as soon as the check is due, before any paid text. It is never waited for and its
  // failure is never reported as a fault, so it can't hold up or change the alerts below.
  const dueSince = +(lastCheck ? new Date(lastCheck.occurred_at) : shiftStart);
  if (shift.officer.email && !afterSos && minsOverdue < 20 && level < 4 && emailed.get(shift.id) !== dueSince) {
    emailed.set(shift.id, dueSince);
    attempt('email to officer', async () => {
      if (await sendEmail({ to: shift.officer.email, subject: 'Your safety check is due now', html: DUE_EMAIL }) !== true) throw new Error('not sent');
    }).then(ok => { if (!ok && emailed.get(shift.id) === dueSince) emailed.delete(shift.id); }); // the next pass tries again
  }

  if (minsOverdue >= 5 && level < 1 && canRing) {
    if (!await claim(shift, 1, at)) return;
    await attempt('text to officer', () => sms(twilio, officerPhone, `Risk Secured NCC: ${officerName}, your safety check is overdue. Please open the DOB Live app and complete your safety check now.`));
    results.alerts++;
  } else if (minsOverdue >= 10 && level < 2 && canRing) {
    if (tooSoon || !await claim(shift, 2, at)) return;
    await attempt('call to officer', () => call(twilio, officerPhone, `This is Risk Secured national command centre. ${officerName}, your safety check is ${minsOverdue} minutes overdue. Please open the DOB Live app and complete your safety check immediately.`));
    results.alerts++;
  } else if (minsOverdue >= 15 && level < 3 && canRing) {
    if (tooSoon || !await claim(shift, 3, at)) return;
    await attempt('second call to officer', () => call(twilio, officerPhone, `This is Risk Secured national command centre. Final attempt. ${officerName}, your safety check is now ${minsOverdue} minutes overdue. If you do not respond, your manager will be contacted immediately.`));
    results.alerts++;
  } else if (minsOverdue >= 20) {
    // The missed check log is the receipt that control was told. At level 4 without one, the alert
    // was claimed but never sent (a restart, or texts being down), so it is sent now.
    if (level >= 4) {
      const receipt = (lastChecks || []).some(l => l.type_data?.auto_escalated === true
        && new Date(l.occurred_at) >= new Date(shift.last_safety_alert_at || 0));
      if (receipt) { told.delete(shift.id); owed.delete(shift.id); return; }
      if (!owed.has(shift.id) && sinceLastStep < UNSENT_AFTER_MS) return;
    }
    await escalateToControl(shift, { now, at, twilio, officerName, siteName, minsOverdue, afterSos, results });
  }
}

async function escalateToControl(shift, { now, at, twilio, officerName, siteName, minsOverdue, afterSos, results }) {
  const tried = afterSos ? 'They pressed SOS earlier, so their phone has been kept quiet.' : '3 contact attempts failed.';
  const triedAloud = afterSos ? 'They pressed S O S earlier, so their phone has been kept quiet.' : 'Three contact attempts have failed.';
  if (!twilio) throw new Error('control not told: texts and calls are not set up');

  // Telling control twice is better than not at all: if the claim fails we can't know whether it
  // was saved, so control is told anyway and the failure is still reported.
  let claimError = null;
  try { if (!await claim(shift, 4, at)) return; } catch (e) { claimError = e; }

  if (now - (told.get(shift.id) || 0) >= REPEAT_WARNING_MS) {
    const texted = await attempt('text to control', () => sms(twilio, ESCALATION_PHONE, `Risk Secured NCC ALERT: ${officerName} at ${siteName} — safety check ${minsOverdue} mins overdue. ${tried} Immediate welfare check required.`));
    const called = await attempt('call to control', () => call(twilio, ESCALATION_PHONE, `This is Risk Secured emergency national command centre. Officer ${officerName} at ${siteName} has failed to make their scheduled safety check. ${minsOverdue} minutes overdue. ${triedAloud} Immediate welfare check required. Repeating. Officer ${officerName} at ${siteName}. Immediate action required.`));
    if (!texted && !called) {
      owed.add(shift.id); // the next try sends it, without waiting
      throw new Error('control not told: text and call both failed');
    }
    told.set(shift.id, +now);
    results.alerts++;
  }
  owed.delete(shift.id);
  if (claimError) throw claimError;
  await must('log missed check', supabase.from('occurrence_logs').insert({
    company_id: shift.officer.company_id,
    site_id: shift.site_id, shift_id: shift.id,
    officer_id: shift.officer.id, log_type: 'WELFARE_CHECK',
    title: `⚠ Missed Safety Check — ${officerName}`,
    description: `Officer safety check overdue by ${minsOverdue} minutes. ${tried} Escalated to control.`,
    occurred_at: at,
    type_data: { missed_check: true, minutes_overdue: minsOverdue, auto_escalated: true },
  }));
  told.delete(shift.id); // the log is the receipt from here on
}

// One pass over everyone on duty. Returns counts only. Throws if any part could not be done,
// but only after every other officer has been looked at.
async function runSafetyChecks(now = new Date()) {
  const results = { checked: 0, overdue: 0, alerts: 0 };
  const twilio = getTwilio();
  const shifts = await must('read active shifts', supabase
    .from('shifts')
    .select('*, officer:users!shifts_officer_id_fkey(id, first_name, last_name, phone, email, company_id), site:sites(id, name)')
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

// By text and by email, so the warning still gets out when it's the texts that are down
async function warnControl(subject, body) {
  const twilio = getTwilio();
  const texted = !!twilio && await attempt('warning text to control', () => sms(twilio, ESCALATION_PHONE, body));
  let emailed = false;
  try { emailed = await sendEmail({ to: OFFICE_EMAIL, subject, html: `<p>${body}</p>` }) === true; } catch (e) { console.error(`[safety-check] warning email failed: ${e.message}`); }
  return texted || emailed;
}

// Three tries in about a minute. If all fail, control is texted and emailed, and again every 30 minutes until it works.
async function tick({ retryMs = RETRY_MS, now = () => Date.now() } = {}) {
  if (running) return;
  running = true;
  try {
    for (let tries = 1; tries <= 3; tries++) {
      try {
        await runSafetyChecks(new Date(now()));
        if (warnedAt && await warnControl('DOB Live safety checks are working again', 'Risk Secured NCC: DOB Live safety checks are working again.')) warnedAt = 0;
        return;
      } catch (e) {
        console.error(`[safety-check] try ${tries} of 3 failed: ${e.message}`);
        if (tries < 3) await new Promise(r => setTimeout(r, retryMs));
      }
    }
    if (now() - warnedAt >= REPEAT_WARNING_MS
      && await warnControl('URGENT: DOB Live safety checks are not working', 'Risk Secured NCC ALERT: DOB Live safety checks are not working properly. Missed checks may not be picked up. Please ring officers on duty until told it is working again.')) {
      warnedAt = now();
    }
  } finally { running = false; }
}

function start() {
  setTimeout(tick, 15 * 1000);
  setInterval(tick, TICK_MS);
}

module.exports = { start, tick, runSafetyChecks, ESCALATION_PHONE };
