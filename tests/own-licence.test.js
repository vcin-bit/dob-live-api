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
test('saving other profile details still works', () => {
  assert.deepEqual(run({}, { first_name: 'Sam', sia_licence_type: 'Door Supervisor' }), { updates: { first_name: 'Sam', sia_licence_type: 'Door Supervisor' } });
});
