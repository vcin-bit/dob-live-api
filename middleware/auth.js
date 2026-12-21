const { verifyToken, clerkClient } = require('@clerk/express');
const supabase = require('../lib/supabase');

async function requireClerkSession(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Unauthorised' });
    }
    const token = authHeader.slice(7);
    const payload = await verifyToken(token, {
      secretKey: process.env.CLERK_SECRET_KEY,
    });
    req.auth = { userId: payload.sub };
    next();
  } catch (err) {
    console.error('Token verify failed:', err.message);
    return res.status(401).json({ error: 'Unauthorised' });
  }
}

async function resolveUser(req, res, next) {
  try {
    const clerkId = req.auth?.userId;
    if (!clerkId) return res.status(401).json({ error: 'Unauthorised' });

    let { data: user } = await supabase
      .from('users')
      .select('id, clerk_id, company_id, role, first_name, last_name, email, phone, active, is_route_planner, permissions, sia_licence_number, sia_licence_type, sia_expiry_date, sia_licence_type_2, sia_licence_number_2, sia_expiry_date_2, bs7858_clearance_date, bs7858_expiry_date, safe_pin, duress_pin, employee_number')
      .eq('clerk_id', clerkId)
      .single();

    if (!user) {
      try {
        const clerkUser = await clerkClient.users.getUser(clerkId);
        const clerkEmail = clerkUser?.emailAddresses?.[0]?.emailAddress;
        if (clerkEmail) {
          const { data: emailUser } = await supabase
            .from('users')
            .select('id, clerk_id, company_id, role, first_name, last_name, email, phone, active, is_route_planner, permissions, sia_licence_number, sia_licence_type, sia_expiry_date, sia_licence_type_2, sia_licence_number_2, sia_expiry_date_2, bs7858_clearance_date, bs7858_expiry_date, safe_pin, duress_pin, employee_number')
            .eq('email', clerkEmail.toLowerCase())
            .single();
          if (emailUser) {
            await supabase.from('users').update({ clerk_id: clerkId }).eq('id', emailUser.id);
            user = { ...emailUser, clerk_id: clerkId };
          }
        }
      } catch (e) {
        console.error('Clerk lookup failed:', e.message);
      }
    }

    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!user.active) return res.status(403).json({ error: 'Account disabled' });

    // Attach company logo_url
    try {
      const { data: company } = await supabase.from('companies').select('logo_url').eq('id', user.company_id).single();
      if (company?.logo_url) user.logo_url = company.logo_url;
    } catch {}

    // An Ops Manager who also works shifts can use the officer app. In officer view the app sends
    // X-View-As: officer and the request is then handled exactly as an officer's: own shifts, own
    // pay, no manager routes. This only ever lowers what the request can do. actual_role lets the
    // app know the login can switch back.
    if (user.role === 'OPS_MANAGER') {
      user.actual_role = 'OPS_MANAGER';
      if (String(req.headers['x-view-as'] || '').toLowerCase() === 'officer') user.role = 'OFFICER';
    }

    req.user = user;
    next();
  } catch (err) { next(err); }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorised' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Insufficient permissions' });
    next();
  };
}

const authenticate = [requireClerkSession, resolveUser];
module.exports = { authenticate, requireRole };
