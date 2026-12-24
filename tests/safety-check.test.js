// Runs without a network or database: node --test tests/safety-check.test.js
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
process.env.ESCALATION_PHONE_1 = '+440000000001';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

let shift, sent, logged, broken;
stub('../lib/supabase', { from: table => {
  let change = null;
  const q = {
    insert: async row => { logged.push(row); return {}; },
    update: v => { change = v; return q; },
    then: (ok, bad) => {
      if (broken) return Promise.reject(new Error('Sam Example at Example Park')).then(ok, bad);
      if (change) Object.assign(shift, change);
      return Promise.resolve({ data: table === 'shifts' ? [shift] : [] }).then(ok, bad);
    },
  };
  for (const f of ['select', 'eq', 'gte', 'order', 'limit']) q[f] = () => q;
  return q;
} });
stub('../middleware/auth', { authenticate: (req, res, next) => next(), requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async () => true, sendEmail: async () => true });
stub('twilio', () => ({ messages: { create: async m => { sent.push(['text', m.to]); } }, calls: { create: async c => { sent.push(['call', c.to]); } } }));

let server, base;
before(async () => { const app = express(); app.use(express.json(), require('../routes/escalation')); server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());
beforeEach(() => {
  sent = []; logged = []; broken = false;
  shift = { id: 'sh', site_id: 's', status: 'ACTIVE', safety_alert_level: 0, site: { id: 's', name: 'Example Park' }, officer: { id: 'o', first_name: 'Sam', last_name: 'Example', phone: '07000000002', company_id: 'c' } };
});
const run = async minutesLate => {
  sent = []; shift.checked_in_at = new Date(Date.now() - (60 + minutesLate) * 60000 - 5000).toISOString();
  const res = await fetch(`${base}/cron-check`, { method: 'POST' });
  const text = await res.text();
  assert.doesNotMatch(text, /Sam|Example|\d{4}-\d\d-\d\d/);
  return { status: res.status, body: JSON.parse(text) };
};
const OFFICER = '+447000000002', CONTROL = '+440000000001';

test('each step still goes out at 5, 10, 15 and 20 minutes late, once, and the answer holds counts only', async () => {
  assert.deepEqual((await run(-1)).body, { checked: 1, overdue: 0, alerts: 0 }); assert.deepEqual(sent, []);
  assert.deepEqual((await run(4)).body, { checked: 1, overdue: 1, alerts: 0 }); assert.deepEqual(sent, []);
  for (const [late, expected] of [[5, [['text', OFFICER]]], [10, [['call', OFFICER]]], [15, [['call', OFFICER]]], [20, [['text', CONTROL], ['call', CONTROL]]]]) {
    const r = await run(late);
    assert.equal(r.status, 200); assert.deepEqual(r.body, { checked: 1, overdue: 1, alerts: 1 }); assert.deepEqual(sent, expected, `${late} minutes`);
  }
  assert.equal(logged.length, 1); assert.equal(logged[0].type_data.auto_escalated, true);
  await run(25); assert.deepEqual(sent, []);
});
test('an officer with no phone number: control is still told at 20 minutes', async () => {
  shift.officer.phone = null;
  await run(15); assert.deepEqual(sent, []);
  await run(20); assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]);
});
test('a shift marked as not needing safety checks is left alone', async () => {
  shift.check_calls_required = false;
  assert.equal((await run(30)).body.checked, 0); assert.deepEqual(sent, []);
});
test('when it goes wrong the answer says only that it failed', async () => {
  broken = true; const err = console.error; console.error = () => {};
  try { const r = await run(30); assert.equal(r.status, 500); assert.deepEqual(r.body, { error: 'failed' }); } finally { console.error = err; }
});
