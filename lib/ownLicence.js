// An officer can fill in their own main SIA licence number and expiry date while they are blank.
// Once saved they are locked, and only a manager can change them (PATCH /api/users/:id).
const isNumber = v => /^\d{16}$/.test(v || '');
const day = v => (v ? String(v).split('T')[0] : null);

function isRealDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !isNaN(d) && d.toISOString().startsWith(v);
}

// Tidies the licence fields in updates, or returns { error } in plain words for the officer.
function ownLicence(user, updates, today = new Date().toISOString().split('T')[0]) {
  if ('sia_licence_number' in updates) {
    const number = String(updates.sia_licence_number || '').replace(/[\s-]/g, '');
    if (!number || number === user.sia_licence_number) delete updates.sia_licence_number;
    // Anything saved that isn't 16 digits, such as "PENDING", counts as blank.
    else if (isNumber(user.sia_licence_number)) return { error: 'Your licence number is already saved. Ask your manager to change it.' };
    else if (!isNumber(number)) return { error: 'Your SIA licence number should be 16 digits. Please check it and try again.' };
    else updates.sia_licence_number = number;
  }
  if ('sia_expiry_date' in updates) {
    const expiry = day(updates.sia_expiry_date);
    if (!expiry || expiry === day(user.sia_expiry_date)) delete updates.sia_expiry_date;
    else if (user.sia_expiry_date) return { error: 'Your licence expiry date is already saved. Ask your manager to change it.' };
    else if (!isRealDate(expiry)) return { error: 'Please check your licence expiry date.' };
    else if (expiry < today) return { error: 'That expiry date has passed. Please check it, or speak to your manager.' };
    // A licence lasts 3 years, plus a little carried over on renewal. This catches slips such as 2082.
    else if (expiry > `${Number(today.slice(0, 4)) + 4}${today.slice(4)}`) return { error: 'That expiry date looks too far ahead. Please check the year on your licence.' };
    else updates.sia_expiry_date = expiry;
  }
  return {};
}

module.exports = { ownLicence };
