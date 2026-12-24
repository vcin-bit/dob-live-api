// Sends a copy of each new vehicle report to VCIN. Off unless all three settings are present:
//   VCIN_LINK_URL         the VCIN address to send to
//   VCIN_LINK_SECRET      shared with VCIN's server
//   VCIN_LINK_COMPANY_ID  the one DOB Live company whose reports are sent
// The description, photos and officer's name are never sent.
// checkInVcin asks VCIN for its alert on one plate. The answer is shown to the officer and must
// never be saved, logged or emailed here: VCIN could not correct or remove a copy.
const supabase = require('../lib/supabase');

const TIMEOUT_MS = 60 * 1000; // VCIN's server can take a while to wake up
const CHECK_TIMEOUT_MS = 8 * 1000; // an officer is waiting for this one
const RETRY_AFTER_MS = [30 * 1000, 5 * 60 * 1000];

// A real plate has letters and numbers. "NA", "UNKNOWN" and "NO PLATES" are not sent.
function plateToSend(value) {
  const plate = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return plate.length >= 2 && plate.length <= 8 && /[A-Z]/.test(plate) && /\d/.test(plate) ? plate : null;
}

function post(url, body, timeout) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.VCIN_LINK_SECRET}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
}

async function send(report) {
  const response = await post(process.env.VCIN_LINK_URL, report, TIMEOUT_MS);
  if (response.ok) return;
  const error = new Error(`VCIN answered ${response.status}`);
  error.final = response.status >= 400 && response.status < 500 && response.status !== 429;
  throw error;
}

// Called after an entry is saved. Never throws: the officer's entry is already saved and must
// not be affected. VCIN ignores a report it already has, so trying again is safe.
async function sendToVcin(log, retryAfter = RETRY_AFTER_MS) {
  try {
    const { VCIN_LINK_URL, VCIN_LINK_SECRET, VCIN_LINK_COMPANY_ID } = process.env;
    if (!VCIN_LINK_URL || !VCIN_LINK_SECRET || !VCIN_LINK_COMPANY_ID) return;
    if (log.log_type !== 'VEHICLE_CHECK' || log.company_id !== VCIN_LINK_COMPANY_ID || !log.site_id) return;
    const details = log.type_data || {};
    const vrn = plateToSend(details.registration);
    if (!vrn) return;

    const { data: site, error } = await supabase.from('sites').select('name').eq('id', log.site_id).eq('company_id', log.company_id).single();
    if (error) throw error;

    const report = {
      report_id: log.id,
      vrn,
      vehicle_type: details.vehicle_type,
      site_name: site.name,
      datetime: log.occurred_at,
      reported_to_police: details.police_reported === true,
      police_incident_number: details.police_reported === true ? details.police_incident_number || null : null,
    };
    for (let attempt = 0; ; attempt++) {
      try { return await send(report); }
      catch (e) {
        if (e.final || attempt >= retryAfter.length) throw e;
        await new Promise(resolve => setTimeout(resolve, retryAfter[attempt]));
      }
    }
  } catch (e) {
    console.error(`[vcin-link] report ${log?.id} was not sent:`, e.message);
  }
}

// What VCIN says about a plate, for the officer who is signed in, at the site they are on shift at.
// status: off | off_shift | not_a_plate | limit | unavailable | ok. Never throws. "unavailable" must never
// be shown as if nothing is known about the vehicle.
async function checkInVcin(registration, user) {
  const { VCIN_LINK_URL, VCIN_LINK_SECRET, VCIN_LINK_COMPANY_ID } = process.env;
  if (!VCIN_LINK_URL || !VCIN_LINK_SECRET || !VCIN_LINK_COMPANY_ID || user.company_id !== VCIN_LINK_COMPANY_ID) return { status: 'off' };
  try {
    const vrn = plateToSend(registration);
    if (!vrn) return { status: 'not_a_plate' };

    const { data: shift, error } = await supabase.from('shifts').select('site:sites(name)')
      .eq('company_id', user.company_id).eq('officer_id', user.id).eq('status', 'ACTIVE')
      .gte('start_time', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()) // not one somebody forgot to end
      .order('start_time', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!shift?.site?.name) return { status: 'off_shift' };

    const response = await post(new URL('vehicle-alerts', VCIN_LINK_URL), { vrn, site_name: shift.site.name, checked_by: user.id }, CHECK_TIMEOUT_MS);
    if (response.status === 429) return { status: 'limit' };
    if (!response.ok) throw new Error(`VCIN answered ${response.status}`);
    const { site_matched, banned, alert } = await response.json();
    if (typeof site_matched !== 'boolean' || typeof banned !== 'boolean' || (alert !== null && !Number.isInteger(alert?.level))) throw new Error('VCIN gave an answer that makes no sense');
    return { status: 'ok', site_matched, banned, alert };
  } catch (e) {
    console.error('[vcin-link] a plate check failed:', e.message);
    return { status: 'unavailable' };
  }
}

module.exports = { sendToVcin, plateToSend, checkInVcin };
