const router = require('express').Router();
const supabase = require('../lib/supabase');
const { authenticate, requireRole } = require('../middleware/auth');
const { roleProblem } = require('../lib/roles');
const { ownLicence } = require('../lib/ownLicence');
const { sendEmail } = require('../services/notifications');

const OFFICE_EMAIL = process.env.CONTROL_OFFICE_EMAIL || 'david@risksecured.co.uk';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Someone in the office must check what an officer typed. The number itself stays out of the email.
async function askOfficeToCheckLicence(user) {
  try {
    const name = `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'An officer';
    const sent = await sendEmail({
      to: OFFICE_EMAIL,
      subject: `Please check: ${name.replace(/[\r\n]+/g, ' ')} added their SIA licence`,
      html: `<p>${esc(name)} added their SIA licence in DOB Live. Please check it on the SIA register.</p><p>If it is wrong, change it in DOB Live under Team, then Edit.</p>`,
    });
    if (!sent) console.error('[users] Licence check email not sent');
  } catch { console.error('[users] Licence check email not sent'); }
}

// GET /api/users/me — current user profile
router.get('/me', authenticate, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ data: req.user });
  } catch (err) { next(err); }
});

// GET /api/users — all users in company (managers+)
router.get('/', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, clerk_id, role, first_name, last_name, email, phone, sia_licence_number, sia_licence_type, sia_expiry_date, sia_licence_type_2, sia_licence_number_2, sia_expiry_date_2, bs7858_clearance_date, bs7858_expiry_date, active, is_route_planner, permissions, employee_number, created_at')
      .eq('company_id', req.user.company_id)
      .order('last_name');
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});


// PATCH /api/users/me — update own profile
router.patch('/me', authenticate, async (req, res, next) => {
  try {
    const selfAllowed = ['first_name', 'last_name', 'phone', 'sia_licence_number', 'sia_licence_type', 'sia_expiry_date', 'sia_licence_type_2', 'sia_licence_number_2', 'sia_expiry_date_2'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => selfAllowed.includes(k)));

    const licence = ownLicence(req.user, updates);
    if (licence.error) return res.status(400).json({ error: licence.error });

    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', req.user.id)
      .select()
      .single();

    if (error) throw error;
    if ('sia_licence_number' in updates || 'sia_expiry_date' in updates) askOfficeToCheckLicence(data);
    res.json({ data });
  } catch (err) { next(err); }
});

// POST /api/users/generate-employee-number — allocate next number via RPC
router.post('/generate-employee-number', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { data, error } = await supabase.rpc('allocate_employee_number', { p_company_id: req.user.company_id });
    if (error) throw error;
    res.json({ employee_number: data });
  } catch (err) { next(err); }
});

// GET /api/users/:id
router.get('/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .single();
    if (error || !data) return res.status(404).json({ error: 'User not found' });
    res.json({ data });
  } catch (err) { next(err); }
});

// POST /api/users — create officer/manager (company admin only)
router.post('/', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'FD'), async (req, res, next) => {
  try {
    const { clerk_id, first_name, last_name, email, phone, sia_licence_number, sia_expiry_date, employee_number } = req.body;
    const role = req.body.role || 'OFFICER';
    const problem = roleProblem(req.user.role, role);
    if (problem) return res.status(403).json({ error: problem });
    const { data, error } = await supabase
      .from('users')
      .insert({
        clerk_id,
        company_id: req.user.company_id,
        role,
        first_name,
        last_name,
        email,
        phone,
        sia_licence_number,
        sia_expiry_date,
        employee_number: employee_number || null
      })
      .select()
      .single();
    if (error) throw error;
    res.status(201).json({ data });
  } catch (err) { next(err); }
});

// PATCH /api/users/:id
router.patch('/:id', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const allowed = ['first_name', 'last_name', 'phone', 'sia_licence_number', 'sia_licence_type', 'sia_expiry_date', 'sia_licence_type_2', 'sia_licence_number_2', 'sia_expiry_date_2', 'bs7858_clearance_date', 'bs7858_expiry_date', 'active', 'role', 'is_route_planner', 'permissions', 'employee_number'];
    const updates = Object.fromEntries(Object.entries(req.body).filter(([k]) => allowed.includes(k)));
    // Only admins and FDs may change a role or dashboard access. An Ops Manager could otherwise
    // promote their own login and see figures hidden from them.
    if (!['SUPER_ADMIN', 'COMPANY', 'FD'].includes(req.user.role)) {
      delete updates.role;
      delete updates.permissions;
    }
    // The form always sends the role back, so only a real change is checked.
    if ('role' in updates) {
      const { data: current } = await supabase.from('users').select('role').eq('id', req.params.id).eq('company_id', req.user.company_id).maybeSingle();
      if (!current) return res.status(404).json({ error: 'User not found' });
      const problem = current.role === updates.role ? null : roleProblem(req.user.role, updates.role) || roleProblem(req.user.role, current.role);
      if (problem) return res.status(403).json({ error: problem });
    }
    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id)
      .select()
      .single();
    if (error) throw error;
    res.json({ data });
  } catch (err) { next(err); }
});

// GET /api/users/:id/sites — sites assigned to an officer
router.get('/:id/sites', authenticate, async (req, res, next) => {
  try {
    if (req.params.id !== req.user.id && !['SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    const { data, error } = await supabase
      .from('officer_sites')
      .select('site:sites(id, name, address)')
      .eq('officer_id', req.params.id);
    if (error) throw error;
    res.json({ data: data.map(r => r.site) });
  } catch (err) { next(err); }
});

// PUT /api/users/:id/sites — replace all site assignments for an officer
router.put('/:id/sites', authenticate, requireRole('SUPER_ADMIN', 'COMPANY', 'OPS_MANAGER', 'FD'), async (req, res, next) => {
  try {
    const { site_ids } = req.body;
    // Delete existing
    await supabase.from('officer_sites').delete().eq('officer_id', req.params.id);
    // Insert new
    if (site_ids && site_ids.length > 0) {
      const rows = site_ids.map(site_id => ({ officer_id: req.params.id, site_id }));
      const { error } = await supabase.from('officer_sites').insert(rows);
      if (error) throw error;
    }
    res.json({ success: true });
  } catch (err) { next(err); }
});

// DELETE /api/users/:id
router.delete('/:id', authenticate, requireRole('SUPER_ADMIN','COMPANY','OPS_MANAGER','FD'), async (req, res, next) => {
  try {
    const { error } = await supabase.from('users').delete()
      .eq('id', req.params.id)
      .eq('company_id', req.user.company_id);
    // Someone with records that must be kept, such as a sign-off they gave, can't be deleted.
    if (error?.code === '23503') return res.status(409).json({ error: 'This person has records that must be kept, so they can\'t be deleted. Make them inactive instead.' });
    if (error) throw error;
    res.json({ success: true });
  } catch (err) { next(err); }
});

module.exports = router;
