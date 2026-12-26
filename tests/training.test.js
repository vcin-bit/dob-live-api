// Runs without a network or database: node --test tests/training.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/training');
const state = (records, key, today) => T.standing(records, today).find(s => s.course === key).state;

test('a course is in date, ends soon within 8 weeks, then ended the day after its end date', () => {
  const r = [{ course: 'fire_warden', completed_on: '2026-07-31', ends_on: '2029-07-31' }];
  assert.equal(state(r, 'fire_warden', '2029-06-04'), 'ok');
  assert.equal(state(r, 'fire_warden', '2029-06-05'), 'soon');
  assert.equal(state(r, 'fire_warden', '2029-07-31'), 'soon');
  assert.equal(state(r, 'fire_warden', '2029-08-01'), 'ended');
});
test('courses for everyone show as missing, job-only ones stay blank', () => {
  assert.equal(state([], 'health_safety'), 'missing');
  assert.equal(state([], 'fire_warden'), 'none');
  assert.equal(state([{ course: 'health_safety', completed_on: '2026-01-01', cancelled_at: 'x' }], 'health_safety'), 'missing');
});
test('the newest pass counts, in any order', () => {
  const old = { course: 'act_awareness', completed_on: '2025-01-01', ends_on: '2026-01-01', can_do_on: '2025-02-01' }, now = { course: 'act_awareness', completed_on: '2026-12-01', ends_on: '2027-12-01' };
  for (const r of [[old, now], [now, old]]) {
    const s = T.standing(r, '2026-12-26').find(x => x.course === 'act_awareness');
    assert.equal(s.state, 'ok'); assert.equal(s.can_do, false);
  }
});
test('months are added to the same day, or the last day of a shorter month', () => {
  assert.equal(T.addMonths('2026-07-31', 36), '2029-07-31');
  assert.equal(T.addMonths('2024-02-29', 12), '2025-02-28');
  assert.equal(T.addMonths('2026-12-31', 2), '2027-02-28');
});
test('impossible dates are refused', () => {
  for (const d of ['2026-02-30', '2026-13-01', '', null, ['2026-01-01'], '2026-1-1']) assert.equal(T.isDate(d), false);
  assert.equal(T.isDate('2024-02-29'), true);
});
test('one person with two logins counts as the same person', () => {
  const a = { id: '1', first_name: 'Sam ', last_name: 'Example', phone: '07700 900001' };
  assert.equal(T.samePerson(a, { id: '2', first_name: 'sam', last_name: 'EXAMPLE' }), true);
  assert.equal(T.samePerson(a, { id: '2', first_name: 'Samuel', last_name: 'Example', phone: '+447700900001' }), true);
  assert.equal(T.samePerson(a, { id: '2', first_name: 'Jo', last_name: 'Example', phone: '07700 900002' }), false);
  assert.equal(T.samePerson({ id: '1' }, { id: '2' }), false);
});
test('records can be cleared only 6 years after someone inactive left', () => {
  const can = (user, ...records) => T.canClear(user, records, '2026-12-26');
  const gone = { active: false, left_on: '2020-12-26' }, old = { completed_on: '2020-01-01', seen_at: '2020-01-02T10:00:00Z' };
  assert.equal(can(gone, old), true);
  assert.equal(can({ active: false, left_on: '2020-12-27' }, old), false);
  assert.equal(can({ active: true, left_on: '2020-01-01' }, old), false);
  assert.equal(can({ active: false, left_on: null }, old), false);
  // A mistyped leaving date, with anything recent on file, clears nothing.
  for (const recent of [{ seen_at: '2026-12-01T10:00:00Z' }, { can_do_on: '2026-12-01' }, { cancelled_at: '2026-12-01T10:00:00Z' }, { trainee_signed_at: '2026-12-01T10:00:00Z' }, { trainee_last_signed_at: '2026-12-01T10:00:00Z' }, { redo_at: '2026-12-01T10:00:00Z' }, { completed_on: '2026-12-01' }]) assert.equal(can({ active: false, left_on: '2016-12-26' }, old, { ...old, ...recent }), false);
});
test('a site line that needs a document waits, then joins the last step', () => {
  const lines = T.firstLines({ instructions: true, risk: false });
  assert.equal(lines.length, 8);
  assert.deepEqual(T.lastLines({ covered: lines }).length, 2);
  assert.deepEqual(T.lastLines({ covered: T.firstLines({ instructions: true, risk: true }) }), [T.LAST_LINE]);
});
test('licence qualifications: a gap never reads as missing, and each licence is listed once', () => {
  const user = { sia_licence_type: 'Door Supervisor', sia_expiry_date: '2029-05-10', sia_licence_type_2: 'Door Supervisor', sia_expiry_date_2: null };
  const [l, ...more] = T.licenceStanding([], user, '2026-12-26');
  assert.equal(more.length, 0);
  assert.equal(l.qualification.state, 'nofile'); assert.equal(l.first_aid.state, 'nofile'); assert.equal(l.refresher.state, 'before');
  assert.equal(T.licenceStanding([], user, '2028-11-10')[0].refresher.state, 'renew');
  assert.equal(T.licenceStanding([], { sia_licence_type: 'CCTV Operator' })[0].refresher, undefined);
  assert.deepEqual(T.licenceStanding([], { sia_licence_type: '' }), []);
});
test('a refresher counts for one renewal only', () => {
  const user = { sia_licence_type: 'Door Supervisor', sia_expiry_date: '2029-05-10' };
  const state = on => T.licenceStanding([{ course: 'refresher_door', completed_on: on }], user, '2026-12-26')[0].refresher.state;
  assert.equal(state('2026-05-10'), 'before');
  assert.equal(state('2026-05-11'), 'ok');
});
