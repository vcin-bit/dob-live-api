const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { sendEmail } = require('../services/notifications');
const { checkInVcin } = require('../services/vcinLink');
const rateLimit = require('express-rate-limit');

const MANAGERS = ['SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'];

// "hj11 gat" and "HJ11GAT" are the same vehicle
const normReg = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Officers often write the registration into the description of an ordinary entry
// ("white van plate number P13CMK parked in loading bay") rather than using the vehicle report.
// Picks out: current-style plates anywhere (AB12 CDE), older-style plates written without a
// space (P13CMK), and current, older or pre-1983 style plates that follow "reg", "plate" or "VRM".
const PLATE_SHAPES = [/^[A-Z]{2}\d{2}[A-Z]{3}$/, /^[A-Z]\d{1,3}[A-Z]{3}$/, /^[A-Z]{3}\d{1,3}[A-Z]$/];
const isPlate = v => PLATE_SHAPES.some(re => re.test(v));
function extractRegs(text) {
  const t = String(text || '').toUpperCase();
  const found = new Set();
  for (const m of t.matchAll(/\b[A-Z]{2}\d{2} ?[A-Z]{3}\b/g)) found.add(normReg(m[0]));
  for (const m of t.matchAll(/\b[A-Z]\d{1,3}[A-Z]{3}\b/g)) found.add(normReg(m[0]));
  for (const m of t.matchAll(/\b(?:REG|REGISTRATION|PLATE|PLATES|VRM|VRN|INDEX)\b(?:\s+(?:NUMBER|NO|NUM|MARK))?[\s:.\-#]*([A-Z0-9]{1,4} ?[A-Z0-9]{1,4})\b/g)) {
    const reg = normReg(m[1]);
    if (isPlate(reg)) found.add(reg);
  }
  return [...found];
}

// Every registration an entry mentions: the vehicle report's own field plus any in the wording.
function regsInLog(log) {
  const regs = new Set(extractRegs(`${log.title || ''} \n ${log.description || ''}`));
  const field = normReg(log.type_data?.registration);
  if (field.length >= 4) regs.add(field);
  return [...regs];
}

// Has this registration been logged before, or is it on the watch list?
// Looks across every site in the company. Visitor and contractor entries are deliberately
// not checked.
async function lookupVehicle(companyId, registration, excludeLogId) {
  const reg = normReg(registration);
  if (reg.length < 4) return { reg, watch: null, sightings: [] };

  // The reg as it might be typed in free text: no space, or a space in either usual place
  const typed = [...new Set([reg, `${reg.slice(0, -3)} ${reg.slice(-3)}`, `${reg.slice(0, 3)} ${reg.slice(3)}`])];
  const textFilter = typed.flatMap(v => [`description.ilike.%${v}%`, `title.ilike.%${v}%`]).join(',');
  const cols = 'id, occurred_at, log_type, title, description, type_data, site:sites(name)';

  const [watchRes, reportsRes, textRes] = await Promise.all([
    supabase.from('vehicle_watchlist').select('id, registration, reason, created_at')
      .eq('company_id', companyId).eq('registration', reg).maybeSingle(),
    supabase.from('occurrence_logs').select(cols)
      .eq('company_id', companyId).eq('log_type', 'VEHICLE_CHECK')
      .order('occurred_at', { ascending: false }).limit(1000),
    supabase.from('occurrence_logs').select(cols)
      .eq('company_id', companyId).neq('log_type', 'VISITOR').or(textFilter)
      .order('occurred_at', { ascending: false }).limit(200),
  ]);
  if (watchRes.error) throw watchRes.error;
  if (reportsRes.error) throw reportsRes.error;
  if (textRes.error) throw textRes.error;

  const seen = new Set();
  const sightings = [...(reportsRes.data || []), ...(textRes.data || [])]
    .filter(l => l.id !== excludeLogId && l.log_type !== 'VISITOR' && !seen.has(l.id) && regsInLog(l).includes(reg) && seen.add(l.id))
    .sort((x, y) => new Date(y.occurred_at) - new Date(x.occurred_at))
    .map(l => ({ id: l.id, occurred_at: l.occurred_at, site_name: l.site?.name || 'Unknown site', title: l.title || '', vehicle_type: l.type_data?.vehicle_type || null }));

  return { reg, watch: watchRes.data || null, sightings };
}

// Called after an entry is saved. If it mentions a registration that has been logged before or
// is on the watch list, mark the entry and email the ops contact. Never throws: the officer's
// entry is already saved and must not be affected.
async function flagRepeatVehicle(log, user) {
  try {
    if (log.log_type === 'VISITOR') return;
    let hit = null;
    for (const candidate of regsInLog(log).slice(0, 3)) {
      const found = await lookupVehicle(log.company_id, candidate, log.id);
      if (found.watch || found.sightings.length) { hit = found; break; }
    }
    if (!hit) return;
    const { reg: registration, watch, sightings } = hit;

    const repeat_sighting = {
      registration,
      previous_count: sightings.length,
      last_seen_at: sightings[0]?.occurred_at || null,
      last_seen_site: sightings[0]?.site_name || null,
      on_watch_list: !!watch,
      watch_reason: watch?.reason || null,
    };
    await supabase.from('occurrence_logs')
      .update({ type_data: { ...(log.type_data || {}), repeat_sighting } })
      .eq('id', log.id).eq('company_id', log.company_id);

    const { data: site } = log.site_id
      ? await supabase.from('sites').select('name').eq('id', log.site_id).single()
      : { data: null };
    const when = d => new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
    const siteName = site?.name || 'Unknown site';
    const rows = sightings.slice(0, 10).map(s =>
      `<tr><td style="padding:4px 12px 4px 0;">${esc(when(s.occurred_at))}</td><td style="padding:4px 12px 4px 0;">${esc(s.site_name)}</td><td style="padding:4px 0;">${esc(s.title)}</td></tr>`).join('');

    await sendEmail({
      to: process.env.INCIDENT_ALERT_EMAIL || 'david@risksecured.co.uk',
      subject: `Vehicle seen again - ${registration} - ${siteName}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#0b1a3e;padding:20px 24px;border-radius:8px 8px 0 0;border-top:4px solid #f59e0b;">
            <h1 style="color:#fff;margin:0;font-size:18px;">Vehicle seen again: ${esc(registration)}</h1>
            <p style="color:#8899bb;margin:4px 0 0;font-size:12px;">DOB Live — Vehicle alert</p>
          </div>
          <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;background:#fff;font-size:14px;color:#374151;">
            <table style="width:100%;border-collapse:collapse;">
              <tr><td style="padding:4px 0;font-weight:600;width:130px;">Site:</td><td>${esc(siteName)}</td></tr>
              <tr><td style="padding:4px 0;font-weight:600;">Officer:</td><td>${esc(`${user?.first_name || ''} ${user?.last_name || ''}`.trim())}</td></tr>
              <tr><td style="padding:4px 0;font-weight:600;">Logged:</td><td>${esc(when(log.occurred_at || new Date()))}</td></tr>
              <tr><td style="padding:4px 0;font-weight:600;">Entry:</td><td>${esc(log.title || '')}</td></tr>
            </table>
            ${log.description ? `<div style="margin-top:12px;padding:12px;background:#f8fafc;border-radius:6px;border:1px solid #e2e8f0;line-height:1.6;">${esc(log.description)}</div>` : ''}
            ${watch ? `<p style="margin:16px 0 0;"><strong>On your watch list.</strong>${watch.reason ? ' ' + esc(watch.reason) : ''}</p>` : ''}
            ${sightings.length ? `
              <p style="margin:16px 0 6px;font-weight:600;">Logged ${sightings.length} time${sightings.length > 1 ? 's' : ''} before:</p>
              <table style="border-collapse:collapse;font-size:13px;">${rows}</table>` : ''}
            <div style="margin-top:20px;">
              <a href="https://app.doblive.co.uk/logs/${log.id}" style="display:inline-block;background:#1a52a8;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600;">View entry</a>
            </div>
          </div>
        </div>`,
    });
  } catch (e) {
    console.error('[vehicle-watch] repeat sighting check failed:', e.message);
  }
}

// GET /api/vehicle-watch/check?reg=AB12CDE — any signed-in user (officers use this while typing a reg)
router.get('/check', authenticate, async (req, res, next) => {
  try {
    const { watch, sightings } = await lookupVehicle(req.user.company_id, req.query.reg);
    res.json({
      on_watch_list: !!watch,
      watch_reason: watch?.reason || null,
      previous_count: sightings.length,
      sightings: sightings.slice(0, 5).map(({ occurred_at, site_name, title }) => ({ occurred_at, site_name, title })),
    });
  } catch (err) { next(err); }
});

// POST /api/vehicle-watch/vcin { reg } — VCIN's alert for a plate, for an officer on shift.
// A POST, so the plate stays out of the server's web logs. Who and where come from the sign-in
// and the current shift, never from the phone. The answer is shown and not kept.
const vcinLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: req => req.user.id,
  handler: (req, res) => res.json({ status: 'limit' }),
});
router.post('/vcin', authenticate, vcinLimit, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await checkInVcin(req.body.reg, req.user));
  } catch (err) { next(err); }
});

// GET /api/vehicle-watch — managers: the watch list plus recent repeat sightings
router.get('/', authenticate, requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const [listRes, logsRes] = await Promise.all([
      supabase.from('vehicle_watchlist').select('id, registration, reason, created_at, added:users!vehicle_watchlist_added_by_fkey(first_name, last_name)')
        .eq('company_id', req.user.company_id).order('created_at', { ascending: false }),
      supabase.from('occurrence_logs').select('id, occurred_at, title, type_data, site:sites(name), officer:users!occurrence_logs_officer_id_fkey(first_name, last_name)')
        .eq('company_id', req.user.company_id).not('type_data->repeat_sighting', 'is', null)
        .order('occurred_at', { ascending: false }).limit(50),
    ]);
    if (listRes.error) throw listRes.error;
    if (logsRes.error) throw logsRes.error;
    const repeats = (logsRes.data || []).filter(l => l.type_data?.repeat_sighting).map(l => ({
      id: l.id, occurred_at: l.occurred_at, title: l.title, site_name: l.site?.name || null,
      officer: l.officer ? `${l.officer.first_name} ${l.officer.last_name}` : null,
      ...l.type_data.repeat_sighting,
    }));
    res.json({ data: listRes.data || [], repeats });
  } catch (err) { next(err); }
});

// POST /api/vehicle-watch — managers: add a registration to the watch list
router.post('/', authenticate, requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const registration = normReg(req.body.registration);
    if (registration.length < 4 || registration.length > 10) return res.status(400).json({ error: 'Enter a valid registration' });
    const reason = String(req.body.reason || '').trim().slice(0, 500) || null;
    const { data, error } = await supabase.from('vehicle_watchlist')
      .upsert({ company_id: req.user.company_id, registration, reason, added_by: req.user.id }, { onConflict: 'company_id,registration' })
      .select('id, registration, reason, created_at').single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// DELETE /api/vehicle-watch/:id — managers
router.delete('/:id', authenticate, requireRole(...MANAGERS), async (req, res, next) => {
  try {
    const { error } = await supabase.from('vehicle_watchlist').delete()
      .eq('id', req.params.id).eq('company_id', req.user.company_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.flagRepeatVehicle = flagRepeatVehicle;
module.exports.lookupVehicle = lookupVehicle;
module.exports.normReg = normReg;
module.exports.extractRegs = extractRegs;
