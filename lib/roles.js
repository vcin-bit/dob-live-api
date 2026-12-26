// The only roles a login can have, and who may give each one.
const ROLES = ['OFFICER', 'OPS_MANAGER', 'FD', 'COMPANY', 'SUPER_ADMIN'];
const GIVES = {
  SUPER_ADMIN: ROLES,
  COMPANY: ['OFFICER', 'OPS_MANAGER', 'FD', 'COMPANY'],
  FD: ['OFFICER', 'OPS_MANAGER', 'FD', 'COMPANY'],
  OPS_MANAGER: ['OFFICER'],
};

// Returns the message to send back, or null when it is allowed.
function roleProblem(giver, role) {
  if (!ROLES.includes(role)) return 'Unknown role.';
  if ((Object.hasOwn(GIVES, giver) ? GIVES[giver] : []).includes(role)) return null;
  return giver === 'OPS_MANAGER' ? 'You can only add officers. Ask a director to add this person.' : 'You can\'t give someone that role.';
}

module.exports = { ROLES, roleProblem };
