const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');

const managers = requireRole('COMPANY', 'SUPER_ADMIN', 'OPS_MANAGER', 'FD');

// A point only counts when a person has marked it met and linked the proof
const isMet = a => !!a && a.compliance_status === 'completed' && !!a.evidence_files?.length;

// Proof is kept in Dropbox or DOB Live, so only a link to one of those is accepted
function proofUrl(value) {
  try {
    const url = new URL(value);
    const ok = ['dropbox.com', 'doblive.co.uk'].some(h => url.hostname === h || url.hostname.endsWith(`.${h}`));
    return url.protocol === 'https:' && ok ? url.href : null;
  } catch { return null; }
}

// GET /api/compliance/dashboard — points met in each ACS section
router.get('/dashboard', authenticate, managers, async (req, res, next) => {
  try {
    const [criteriaRes, indicatorsRes, marksRes] = await Promise.all([
      supabase.from('acs_criteria').select('id, criterion_number, criterion_name').order('criterion_number'),
      supabase.from('acs_indicators').select('id, criterion_id'),
      supabase.from('company_acs_assessment').select('indicator_id, compliance_status, evidence_files').eq('company_id', req.user.company_id),
    ]);
    for (const r of [criteriaRes, indicatorsRes, marksRes]) if (r.error) throw r.error;

    const met = new Set(marksRes.data.filter(isMet).map(m => m.indicator_id));
    const count = points => {
      const done = points.filter(p => met.has(p.id)).length;
      // Rounded down, so it never says 100% while a point is still open
      return { met: done, total: points.length, percentage: points.length ? Math.floor((done / points.length) * 100) : 0 };
    };
    res.json({ dashboard: {
      overall: count(indicatorsRes.data),
      criteria: criteriaRes.data.map(c => ({ id: c.id, name: c.criterion_name, ...count(indicatorsRes.data.filter(p => p.criterion_id === c.id)) })),
    } });
  } catch (err) { next(err); }
});

// PUT /api/compliance/indicators/:id — { met, proof_note, proof_link, extra_level? }
router.put('/indicators/:indicatorId', authenticate, managers, async (req, res, next) => {
  try {
    const id = Number(req.params.indicatorId);
    const met = req.body.met === true;
    const note = String(req.body.proof_note || '').trim().slice(0, 2000);
    const rawLink = String(req.body.proof_link || '').trim();
    const link = rawLink ? proofUrl(rawLink) : null;
    const level = Number(req.body.extra_level || 0);

    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Point not found' });
    if (rawLink && !link) return res.status(400).json({ error: 'The link must be a Dropbox or DOB Live address, starting with https://' });
    if (![0, 1, 2, 3].includes(level)) return res.status(400).json({ error: 'The extra level must be 0, 1, 2 or 3' });
    if (met && (!note || !link)) return res.status(400).json({ error: 'Add a note and a link to the proof before marking this as met' });

    const { data: point, error: pointError } = await supabase.from('acs_indicators').select('id, indicator_code').eq('id', id).maybeSingle();
    if (pointError) throw pointError;
    if (!point) return res.status(404).json({ error: 'Point not found' });

    const { data: before, error: beforeError } = await supabase.from('company_acs_assessment').select('*').eq('company_id', req.user.company_id).eq('indicator_id', id).maybeSingle();
    if (beforeError) throw beforeError;

    const { data, error } = await supabase.from('company_acs_assessment').upsert({
      company_id: req.user.company_id,
      indicator_id: id,
      your_level: level,
      evidence_notes: note,
      evidence_files: link ? [link] : [],
      compliance_status: met ? 'completed' : (note || link) ? 'in_progress' : 'not_started',
      updated_by: req.user.id,
      last_updated: new Date().toISOString(),
    }, { onConflict: 'company_id,indicator_id' }).select().single();
    if (error) throw error;

    // Keep every change, so an auditor can see who marked what and when
    const { error: logError } = await supabase.from('acs_audit_log').insert({
      company_id: req.user.company_id, user_id: req.user.id, action_type: 'mark_changed', target_type: 'indicator', target_id: id,
      old_values: before || null, new_values: data, notes: point.indicator_code,
    });
    if (logError) console.error('acs audit log failed:', logError.message);

    res.json({ data: { id, met: isMet(data) } });
  } catch (err) { next(err); }
});

// GET /api/compliance/criteria/:id — Detailed view of specific criterion
router.get('/criteria/:criterionId', authenticate, managers, async (req, res, next) => {
  try {
    const { criterionId } = req.params;

    // Get all indicators for this criterion with assessments
    const { data: indicators, error } = await supabase
      .from('acs_indicators')
      .select(`
        *,
        company_assessments:company_acs_assessment!left(
          your_level, compliance_status, evidence_notes, evidence_files, last_updated,
          checked_by:users!company_acs_assessment_updated_by_fkey(first_name, last_name)
        )
      `)
      .eq('criterion_id', criterionId)
      .eq('company_assessments.company_id', req.user.company_id)
      .order('indicator_code');

    if (error) throw error;

    // Get criterion info
    const { data: criterion } = await supabase
      .from('acs_criteria')
      .select('*')
      .eq('id', criterionId)
      .single();

    res.json({
      criterion,
      indicators: indicators.map(({ company_assessments: [a] = [], ...ind }) => ({
        ...ind,
        met: isMet(a),
        proof_note: a?.evidence_notes || '',
        proof_link: a?.evidence_files?.[0] || '',
        extra_level: a?.your_level || 0,
        checked_by: a?.checked_by ? `${a.checked_by.first_name} ${a.checked_by.last_name}` : null,
        checked_at: a?.last_updated || null,
      }))
    });
  } catch (err) { next(err); }
});

module.exports = router;
