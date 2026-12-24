// Runs without a network or database: node --test tests/own-licence.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ownLicence } = require('../lib/ownLicence');
const N = '1234567890123456', OTHER = '6543210987654321', today = '2026-12-24';
const run = (user, updates) => ({ ...ownLicence(user, updates, today), updates });

test('a blank number and date can be filled in, and spaces are tidied', () => {
  for (const old of [null, '', 'PENDING']) {
    assert.deepEqual(run({ sia_licence_number: old, sia_expiry_date: null }, { sia_licence_number: '1234 5678 9012 3456', sia_expiry_date: '2028-06-24' }),
      { updates: { sia_licence_number: N, sia_expiry_date: '2028-06-24' } });
  }
});
test('a saved number or date cannot be changed by the officer', () => {
  assert.match(run({ sia_licence_number: N }, { sia_licence_number: OTHER }).error, /already saved/);
  assert.match(run({ sia_expiry_date: '2027-01-01' }, { sia_expiry_date: '2029-01-01' }).error, /already saved/);
});
test('blank or unchanged values are left out, so a saved licence cannot be wiped', () => {
  for (const [n, d] of [[null, null], ['', ''], [N, '2027-01-01']]) {
    assert.deepEqual(run({ sia_licence_number: N, sia_expiry_date: '2027-01-01' }, { phone: '1', sia_licence_number: n, sia_expiry_date: d }), { updates: { phone: '1' } });
  }
});
test('a wrong number, an impossible date and a past date are refused in plain words', () => {
  for (const n of ['12345', N + '7', 'abcdefghijklmnop']) assert.match(run({}, { sia_licence_number: n }).error, /16 digits/);
  for (const d of ['2028-02-31', 'soon']) assert.match(run({}, { sia_expiry_date: d }).error, /check your licence expiry/);
  assert.match(run({}, { sia_expiry_date: '2026-12-23' }).error, /has passed/);
  assert.deepEqual(run({}, { sia_expiry_date: today }), { updates: { sia_expiry_date: today } });
});
test('a date more than 4 years ahead is refused', () => {
  for (const d of ['2082-06-24', '2030-12-25']) assert.match(run({}, { sia_expiry_date: d }).error, /too far ahead/);
  assert.deepEqual(run({}, { sia_expiry_date: '2030-12-24' }), { updates: { sia_expiry_date: '2030-12-24' } });
});
test('saving other profile details still works', () => {
  assert.deepEqual(run({}, { first_name: 'Sam', sia_licence_type: 'Door Supervisor' }), { updates: { first_name: 'Sam', sia_licence_type: 'Door Supervisor' } });
});

// The route: saves, then emails the office without the number.
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
let officer, emails, emailWorks;
stub('../lib/supabase', { from: () => { let change; const q = { update: v => { change = v; return q; }, eq: () => q, select: () => q, single: async () => ({ data: Object.assign(officer, change), error: null }) }; return q; } });
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = officer; next(); }, requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendEmail: async m => { emails.push(m); if (emailWorks === 'throws') throw new Error('down'); return emailWorks; } });
const save = async body => {
  const express = require('express'), app = express(); app.use(express.json(), require('../routes/users'));
  const server = app.listen(0); await new Promise(r => server.once('listening', r));
  try { const r = await fetch(`http://127.0.0.1:${server.address().port}/me`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; }
  finally { server.close(); }
};
test('adding a licence saves it and asks the office to check, even when the email fails', async () => {
  const realError = console.error, logs = []; console.error = (...a) => logs.push(a.join(' '));
  try {
    for (emailWorks of [true, false, 'throws']) {
      officer = { id: 'o1', first_name: 'Sam <b>', last_name: 'Example' }; emails = [];
      assert.equal((await save({ sia_licence_number: N, bs7858_expiry_date: '2030-01-01' })).status, 200);
      assert.equal(officer.sia_licence_number, N); assert.equal(officer.bs7858_expiry_date, undefined);
      assert.equal(emails.length, 1); assert.match(emails[0].html, /Sam &lt;b&gt; Example added their SIA licence/);
      assert.ok(!JSON.stringify(emails).includes(N));
    }
  } finally { console.error = realError; }
  assert.equal(logs.length, 2); assert.ok(!logs.join().includes('Sam'));
});
test('no email when nothing about the main licence changed, or when it is refused', async () => {
  officer = { id: 'o1', sia_licence_number: N }; emails = [];
  assert.equal((await save({ phone: '1', sia_licence_number: N })).status, 200);
  assert.equal((await save({ sia_licence_number: OTHER })).status, 400);
  assert.equal(officer.sia_licence_number, N); assert.equal(emails.length, 0);
});
