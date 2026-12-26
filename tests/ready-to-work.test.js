// Runs without a network or database: node --test tests/ready-to-work.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/readiness');
const user = { sia_licence_number: '1234 5678 9012 3456', sia_expiry_date: '2029-01-01' };
const today = '2027-01-10';
const all = { right_to_work_on: today, sia_licence_on: today, sia_licence_ref: R.licenceRef(user), identity_on: today, sanctions_credit_on: today, history_on: today };
const st = (row, more = {}) => R.statusOf({ row, user, today, ...more });

test('a new officer is stopped until all five checks and the sign-off are in', () => {
  assert.equal(st(null).missing.length, 5);
  assert.match(R.bookingAnswer(st(null), 'Sam').block, /^Sam can't be given a shift yet\. Still to do: Right to work checked;/);
  assert.match(R.bookingAnswer(st(all), 'Sam').block, /director has not signed them off/);
  assert.deepEqual(R.bookingAnswer(st({ ...all, signed_off_on: today }), 'Sam'), { block: null, warnings: [] });
});
test('an officer already working is only warned', () => {
  const a = R.bookingAnswer(st({ already_working: true, first_shift_on: '2026-05-01' }), 'Sam');
  assert.equal(a.block, null); assert.equal(a.warnings.length, 2);
});
test('the licence check stops counting when the licence ends or its details change', () => {
  const row = { ...all, signed_off_on: today };
  assert.equal(st(row, { on: '2029-01-01' }).ready, true);
  assert.equal(st(row, { on: '2029-01-02' }).ready, false);
  assert.equal(st(row, { user: { ...user, sia_licence_number: '6543210987654321' } }).ready, false);
  assert.equal(st(row, { user: { ...user, sia_licence_number: '1234567890123456' } }).ready, true);
});
test('full screening is due 84 days after the first shift, plus the extension', () => {
  assert.equal(st({ first_shift_on: '2026-10-18' }).full_due_on, '2027-01-10');
  assert.equal(st({ first_shift_on: '2026-10-18' }).overdue, false);
  assert.equal(st({ first_shift_on: '2026-10-17' }).overdue, true);
  assert.equal(st({ first_shift_on: '2026-10-17', extension_weeks: 4 }).full_due_on, '2027-02-06');
  assert.equal(st({ first_shift_on: '2026-10-17', full_passed_on: today }).overdue, false);
  assert.equal(st(null, { firstShift: null }).full_due_on, null);
});
test('right to work stops counting after its end date', () => {
  const row = { ...all, signed_off_on: today, right_to_work_ends: '2027-02-01' };
  assert.equal(st(row, { on: '2027-02-01' }).ready, true);
  assert.match(R.bookingAnswer(st(row, { on: '2027-02-02' }), 'Sam').block, /Right to work needs checking again/);
});
test('the vetting status shown elsewhere follows the checks', () => {
  assert.equal(st(null).vetting_status, 'NOT_STARTED');
  assert.equal(st({ identity_on: today }).vetting_status, 'IN_PROGRESS');
  assert.equal(st({ ...all, signed_off_on: today, full_passed_on: today }).vetting_status, 'COMPLETE');
});
test('an ended licence or right to work stops a booking for someone already working too', () => {
  const row = { already_working: true };
  assert.equal(R.bookingAnswer(st(row), 'Sam').block, null);
  for (const s of [st(row, { on: '2029-01-02' }), st({ ...row, right_to_work_on: today, right_to_work_ends: '2027-01-09' })]) {
    const a = R.bookingAnswer(s, 'Sam'); assert.match(a.block, /ended by this shift|checking again before this shift/); assert.doesNotMatch(a.block, /Still to do/); assert.equal(a.onlyEnded, true);
  }
  assert.equal(R.bookingAnswer(st(row, { user: { sia_licence_number: null, sia_expiry_date: null } }), 'Sam').block, null);
});
test('complete is only shown while the checks and the sign-off stand', () => {
  const row = { ...all, signed_off_on: today, full_passed_on: today };
  assert.equal(st(row).vetting_status, 'COMPLETE');
  assert.equal(st({ ...row, identity_on: null }).vetting_status, 'IN_PROGRESS');
  assert.equal(st({ ...row, signed_off_on: null }).vetting_status, 'IN_PROGRESS');
});
