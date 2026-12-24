const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { sendSms, sendEmail } = require('../services/notifications');
const { runSafetyChecks, ESCALATION_PHONE } = require('../services/safetyChecks');


const OFFICE_EMAIL = process.env.CONTROL_OFFICE_EMAIL || 'david@risksecured.co.uk';

// The database client reports a failure in its answer rather than throwing. True only if it saved.
async function saved(what, query) {
  let timer;
  try {
    const { error } = await Promise.race([
      query,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), 8000); }),
    ]);
    if (error) throw new Error(error.message || 'database error');
    return true;
  } catch (e) { console.error(`[escalation] ${what} failed: ${e.message}`); return false; } finally { clearTimeout(timer); }
}

// getTwilio kept locally: escalation also makes voice calls (twilio.calls.create)
// which require the raw Twilio client beyond what the shared sendSms helper covers.
function getTwilio() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return null;
  return require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

// POST /api/escalation/check-call — officer makes a check call with PIN
router.post('/check-call', authenticate, async (req, res, next) => {
  try {
    const { pin, lat, lng } = req.body;
    if (!pin) return res.status(400).json({ error: 'PIN required' });

    const officer = req.user;
    const isDuress = pin === officer.duress_pin;
    const isSafe = pin === officer.safe_pin;

    if (!isSafe && !isDuress) {
      return res.status(403).json({ error: 'Invalid PIN' });
    }

    // Duress: the alert goes first and doesn't wait for anything else, so a database fault can't
    // stop it and the officer's screen takes no longer than usual.
    if (isDuress) {
      triggerEscalation(officer, req.body.site_id, 'DURESS', `DURESS PIN entered by ${officer.first_name} ${officer.last_name}`, lat, lng)
        .catch(e => console.error('[escalation] duress alert failed:', e.message));
    }

    // Always log as OK (even duress — so attacker sees normal response)
    const isSaved = await saved('save check call', supabase.from('occurrence_logs').insert({
      company_id: officer.company_id,
      site_id: req.body.site_id || null,
      shift_id: req.body.shift_id || null,
      officer_id: officer.id,
      log_type: 'WELFARE_CHECK',
      title: `✓ Safety Check — ${officer.first_name} ${officer.last_name}`,
      description: `Officer safety check at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}. All OK.`,
      occurred_at: new Date().toISOString(),
      latitude: lat || null, longitude: lng || null,
      type_data: { check_call: true, duress: isDuress },
    }));

    // Never tell an officer a check was logged when it wasn't. Duress still sees the normal screen.
    if (!isSaved && !isDuress) {
      return res.status(503).json({ error: 'Your safety check was NOT saved. Please try again. If it still fails, ring the office.' });
    }

    // Reset safety alert level on the officer's own shift. The five-minute check also does this.
    if (isSaved && req.body.shift_id) {
      await saved('reset alert level', supabase.from('shifts').update({ safety_alert_level: 0, last_safety_alert_at: null }).eq('id', req.body.shift_id).eq('officer_id', officer.id));
    }

    // Always respond OK (officer sees normal confirmation)
    res.json({ success: true, message: 'Check call logged' });
  } catch (err) { next(err); }
});

// POST /api/escalation/panic — immediate panic button
router.post('/panic', authenticate, async (req, res, next) => {
  try {
    const officer = req.user;
    const { lat, lng, site_id, shift_id } = req.body;

    const alert = triggerEscalation(officer, site_id, 'PANIC', `PANIC BUTTON activated by ${officer.first_name} ${officer.last_name}`, lat, lng);

    await saved('save panic', supabase.from('occurrence_logs').insert({
      company_id: officer.company_id,
      site_id: site_id || null,
      shift_id: shift_id || null,
      officer_id: officer.id,
      log_type: 'EMERGENCY',
      title: `🚨 PANIC — ${officer.first_name} ${officer.last_name}`,
      description: `Officer activated panic button.`,
      occurred_at: new Date().toISOString(),
      latitude: lat || null, longitude: lng || null,
      type_data: { panic: true },
    }));

    const told = await alert;
    if (!told) return res.status(502).json({ error: 'SOS not sent' });

    res.json({ success: true, email_only: told === 'email' });
  } catch (err) { next(err); }
});

// POST /api/escalation/missed-check — called by cron or frontend when check call overdue
router.post('/missed-check', authenticate, async (req, res, next) => {
  try {
    const officer = req.user;
    const { site_id, shift_id, minutes_overdue } = req.body;

    await supabase.from('occurrence_logs').insert({
      company_id: officer.company_id,
      site_id: site_id || null,
      shift_id: shift_id || null,
      officer_id: officer.id,
      log_type: 'WELFARE_CHECK',
      title: `⚠ Missed Safety Check — ${officer.first_name} ${officer.last_name}`,
      description: `Officer safety check overdue by ${minutes_overdue || '?'} minutes.`,
      occurred_at: new Date().toISOString(),
      type_data: { missed_check: true, minutes_overdue },
    });

    // SMS to officer
    const twilio = getTwilio();
    if (twilio && officer.phone) {
      try {
        await twilio.messages.create({
          body: `DOB Live: Your check call is overdue. Please open the app and make your check call immediately.`,
          from: process.env.TWILIO_PHONE_NUMBER,
          to: officer.phone.startsWith('+') ? officer.phone : `+44${officer.phone.replace(/^0/, '')}`,
        });
      } catch (e) { console.error('SMS to officer failed:', e.message); }
    }

    // If 20+ mins overdue, auto-dial escalation
    if ((minutes_overdue || 0) >= 20) {
      await triggerEscalation(officer, site_id, 'MISSED_CHECK', `Check call overdue ${minutes_overdue} mins — ${officer.first_name} ${officer.last_name}`);
    }

    res.json({ success: true });
  } catch (err) { next(err); }
});

// GET /api/escalation/pins — officer gets their own PINs
router.get('/pins', authenticate, async (req, res, next) => {
  try {
    res.json({ safe_pin: req.user.safe_pin || null, duress_pin: req.user.duress_pin || null });
  } catch (err) { next(err); }
});

// PATCH /api/escalation/pins — officer sets their PINs
router.patch('/pins', authenticate, async (req, res, next) => {
  try {
    const { safe_pin, duress_pin } = req.body;
    if (safe_pin === duress_pin) return res.status(400).json({ error: 'Safe and duress PINs must be different' });
    const updates = {};
    if (safe_pin !== undefined) updates.safe_pin = safe_pin;
    if (duress_pin !== undefined) updates.duress_pin = duress_pin;
    await supabase.from('users').update(updates).eq('id', req.user.id);
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── What3Words lookup ────────────────────────────────────────────────────────
async function getW3W(lat, lng) {
  if (!lat || !lng) return null;
  const key = process.env.W3W_API_KEY || process.env.VITE_W3W_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`https://api.what3words.com/v3/convert-to-3wa?coordinates=${lat}%2C${lng}&language=en&format=json&key=${key}`, { signal: AbortSignal.timeout(3000) });
    const data = await res.json();
    return data.words || null;
  } catch { return null; }
}

// ── Escalation helper ───────────────────────────────────────────────────────
// Texts and rings control. If neither goes through, control is emailed instead.
// Answers 'phone' or 'email' for how control was told, or false if nothing got through.
async function triggerEscalation(officer, siteId, type, message, lat, lng) {
  // Site name and what3words are extras: neither may hold the alert up or stop it
  const [siteName, w3w] = await Promise.all([lookUpSiteName(siteId), getW3W(lat, lng)]);
  const hasGps = Number.isFinite(lat) && Number.isFinite(lng);
  const gps = hasGps ? `GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '';
  const locationInfo = w3w ? `Location: what 3 words: ${w3w.replace(/\./g, ', ')}` : gps;
  const smsLocation = w3w ? `Location: ///${w3w}` : gps;
  const fullMessage = `${message} at ${siteName}`;

  const twilio = getTwilio();
  if (!twilio) console.error('Twilio not configured');
  const send = async (what, fn) => {
    if (!twilio) return false;
    try { await fn(); console.log(`Escalation ${what} sent: ${type}`); return true; } catch (e) { console.error(`Escalation ${what} failed:`, e.message); return false; }
  };
  const [texted, called] = await Promise.all([
    send('SMS', () => twilio.messages.create({
      body: `Risk Secured NCC ALERT: ${fullMessage}. ${smsLocation}. Immediate action required.`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: ESCALATION_PHONE,
    })),
    send('call', () => twilio.calls.create({
      twiml: `<Response><Say voice="Polly.Amy" language="en-GB">This is Risk Secured emergency national command centre. ${fullMessage}. ${locationInfo}. Immediate welfare check required. Repeating. ${fullMessage}. ${locationInfo}.</Say></Response>`,
      from: process.env.TWILIO_PHONE_NUMBER,
      to: ESCALATION_PHONE,
    })),
  ]);
  if (texted || called) return 'phone';
  const safe = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const emailed = await sendEmail({
    to: OFFICE_EMAIL,
    subject: `URGENT: ${type} alert from DOB Live`,
    html: `<p><strong>${safe(fullMessage)}</strong></p><p>${safe(smsLocation)}</p><p>The text and call did not go through. Immediate action required.</p>`,
  });
  return emailed === true ? 'email' : false;
}

async function lookUpSiteName(siteId) {
  if (!siteId) return 'Unknown site';
  let timer;
  try {
    const { data } = await Promise.race([
      supabase.from('sites').select('name').eq('id', siteId).single(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer')), 3000); }),
    ]);
    return data?.name || 'Unknown site';
  } catch { return 'Unknown site'; } finally { clearTimeout(timer); }
}

// POST /api/escalation/cron-check — backup for the timer in services/safetyChecks.js, called every 5 mins.
// Safe to run alongside it: each alert step can only be claimed once. Answers with counts only.
router.post('/cron-check', async (req, res) => {
  try {
    res.json(await runSafetyChecks());
  } catch (err) { console.error('Cron check error:', err.message); res.status(500).json({ error: 'failed' }); }
});

// POST /api/escalation/test — temporary test endpoint
router.post('/test', authenticate, requireRole('SUPER_ADMIN', 'FD'), async (req, res) => {
  try {
    const twilio = getTwilio();
    if (!twilio) return res.status(500).json({ error: 'Twilio not configured', sid: process.env.TWILIO_ACCOUNT_SID ? 'SID set' : 'SID missing', phone: process.env.TWILIO_PHONE_NUMBER || 'missing' });

    const results = {};

    // Test SMS
    try {
      const sms = await twilio.messages.create({
        body: 'Risk Secured NCC TEST: Officer David Foster at Test Site has failed to make their scheduled safety check. Immediate welfare check required.',
        from: process.env.TWILIO_PHONE_NUMBER,
        to: ESCALATION_PHONE,
      });
      results.sms = { success: true, sid: sms.sid };
    } catch (e) { results.sms = { error: e.message }; }

    // Test call
    try {
      const call = await twilio.calls.create({
        twiml: '<Response><Say voice="Polly.Amy" language="en-GB">This is Risk Secured emergency national command centre. Officer David Foster at Test Site has failed to make their scheduled safety check. Immediate welfare check required.</Say></Response>',
        from: process.env.TWILIO_PHONE_NUMBER,
        to: ESCALATION_PHONE,
      });
      results.call = { success: true, sid: call.sid };
    } catch (e) { results.call = { error: e.message }; }

    res.json(results);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
