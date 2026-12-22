/**
 * Client Portal routes — separate auth from Clerk, PIN-based per site
 */
const crypto  = require('crypto');
const router  = require('express').Router();
const jwt     = require('jsonwebtoken');
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { expandBookingDays } = require('../lib/expectedVisits');
const { documentAddress } = require('../lib/mediaUrls');

const JWT_SECRET = process.env.JWT_SECRET || process.env.CLERK_SECRET_KEY;

// ── Portal auth middleware ─────────────────────────────────────────────────
function portalAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorised' });
  try {
    req.portalSession = jwt.verify(auth.slice(7), JWT_SECRET);
    if (req.portalSession.type !== 'portal') throw new Error('Wrong token type');
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Wrong-PIN limit, counted per site: ten wrong PINs locks that site's sign-in for
// 15 minutes, so a PIN cannot be found by trying every combination.
const pinLimiter = require('express-rate-limit')({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  keyGenerator: req => `portal-pin:${String(req.body?.site_id || 'none').slice(0, 64)}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many incorrect PIN attempts. Please wait 15 minutes and try again.' },
});

// ── POST /api/portal/auth — PIN login ──────────────────────────────────────
router.post('/auth', pinLimiter, async (req, res, next) => {
  try {
    const { site_id, pin } = req.body;
    if (!site_id || !pin) return res.status(400).json({ error: 'site_id and pin required' });

    const { data: site, error } = await supabase
      .from('sites')
      .select('id, name, client_name, client_portal_enabled, client_portal_pin, company_id, ai_in_client_portal')
      .eq('id', site_id)
      .single();

    if (error || !site) return res.status(404).json({ error: 'Site not found' });
    if (!site.client_portal_enabled) return res.status(403).json({ error: 'Client portal not enabled for this site' });
    if (!site.client_portal_pin) return res.status(403).json({ error: 'No PIN set for this site' });
    if (String(site.client_portal_pin) !== String(pin)) return res.status(401).json({ error: 'Incorrect PIN' });

    const token = jwt.sign(
      { type: 'portal', site_id: site.id, company_id: site.company_id, site_name: site.name },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    const company = await portalCompany(site.company_id);
    res.json({ token, site: { id: site.id, name: site.name, client_name: site.client_name, show_ai: !!site.ai_in_client_portal }, company });
  } catch (err) { next(err); }
});

// The security provider's name and phone, shown as the portal's branding.
async function portalCompany(companyId) {
  if (!companyId) return null;
  const { data } = await supabase.from('companies').select('name, phone').eq('id', companyId).maybeSingle();
  return data ? { name: data.name, phone: data.phone || null } : null;
}

// Entries that are internal to the security provider and never shown to the client:
// officer welfare checks, shift handovers, management visits, and the automatic
// on-duty / off-duty / check-call records. Patrols have their own page.
const PORTAL_HIDDEN_LOG_TYPES = ['WELFARE_CHECK', 'HANDOVER', 'MANAGEMENT_VISIT', 'PATROL'];
const PORTAL_INTERNAL_FLAGS = ['shift_event', 'check_call', 'missed_check', 'duress', 'panic', 'checkpoint'];
function isClientVisibleLog(l) {
  if (PORTAL_HIDDEN_LOG_TYPES.includes(l.log_type)) return false;
  const td = l.type_data || {};
  return !PORTAL_INTERNAL_FLAGS.some(k => td[k]);
}

// ── GET /api/portal/summary ────────────────────────────────────────────────
router.get('/summary', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const from7d = new Date(); from7d.setDate(from7d.getDate() - 7);
    const todayStart = new Date(); todayStart.setHours(0,0,0,0);

    const [logsRes, alertsRes, activeShiftRes, patrolsRes, siteRes] = await Promise.all([
      supabase.from('occurrence_logs').select('id, log_type, occurred_at, client_reportable, type_data').eq('site_id', site_id).gte('occurred_at', from7d.toISOString()),
      supabase.from('client_alerts').select('id, status').eq('site_id', site_id).eq('status', 'open'),
      supabase.from('shifts').select('id, checked_in_at, officer:users!shifts_officer_id_fkey(first_name, last_name, sia_licence_number, sia_licence_type)').eq('site_id', site_id).eq('status', 'ACTIVE'),
      supabase.from('patrol_sessions').select('id, started_at, ended_at, checkpoints_completed').eq('site_id', site_id).gte('started_at', from7d.toISOString()).eq('status', 'completed'),
      supabase.from('sites').select('contracted_hours_weekly').eq('id', site_id).single(),
    ]);

    const logs = logsRes.data || [];
    const activeShifts = activeShiftRes.data || [];
    const patrols = patrolsRes.data || [];
    const contractedWeekly = parseFloat(siteRes.data?.contracted_hours_weekly) || 0;

    // Hours delivered this week — only COMPLETED/ACTIVE, use actual times where available
    const weekShiftsRes = await supabase.from('shifts').select('start_time, end_time, checked_in_at, checked_out_at, status')
      .eq('site_id', site_id).gte('start_time', from7d.toISOString()).in('status', ['COMPLETED', 'ACTIVE']);
    const weekShifts = weekShiftsRes.data || [];
    const hoursDelivered = weekShifts.reduce((t, s) => {
      const start = s.checked_in_at || s.start_time;
      const end = s.checked_out_at || s.end_time;
      return t + (end ? Math.max(0, (new Date(end) - new Date(start)) / 3600000) : 0);
    }, 0);

    // On duty officer info
    const onDuty = activeShifts.length > 0 ? activeShifts.map(s => ({
      name: s.officer ? `${s.officer.first_name} ${s.officer.last_name}` : 'Unknown',
      sia_type: s.officer?.sia_licence_type || null,
      sia_last4: s.officer?.sia_licence_number ? `••••${s.officer.sia_licence_number.slice(-4)}` : null,
      since: s.checked_in_at,
    })) : [];

    // Occurrence counts by type (client-relevant only)
    const incidents = logs.filter(l => l.log_type === 'INCIDENT').length;
    const vehicleReports = logs.filter(l => l.log_type === 'VEHICLE_CHECK').length;
    const healthSafety = logs.filter(l => l.log_type === 'HEALTH_SAFETY').length;
    const alarms = logs.filter(l => ['ALARM','FIRE_ALARM','EMERGENCY'].includes(l.log_type)).length;
    const cctvPatrols = logs.filter(l => l.log_type === 'CCTV_CHECK').length;
    const policeInvolved = logs.filter(l => l.type_data?.police_reported === true).length;
    const generalOccurrences = logs.filter(l => l.log_type === 'GENERAL' && isClientVisibleLog(l)).length;
    const company = await portalCompany(company_id);
    const totalOccurrences = incidents + vehicleReports + healthSafety + alarms;
    const footPatrols = patrols.length;

    res.json({
      data: {
        logs_7d: logs.length,
        incidents_7d: incidents,
        vehicle_reports_7d: vehicleReports,
        health_safety_7d: healthSafety,
        alarms_7d: alarms,
        police_involved_7d: policeInvolved,
        cctv_patrols_7d: cctvPatrols,
        foot_patrols_7d: footPatrols,
        total_occurrences_7d: totalOccurrences,
        patrols_7d: footPatrols,
        patrols_today: patrols.filter(p => new Date(p.started_at) >= todayStart).length,
        open_alerts: (alertsRes.data || []).length,
        on_duty: onDuty,
        hours_delivered_7d: Math.round(hoursDelivered * 10) / 10,
        contracted_weekly: contractedWeekly,
        occurrences_7d: generalOccurrences,
        company,
      }
    });
  } catch (err) { next(err); }
});

// ── GET /api/portal/logs ───────────────────────────────────────────────────
router.get('/logs', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const { limit = 50, offset = 0, log_type } = req.query;
    let q = supabase.from('occurrence_logs')
      .select('id, log_type, title, description, occurred_at, client_reportable, review_status, type_data, officer:users!occurrence_logs_officer_id_fkey(first_name, last_name)')
      .eq('site_id', site_id)
      .not('log_type', 'in', `(${PORTAL_HIDDEN_LOG_TYPES.join(',')})`)
      .is('type_data->>shift_event', null)
      .order('occurred_at', { ascending: false })
      .range(Number(offset), Number(offset) + Number(limit) - 1);
    if (log_type) q = q.eq('log_type', log_type);
    const { data, error } = await q;
    if (error) throw error;
    // type_data is read to filter and to pick out attached photos; the rest of it
    // (internal fields) is not sent to the client.
    res.json({
      data: (data || []).filter(isClientVisibleLog).map(({ type_data, ...l }) => ({
        ...l,
        media: (Array.isArray(type_data?.media) ? type_data.media : [])
          .filter(m => typeof m?.url === 'string' && m.url.startsWith('https://'))
          .map(m => ({ url: m.url, type: m.type || '' })),
      })),
    });
  } catch (err) { next(err); }
});

// ── GET /api/portal/patrols ────────────────────────────────────────────────
// Completed patrols for the site with their GPS route, for the coverage map.
// Query params: from, to (ISO dates) — defaults to the last 7 days.
router.get('/patrols', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const to = req.query.to ? new Date(req.query.to) : new Date();
    const from = req.query.from ? new Date(req.query.from) : new Date(to.getTime() - 7 * 86400000);
    if (isNaN(from) || isNaN(to)) return res.status(400).json({ error: 'Invalid date range' });

    const { data, error } = await supabase
      .from('patrol_sessions')
      .select('id, started_at, ended_at, gps_trail, checkpoints_completed, photos, officer:users(first_name, last_name)')
      .eq('site_id', site_id)
      .eq('status', 'completed')
      .gte('started_at', from.toISOString())
      .lte('started_at', to.toISOString())
      .order('started_at', { ascending: false })
      .limit(500);
    if (error) throw error;

    // Keep the response small: fewer points per route when there are many patrols.
    const MAX_POINTS = (data || []).length > 120 ? 60 : 150;
    const patrols = (data || []).map(p => {
      const pts = (Array.isArray(p.gps_trail) ? p.gps_trail : [])
        .filter(t => typeof t?.lat === 'number' && typeof t?.lng === 'number')
        .map(t => [Number(t.lat.toFixed(6)), Number(t.lng.toFixed(6))]);
      const step = Math.max(1, Math.ceil(pts.length / MAX_POINTS));
      const route = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
      const checkpoints = (Array.isArray(p.checkpoints_completed) ? p.checkpoints_completed : [])
        .filter(c => typeof c?.lat === 'number' && typeof c?.lng === 'number')
        .map(c => ({ name: (c.checkpoint_name || c.name || '').trim() || null, lat: c.lat, lng: c.lng }));
      return {
        id: p.id,
        started_at: p.started_at,
        ended_at: p.ended_at,
        duration_min: p.ended_at ? Math.max(0, Math.round((new Date(p.ended_at) - new Date(p.started_at)) / 60000)) : null,
        officer: p.officer ? `${p.officer.first_name || ''} ${p.officer.last_name || ''}`.trim() : null,
        // Two or three points is only a start and end fix, not a walked route.
        route: route.length >= 5 ? route : [],
        checkpoints,
        photos: (Array.isArray(p.photos) ? p.photos : [])
          .filter(ph => typeof ph?.url === 'string' && ph.url.startsWith('https://'))
          .map(ph => ({ url: ph.url, ts: ph.ts || null, lat: ph.lat ?? null, lng: ph.lng ?? null, note: ph.note || null })),
      };
    });

    res.json({ data: patrols });
  } catch (err) { next(err); }
});

// ── GET /api/portal/alerts ─────────────────────────────────────────────────
router.get('/alerts', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const { status } = req.query;
    let q = supabase.from('client_alerts')
      .select('*')
      .eq('site_id', site_id)
      .order('created_at', { ascending: false });
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── POST /api/portal/alerts — client raises alert ─────────────────────────
router.post('/alerts', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { title, description } = req.body;
    const { data, error } = await supabase.from('client_alerts')
      .insert({ company_id, site_id, title, description, severity: 'medium' })
      .select().single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// ── PATCH /api/portal/alerts/:id — client edits task ──────────────────────
router.patch('/alerts/:id', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const { title, description, status } = req.body;
    const updates = {};
    if (title) updates.title = title;
    if (description !== undefined) updates.description = description;
    if (status) updates.status = status;
    const { data, error } = await supabase.from('client_alerts').update(updates).eq('id', req.params.id).eq('site_id', site_id).select().single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── DELETE /api/portal/alerts/:id — client deletes task ───────────────────
router.delete('/alerts/:id', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const { error } = await supabase.from('client_alerts').delete().eq('id', req.params.id).eq('site_id', site_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── GET /api/portal/documents ──────────────────────────────────────────────
router.get('/documents', portalAuth, async (req, res, next) => {
  try {
    const { site_id } = req.portalSession;
    const [foldersRes, docsRes] = await Promise.all([
      supabase.from('site_folders').select('*').eq('site_id', site_id).order('name'),
      supabase.from('site_documents').select('*').eq('site_id', site_id).order('created_at', { ascending: false }),
    ]);
    // The documents bucket is private: send each file's address so it goes out as a signed link
    res.json({ folders: foldersRes.data || [], documents: (docsRes.data || []).map(d => ({ ...d, storage_path: documentAddress(d.storage_path) })) });
  } catch (err) { next(err); }
});

// GET /api/portal/controlled-documents — Approved Client-audience docs
router.get('/controlled-documents', portalAuth, async (req, res, next) => {
  try {
    const { company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('controlled_documents')
      .select('id, doc_number, revision, title, category, issue_date, file_name')
      .eq('company_id', company_id)
      .eq('is_current', true)
      .eq('status', 'Approved')
      .eq('audience', 'Client')
      .order('doc_number');
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── Manager: enable portal + set PIN ──────────────────────────────────────
router.put('/settings/:site_id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { client_portal_enabled, client_portal_pin, client_name, client_contact_name, client_contact_email, client_contact_phone } = req.body;
    const { data, error } = await supabase.from('sites')
      .update({ client_portal_enabled, client_portal_pin, client_name, client_contact_name, client_contact_email, client_contact_phone })
      .eq('id', req.params.site_id)
      .eq('company_id', req.user.company_id)
      .select().single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── GET /api/portal/sites — retired ────────────────────────────────────────
// This used to list every portal-enabled site publicly, which showed each client
// the names of the others. Clients now sign in through their own site link.
router.get('/sites', (req, res) => {
  res.json({ data: [] });
});

// ── GET /api/portal/site/:id — the one site a private portal link points at ─
router.get('/site/:id', async (req, res, next) => {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(404).json({ error: 'Portal link not recognised' });
    }
    const { data, error } = await supabase
      .from('sites')
      .select('id, name, client_name, client_portal_enabled, company:companies(name)')
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw error;
    if (!data || !data.client_portal_enabled) return res.status(404).json({ error: 'Portal link not recognised' });
    res.json({ data: { id: data.id, name: data.name, client_name: data.client_name, provider: data.company?.name || null } });
  } catch (err) { next(err); }
});

// ── GET /api/portal/risk-assessments — read-only RAs for this site ─────────
router.get('/risk-assessments', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data: ras, error } = await supabase
      .from('risk_assessments')
      .select('id, reference_number, title, assessment_type, scope, description, methodology, assessment_date, review_date, status, overall_risk_level, residual_risk_level, approved_date')
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .order('assessment_date', { ascending: false });
    if (error) throw error;

    // Attach risks for each RA
    const raIds = (ras || []).map(r => r.id);
    let risks = [];
    if (raIds.length > 0) {
      const { data: riskData } = await supabase
        .from('risks')
        .select('id, risk_assessment_id, hazard_description, who_at_risk, potential_consequences, existing_controls, likelihood_score, severity_score, risk_level, additional_controls, residual_likelihood, residual_severity, residual_level, risk_category:risk_categories(name)')
        .in('risk_assessment_id', raIds)
        .order('created_at');
      risks = riskData || [];
    }

    const result = (ras || []).map(ra => ({
      ...ra,
      risks: risks.filter(r => r.risk_assessment_id === ra.id),
    }));

    res.json({ data: result });
  } catch (err) { next(err); }
});

// ── GET /api/portal/assignment-instructions — published AI + client approval ──
router.get('/assignment-instructions', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    // Assignment Instructions are for security staff: a client sees them only where the site allows it
    const { data: siteRow } = await supabase.from('sites').select('ai_in_client_portal').eq('id', site_id).eq('company_id', company_id).maybeSingle();
    if (!siteRow?.ai_in_client_portal) return res.json({ data: null });
    const { data: ai } = await supabase
      .from('site_assignment_instructions')
      .select('id, title, sections, linked_policies, revision, status, published_at')
      .eq('site_id', site_id)
      .eq('company_id', company_id)
      .eq('status', 'published')
      .maybeSingle();
    if (!ai) return res.json({ data: null });

    // Client approval for current revision
    const { data: approval } = await supabase
      .from('site_ai_client_approvals')
      .select('approved_by_name, approved_by_email, approved_at')
      .eq('ai_id', ai.id)
      .eq('revision', ai.revision)
      .maybeSingle();

    res.json({
      data: {
        ...ai,
        client_approved: !!approval,
        client_approved_by: approval?.approved_by_name || null,
        client_approved_at: approval?.approved_at || null,
      }
    });
  } catch (err) { next(err); }
});

// ── POST /api/portal/assignment-instructions/approve — client approves AI ─────
router.post('/assignment-instructions/approve', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { name, email } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Approver name is required' });

    const { data: siteRow } = await supabase.from('sites').select('ai_in_client_portal').eq('id', site_id).eq('company_id', company_id).maybeSingle();
    if (!siteRow?.ai_in_client_portal) return res.status(404).json({ error: 'No published assignment instructions for this site' });

    const { data: ai } = await supabase
      .from('site_assignment_instructions')
      .select('id, revision')
      .eq('site_id', site_id)
      .eq('company_id', company_id)
      .eq('status', 'published')
      .maybeSingle();
    if (!ai) return res.status(404).json({ error: 'No published assignment instructions for this site' });

    const { data, error } = await supabase
      .from('site_ai_client_approvals')
      .insert({
        ai_id: ai.id,
        site_id,
        revision: ai.revision,
        approved_by_name: name.trim(),
        approved_by_email: email || null,
        ip_address: req.headers['x-forwarded-for'] || req.ip,
      })
      .select()
      .single();

    if (error) {
      if (error.code === '23505') return res.json({ data: { already: true } });
      throw error;
    }
    res.json({ data });
  } catch (err) { next(err); }
});

// ── GET /api/portal/codes — read-only site codes ─────────────────────────────
router.get('/codes', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('site_codes')
      .select('id, label, code, code_type, notes')
      .eq('site_id', site_id)
      .eq('company_id', company_id)
      .order('label');
    if (error) throw error;
    res.json({ data: data || [] });
  } catch (err) { next(err); }
});

// ── GET /api/portal/subcontractor-documents — shared docs for this site ──────
router.get('/subcontractor-documents', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('subcontractor_documents')
      .select('id, name, original_name, doc_type, mime_type, file_size, created_at, subcontractor:subcontractors!subcontractor_documents_subcontractor_id_fkey(company_name, service_type)')
      .eq('site_id', site_id)
      .eq('company_id', company_id)
      .eq('share_to_portal', true)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.json({ data: data || [] });
  } catch (err) { next(err); }
});

// ── GET /api/portal/subcontractor-documents/:id/signed — signed URL for portal doc ──
router.get('/subcontractor-documents/:id/signed', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data: doc } = await supabase
      .from('subcontractor_documents')
      .select('storage_path')
      .eq('id', req.params.id)
      .eq('site_id', site_id)
      .eq('company_id', company_id)
      .eq('share_to_portal', true)
      .single();
    if (!doc?.storage_path) return res.status(404).json({ error: 'Not found' });
    if (doc.storage_path.startsWith('http')) return res.json({ data: { url: doc.storage_path } });
    const { data: s, error } = await supabase.storage.from('documents').createSignedUrl(doc.storage_path, 300);
    if (error || !s?.signedUrl) return res.status(404).json({ error: 'File not found' });
    res.json({ data: { url: s.signedUrl } });
  } catch (err) { next(err); }
});

// ── POST /api/portal/expected-visitors — client books expected visitor(s) ────
router.post('/expected-visitors', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { visitor_name, company_name, who_visiting, expected_from, expected_to, expected_time, personnel_count, vehicle_reg, notes } = req.body;
    if (!visitor_name || !expected_from || !expected_to) return res.status(400).json({ error: 'visitor_name, expected_from and expected_to are required' });

    const result = expandBookingDays(expected_from, expected_to);
    if (result.error) return res.status(400).json({ error: result.error, message: result.message });

    const booking_group_id = crypto.randomUUID();
    const rows = result.days.map(day => ({
      company_id,
      site_id,
      visitor_name,
      company_name: company_name || null,
      who_visiting: who_visiting || null,
      vehicle_reg: vehicle_reg || null,
      personnel_count: parseInt(personnel_count) || 1,
      visit_type: 'contractor',
      notes: notes || null,
      expected_date: day,
      expected_time: expected_time || null,
      booking_group_id,
      status: 'expected',
      time_in: null,
      created_by_source: 'portal',
      created_by: null,
    }));

    const { data, error } = await supabase.from('visitors').insert(rows).select();
    if (error) throw error;
    res.status(201).json({ data: { booking_group_id, days: result.days.length } });
  } catch (err) { next(err); }
});

// ── GET /api/portal/expected-visitors — list expected visitors for this site ──
router.get('/expected-visitors', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('visitors')
      .select('id, visitor_name, company_name, who_visiting, vehicle_reg, personnel_count, expected_date, expected_time, booking_group_id, status, notes, time_in')
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .not('expected_date', 'is', null)
      .order('expected_date', { ascending: false })
      .order('expected_time', { ascending: true, nullsFirst: false });
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── PATCH /api/portal/expected-visitors/booking/:groupId — client edits expected visit ──
router.patch('/expected-visitors/booking/:groupId', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const allowed = ['visitor_name', 'company_name', 'who_visiting', 'expected_time', 'personnel_count', 'vehicle_reg', 'notes'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'No valid fields to update' });

    const { data, error } = await supabase
      .from('visitors')
      .update(updates)
      .eq('booking_group_id', req.params.groupId)
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .eq('status', 'expected')
      .select('id');
    if (error) throw error;
    res.json({ data: { updated: (data || []).length } });
  } catch (err) { next(err); }
});

// ── DELETE /api/portal/expected-visitors/booking/:groupId — client cancels future expected visits ──
router.delete('/expected-visitors/booking/:groupId', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('visitors')
      .update({ status: 'cancelled' })
      .eq('booking_group_id', req.params.groupId)
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .eq('status', 'expected')
      .gte('expected_date', new Date().toISOString().slice(0, 10))
      .select('id');
    if (error) throw error;
    res.json({ data: { cancelled: (data || []).length } });
  } catch (err) { next(err); }
});

// ── GET /api/portal/distribution — list recipients for this site ──
router.get('/distribution', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data, error } = await supabase
      .from('distribution_recipients')
      .select('*')
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .order('name', { ascending: true, nullsFirst: false })
      .order('email', { ascending: true });
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── POST /api/portal/distribution — client adds recipient ──
router.post('/distribution', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { email, name, unit_ref } = req.body;
    if (!email) return res.status(400).json({ error: 'email is required' });
    const { data, error } = await supabase
      .from('distribution_recipients')
      .insert({ company_id, site_id, email, name: name || null, unit_ref: unit_ref || null, active: true })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// ── DELETE /api/portal/distribution/:id — client removes recipient ──
router.delete('/distribution/:id', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { error } = await supabase
      .from('distribution_recipients')
      .delete()
      .eq('id', req.params.id)
      .eq('company_id', company_id)
      .eq('site_id', site_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

// ── GET /api/portal/tenants — list tenants for this site ──
router.get('/tenants', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { search } = req.query;
    let query = supabase
      .from('site_tenants')
      .select('*, contacts:tenant_contacts(*)')
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .order('unit_ref', { ascending: true, nullsFirst: false })
      .order('tenant_name', { ascending: true });

    if (search) query = query.or(`unit_ref.ilike.%${search}%,tenant_name.ilike.%${search}%`);

    const { data, error } = await query;
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── PATCH /api/portal/tenants/:id — client edits tenant ──
router.patch('/tenants/:id', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const allowed = ['unit_ref', 'tenant_name', 'comments', 'status'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    const { data, error } = await supabase
      .from('site_tenants')
      .update(updates)
      .eq('id', req.params.id)
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .select()
      .single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── POST /api/portal/tenants/:id/contacts — client adds contact to tenant ──
router.post('/tenants/:id/contacts', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data: tenant, error: tErr } = await supabase
      .from('site_tenants')
      .select('id')
      .eq('id', req.params.id)
      .eq('company_id', company_id)
      .eq('site_id', site_id)
      .single();
    if (tErr || !tenant) return res.status(404).json({ error: 'Tenant not found' });

    const { position, name, phone, email, label, notes } = req.body;
    const { data, error } = await supabase
      .from('tenant_contacts')
      .insert({
        tenant_id: req.params.id,
        position: parseInt(position) || 1,
        name: name || null,
        phone: phone || null,
        email: email || null,
        label: label || null,
        notes: notes || null,
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// ── PATCH /api/portal/tenants/contacts/:contactId — client edits contact ──
router.patch('/tenants/contacts/:contactId', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data: contact, error: cErr } = await supabase
      .from('tenant_contacts')
      .select('id, tenant:site_tenants!tenant_contacts_tenant_id_fkey(company_id, site_id)')
      .eq('id', req.params.contactId)
      .single();
    if (cErr || !contact || contact.tenant?.company_id !== company_id || contact.tenant?.site_id !== site_id) return res.status(404).json({ error: 'Contact not found' });

    const allowed = ['position', 'name', 'phone', 'email', 'label', 'notes'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    const { data, error } = await supabase
      .from('tenant_contacts')
      .update(updates)
      .eq('id', req.params.contactId)
      .select()
      .single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// ── DELETE /api/portal/tenants/contacts/:contactId — client deletes contact ──
router.delete('/tenants/contacts/:contactId', portalAuth, async (req, res, next) => {
  try {
    const { site_id, company_id } = req.portalSession;
    const { data: contact, error: cErr } = await supabase
      .from('tenant_contacts')
      .select('id, tenant:site_tenants!tenant_contacts_tenant_id_fkey(company_id, site_id)')
      .eq('id', req.params.contactId)
      .single();
    if (cErr || !contact || contact.tenant?.company_id !== company_id || contact.tenant?.site_id !== site_id) return res.status(404).json({ error: 'Contact not found' });

    const { error } = await supabase
      .from('tenant_contacts')
      .delete()
      .eq('id', req.params.contactId);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
