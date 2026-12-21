const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { stripFinancialFields, canWriteFinancialFields, dropFinancialWrites } = require('../lib/redact');

router.get('/', authenticate, async (req, res, next) => {
  try {
    const { site_id } = req.query;
    let q = supabase.from('shift_patterns').select('*, site:sites(id, name)').eq('company_id', req.user.company_id).order('name');
    if (site_id) q = q.eq('site_id', site_id);
    const { data, error } = await q;
    if (error) throw error;
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

router.post('/', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { site_id, name, days, start_time, end_time, required_officers, notes } = req.body;
    // Rates are only accepted from roles that can see them.
    const { charge_rate, pay_rate } = canWriteFinancialFields(req.user) ? req.body : {};
    const { data, error } = await supabase.from('shift_patterns').insert({ company_id: req.user.company_id, site_id, name, days, start_time, end_time, required_officers, charge_rate, pay_rate, notes }).select().single();
    if (error) throw error;
    res.status(201).json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

router.patch('/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const allowed = ['name','days','start_time','end_time','required_officers','charge_rate','pay_rate','notes','active'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    // A role that cannot see the rates is sent them blank; do not let it save the blanks back.
    dropFinancialWrites(updates, req.user);
    const { data, error } = await supabase.from('shift_patterns').update(updates).eq('id', req.params.id).eq('company_id', req.user.company_id).select().single();
    if (error) throw error;
    res.json({ data: stripFinancialFields(data, req.user) });
  } catch (err) { next(err); }
});

router.delete('/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { error } = await supabase.from('shift_patterns').delete().eq('id', req.params.id).eq('company_id', req.user.company_id);
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
