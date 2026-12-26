// Runs without a network or database: node --test tests/safety-check.test.js
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
process.env.ESCALATION_PHONE_1 = '+440000000001';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

let shift, sent, emails, logged, broken, brokenTable, twilioDown;
// Behaves like the real client: failures come back as { error }, and an update only touches a row that matches
stub('../lib/supabase', { from: table => {
  let change = null, row = null; const wants = [];
  const fails = () => broken || brokenTable === table;
  const q = {
    insert: r => { row = r; return q; },
    update: v => { change = v; return q; },
    eq: (col, v) => { if (change && col !== 'id') wants.push([col, v]); return q; },
    is: (col, v) => { if (change) wants.push([col, v]); return q; },
    then: (ok, bad) => Promise.resolve().then(() => {
      if (fails() || (change && brokenTable === 'updates')) return { data: null, error: { message: 'database is down' } };
      if (row) { logged.push(row); return { data: null, error: null }; }
      if (change) {
        if (wants.some(([col, v]) => (shift[col] ?? null) !== v)) return { data: [], error: null };
        Object.assign(shift, change); return { data: [{ id: shift.id }], error: null };
      }
      return { data: table === 'shifts' ? [{ ...shift }] : [...logged], error: null };
    }).then(ok, bad),
  };
  for (const f of ['select', 'in', 'gte', 'order', 'limit']) q[f] = () => q;
  return q;
} });
stub('../middleware/auth', { authenticate: (req, res, next) => next(), requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async () => true, sendEmail: async m => { emails.push(m); return true; } });
stub('twilio', () => ({ messages: { create: async m => { if (twilioDown) throw new Error('down'); sent.push(['text', m.to]); texts.push(m.body); } }, calls: { create: async c => { if (twilioDown) throw new Error('down'); sent.push(['call', c.to]); } } }));

const texts = [];
let n = 0;
let server, base;
before(async () => { const app = express(); app.use(express.json(), require('../routes/escalation')); server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => server.close());
beforeEach(() => {
  sent = []; emails = []; logged = []; texts.length = 0; broken = false; brokenTable = null; twilioDown = false;
  shift = { id: `sh${++n}`, site_id: 's', status: 'ACTIVE', safety_alert_level: 0, site: { id: 's', name: 'Example Park' }, officer: { id: 'o', first_name: 'Sam', last_name: 'Example', phone: '07000000002', company_id: 'c' } };
});
const longAgo = () => { if (shift.last_safety_alert_at) shift.last_safety_alert_at = new Date(Date.now() - 5 * 60000).toISOString(); };
const run = async minutesLate => {
  sent = []; if (shift.safety_alert_level < 4) longAgo(); shift.checked_in_at = new Date(Date.now() - (60 + minutesLate) * 60000 - 5000).toISOString();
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
const quietly = async fn => { const err = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = err; } };
const late = mins => { shift.checked_in_at = new Date(Date.now() - (60 + mins) * 60000 - 5000).toISOString(); };
const { tick, runSafetyChecks } = require('../services/safetyChecks');

test('when it goes wrong the answer says only that it failed', () => quietly(async () => {
  broken = true; const r = await run(30); assert.equal(r.status, 500); assert.deepEqual(r.body, { error: 'failed' });
}));
test('two runs at the same moment send each alert once', async () => {
  for (const [mins, count] of [[5, 1], [10, 1], [15, 1], [20, 2]]) {
    late(mins); longAgo(); sent = [];
    await Promise.all([runSafetyChecks(), runSafetyChecks(), runSafetyChecks()]);
    assert.equal(sent.length, count, `${mins} minutes`);
  }
  assert.equal(logged.length, 1);
});
test('if the last checks cannot be read, the officer is not wrongly texted', () => quietly(async () => {
  brokenTable = 'occurrence_logs'; late(30);
  await assert.rejects(runSafetyChecks()); assert.deepEqual(sent, []); assert.equal(shift.safety_alert_level, 0);
}));
test('if control cannot be reached it is sent on the very next try', () => quietly(async () => {
  shift.safety_alert_level = 3; late(20); twilioDown = true;
  await assert.rejects(runSafetyChecks()); assert.equal(logged.length, 0);
  twilioDown = false; await runSafetyChecks();
  assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]); assert.equal(shift.safety_alert_level, 4);
}));
test('database down: control is texted after three tries, not again for 30 minutes, then told when it works', () => quietly(async () => {
  let clock = Date.now(); const go = () => tick({ retryMs: 1, now: () => clock });
  broken = true; late(-30);
  await go(); assert.deepEqual(sent, [['text', CONTROL]]); assert.match(texts[0], /not working/);
  clock += 5 * 60000; await go(); assert.equal(sent.length, 1);
  clock += 26 * 60000; await go(); assert.equal(sent.length, 2);
  broken = false; late(-30); clock = Date.now(); await go();
  assert.equal(sent.length, 3); assert.match(texts[2], /working again/);
  await go(); assert.equal(sent.length, 3);
}));
test('a short database blip is retried and nobody is texted', () => quietly(async () => {
  broken = true; late(-30); setTimeout(() => { broken = false; }, 15);
  await tick({ retryMs: 30 }); assert.deepEqual(sent, []);
}));
test('if the alert step cannot be saved, control is still told, once', () => quietly(async () => {
  shift.safety_alert_level = 3; late(20); brokenTable = 'updates';
  await assert.rejects(runSafetyChecks()); await assert.rejects(runSafetyChecks());
  assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]);
}));
test('a claim for control that was never sent is picked up, and once sent is not repeated', async () => {
  shift.safety_alert_level = 4; shift.last_safety_alert_at = new Date(Date.now() - 60000).toISOString(); late(25);
  await runSafetyChecks(); assert.deepEqual(sent, []); // may still be going out
  longAgo(); await runSafetyChecks();
  assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]); assert.equal(logged.length, 1);
  await runSafetyChecks(); assert.equal(sent.length, 2);
});
test('steps to the officer are at least four minutes apart', async () => {
  late(24); for (let i = 0; i < 4; i++) await runSafetyChecks();
  assert.deepEqual(sent, [['text', OFFICER]]);
});
test('if texts are down the warning goes by email', () => quietly(async () => {
  shift.safety_alert_level = 3; late(20); twilioDown = true;
  await tick({ retryMs: 1, now: () => Date.now() + 3600000 * 2 });
  assert.equal(emails.length, 1); assert.match(emails[0].subject, /not working/); assert.doesNotMatch(emails[0].html, /Sam|Example/);
}));

test('the officer is emailed once when a check is due, before any text, with no names in it', async () => {
  shift.officer.email = 'officer@example.test';
  await run(-1); assert.equal(emails.length, 0);
  shift.checked_in_at = new Date(Date.now() - 61 * 60000).toISOString();
  await runSafetyChecks(); await runSafetyChecks();
  assert.equal(emails.length, 1); assert.deepEqual(sent, []);
  assert.equal(emails[0].to, 'officer@example.test');
  assert.doesNotMatch(emails[0].subject + emails[0].html, /Sam|Example Park/);
});
test('an officer with no phone number still gets the email', async () => {
  shift.officer.email = 'officer@example.test'; shift.officer.phone = null;
  await run(6); assert.equal(emails.length, 1); assert.deepEqual(sent, []);
});
test('no officer email: every other step is as before', async () => {
  await run(5); assert.deepEqual(sent, [['text', OFFICER]]); assert.equal(emails.length, 0);
});

test('after an SOS the officer is not emailed, texted or rung, and control is still told at 20 minutes', async () => {
  shift.officer.email = 'officer@example.test';
  logged.push({ occurred_at: new Date().toISOString(), log_type: 'EMERGENCY', type_data: { panic: true } });
  for (const late of [5, 10, 15]) { await run(late); assert.deepEqual(sent, [], `${late} minutes`); }
  assert.equal(emails.length, 0);
  await run(20); assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]);
  assert.match(texts[0], /pressed SOS earlier, so their phone has been kept quiet/);
  assert.doesNotMatch(texts[0], /contact attempts failed/);
  await run(25); assert.deepEqual(sent, []);
});
test('an SOS part way through the steps stops the next call', async () => {
  await run(5); assert.deepEqual(sent, [['text', OFFICER]]);
  logged.push({ occurred_at: new Date().toISOString(), log_type: 'EMERGENCY', type_data: { panic: true } });
  await run(10); assert.deepEqual(sent, []);
  await run(20); assert.deepEqual(sent, [['text', CONTROL], ['call', CONTROL]]);
});
test('a safety check after the SOS brings the texts back', async () => {
  const { sosSinceLastCheck } = require('../services/sosQuiet');
  const at = (mins, type_data) => ({ occurred_at: new Date(Date.now() - mins * 60000).toISOString(), type_data });
  assert.equal(sosSinceLastCheck([at(70, { check_call: true }), at(80, { panic: true })]), false);
  assert.equal(sosSinceLastCheck([at(70, { panic: true }), at(80, { check_call: true })]), true);
  assert.equal(sosSinceLastCheck([at(60, { missed_check: true }), at(70, { panic: true })]), true);
  assert.equal(sosSinceLastCheck([]), false);
  shift.checked_in_at = null; shift.start_time = new Date(Date.now() - 300 * 60000).toISOString();
  logged.push(at(66, { check_call: true }), at(80, { panic: true }));
  await runSafetyChecks(); assert.deepEqual(sent, [['text', OFFICER]]);
});
