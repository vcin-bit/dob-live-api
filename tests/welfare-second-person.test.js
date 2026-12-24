// Runs without a network or database: node --test tests/welfare-second-person.test.js
process.env.CONTROL_WELFARE_PHONE_2 = '+440000000002'; process.env.CONTROL_WELFARE_NAME_2 = 'Pat';
process.env.CONTROL_URGENT_PHONE = '+440000000001'; process.env.RENDER_EXTERNAL_URL = 'https://api.example';
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const realTwilio = require('twilio');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
const DAVID = '+440000000001', PAT = '+440000000002';

let rows, sms, calls, down, dbDown, hang; // hang: which database calls never reply
stub('../lib/supabase', { from: table => {
  let change = null, single = false; const tests = [];
  const q = {
    insert: r => { if (hang.includes('insert')) return new Promise(() => {}); if (!dbDown) rows.push({ table, ...r }); return Promise.resolve({ error: dbDown ? { message: 'down' } : null }); },
    update: v => { change = v; return q; }, select: () => q, limit: () => q, gte: () => q, lte: (c, v) => { if (table === 'welfare_alerts') tests.push(r => r[c] !== undefined && r[c] !== null && r[c] <= v); return q; }, neq: () => q, in: () => q, order: () => q,
    is: (c, v) => { tests.push(r => (r[c] ?? null) === v); return q; }, not: (c, op, v) => { tests.push(r => r[c] !== v); return q; },
    maybeSingle: () => { single = true; return q; }, eq: (c, v) => { if (table === 'welfare_alerts') tests.push(r => r[c] === v); return q; },
    then: (ok, bad) => {
      if (table !== 'welfare_alerts') return Promise.resolve({ data: [{ id: 's' }], error: null }).then(ok, bad);
      if (change && hang.includes('update')) return new Promise(() => {});
      if (dbDown) return Promise.resolve({ data: null, error: { message: 'down' } }).then(ok, bad);
      const hit = rows.filter(r => r.table === table && tests.every(t => t(r)));
      if (change) hit.forEach(r => Object.assign(r, change));
      const data = hit.map(r => ({ second_told: null, claimed_at: null, ...r, officer: { id: r.officer_id, first_name: 'Sam', last_name: 'Example' } }));
      return Promise.resolve({ data: single ? data[0] || null : data, error: null }).then(ok, bad);
    },
  };
  return q;
} });
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = { id: req.headers['x-id'], company_id: 'c', role: 'OFFICER', first_name: 'Sam', last_name: 'Example' }; next(); }, requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async m => { sms.push(m); return down.includes(m.to) ? false : `SM${sms.length}`; }, sendEmail: async () => true });
stub('twilio', Object.assign(() => ({ calls: { create: async c => { if (down.includes(c.to)) throw new Error('refused'); calls.push(c); } } }), { validateRequest: realTwilio.validateRequest }));

let server, base, realError, n = 0;
before(async () => {
  realError = console.error; console.error = () => {};
  const app = express(); app.use(express.json(), express.urlencoded({ extended: true })); app.use('/api/control', require('../routes/control'));
  server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); console.error = realError; });
beforeEach(() => { mock.timers.reset(); rows = []; sms = []; calls = []; down = []; dbDown = false; hang = []; mock.timers.enable({ apis: ['setTimeout'] }); });
const post = async (path, body, id = `o${++n}`) => (await fetch(`${base}/api/control${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-id': id }, body: JSON.stringify(body) })).json();
const risk = async id => (await post('/ask', { question: 'I want to die PRIVATEWORDS' }, id)).data.answer;
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const wait = async ms => { mock.timers.tick(ms); await settle(); };
const to = list => list.map(x => x.to);
const link = () => calls[0].twiml.match(/action="([^"]+)"/)[1];
const press = (url, { digits = '1', token = 'made-up' } = {}) => fetch(base + new URL(url).pathname, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': realTwilio.getExpectedTwilioSignature(token, url, { Digits: digits }) }, body: new URLSearchParams({ Digits: digits }) });

test('David is told first, and the second person is told if no key is pressed', async () => {
  assert.match(await risk(), /texted David and I'm ringing his phone\. If he doesn't answer, I'll text and ring Pat/);
  assert.deepEqual([to(sms), to(calls)], [[DAVID], [DAVID]]); assert.equal(rows[0].second_due, true);
  await wait(89 * 1000); assert.equal(sms.length, 1);
  await wait(2 * 1000); assert.deepEqual([to(sms), to(calls)], [[DAVID, PAT], [DAVID, PAT]]);
  assert.match(sms[1].body, /David has not answered/); assert.doesNotMatch(calls[1].twiml, /Gather/);
  assert.equal(rows[0].second_told, true); assert.equal(rows[0].second_due, false); assert.equal(rows[0].text_ids.length, 2);
  assert.doesNotMatch(JSON.stringify([rows, sms, calls]), /PRIVATEWORDS/); assert.doesNotMatch(calls[0].twiml, /Example/);
});
test('pressing a key stops the second person being told', async () => {
  await risk(); const res = await press(link());
  assert.equal(res.status, 200); assert.match(await res.text(), /Pat will not be rung/);
  assert.ok(rows[0].answered_at); await wait(200 * 1000); assert.equal(sms.length, 1); assert.equal(calls.length, 1);
});
test('a key press that Twilio did not sign is refused, and the second person is still told', async () => {
  await risk(); assert.equal((await press(link(), { token: 'wrong' })).status, 403);
  await wait(91 * 1000); assert.deepEqual(to(sms), [DAVID, PAT]);
});
test('a late key press does not claim the second person was not rung', async () => {
  await risk(); await wait(91 * 1000); assert.doesNotMatch(await (await press(link())).text(), /will not be rung/);
});
test('if David cannot be rung, the second person is told at once', async () => {
  down = [DAVID]; assert.match(await risk(), /could not reach David.*Pat/); assert.deepEqual(to(calls), [PAT]); assert.equal(rows[0].second_told, true);
  down = [DAVID, PAT]; assert.match(await risk(), /did not go through.*0121/);
});
test('the second person is told when the database is down, unless David pressed a key', async () => {
  dbDown = true; await risk(); await wait(91 * 1000); assert.deepEqual(to(sms), [DAVID, PAT]);
  sms = []; calls = []; await risk(); assert.match(await (await press(link())).text(), /will not be rung/); await wait(91 * 1000); assert.deepEqual(to(sms), [DAVID]);
});
test('a second message within five minutes texts David again but does not start a second follow-up', async () => {
  await risk('same'); await risk('same'); assert.deepEqual([to(sms), to(calls)], [[DAVID, DAVID], [DAVID]]);
  await wait(91 * 1000); assert.deepEqual(to(sms), [DAVID, DAVID, PAT]);
});
test('it tries the second person again if the first try fails', async () => {
  await risk(); down = [PAT]; await wait(91 * 1000); assert.deepEqual(to(calls), [DAVID]); down = [];
  await wait(20 * 1000); assert.deepEqual(to(calls), [DAVID, PAT]); assert.equal(rows[0].second_told, true);
});
test('an alert left waiting by a restart is passed on once', async () => {
  rows.push({ table: 'welfare_alerts', id: 'left', officer_id: 'o-left', second_due: true, text_ids: [], created_at: '2026-01-01T00:00:00.000Z' });
  const tell = mock.fn(async () => ({ sid: 'SM9', texted: true, called: true }));
  const { sweep } = require('../services/welfareSecond');
  await sweep(tell); await sweep(tell);
  assert.equal(tell.mock.callCount(), 1); assert.equal(tell.mock.calls[0].arguments[0].first_name, 'Sam'); assert.deepEqual(rows[0].text_ids, ['SM9']);
});
test('after a restart the text says the place is not known', async () => {
  rows.push({ table: 'welfare_alerts', id: 'left2', officer_id: 'o-left2', second_due: true, text_ids: [], created_at: '2026-01-01T00:00:00.000Z' });
  mock.timers.reset(); mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  require('../routes/control').startWelfareCheck(); await wait(11 * 1000);
  assert.deepEqual(to(sms), [PAT]); assert.match(sms[0].body, /Sam Example now \(where they are working is not known/);
});
test('a database that never replies does not hold up the answer, and the second person is still told', async () => {
  hang = ['insert']; const answer = risk(); while (calls.length === 0) await new Promise(r => setImmediate(r));
  await settle(); await wait(5 * 1000); assert.match(await answer, /ringing his phone/);
  await wait(86 * 1000); assert.deepEqual(to(sms), [DAVID, PAT]);
});
test('the second person is told when only the claim never gets a reply', async () => {
  await risk(); hang = ['update']; await wait(91 * 1000); assert.deepEqual(to(sms), [DAVID]);
  await wait(5 * 1000); assert.deepEqual(to(sms), [DAVID, PAT]);
});
test('an alert whose record never saved gets three tries too', async () => {
  dbDown = true; await risk(); down = [PAT]; await wait(91 * 1000); down = []; await wait(20 * 1000); assert.deepEqual(to(calls), [DAVID, PAT]);
});
test('an alert claimed just before a restart is tried again, unless it was answered, sent or just claimed', async () => {
  const now = Date.parse('2026-01-01T12:00:00Z'), at = min => new Date(now - min * 60000).toISOString();
  const row = (id, more) => rows.push({ table: 'welfare_alerts', id, officer_id: id, second_due: false, text_ids: [], created_at: at(10), claimed_at: at(3), ...more });
  row('lost'); row('refused', { second_told: false }); row('sent', { second_told: true }); row('answered', { answered_at: at(1) });
  row('now', { claimed_at: at(1) }); row('old', { second_told: false, created_at: at(90) }); row('asked', { claimed_at: undefined });
  const who = []; const tell = async o => { who.push(o.id); return { texted: true, called: true }; };
  const { sweep } = require('../services/welfareSecond');
  await sweep(tell, now); await sweep(tell, now); assert.deepEqual(who, ['lost', 'refused']);
});
test('a key press during the retries stops them', async () => {
  await risk(); down = [PAT]; await wait(91 * 1000); assert.equal(sms.length, 2);
  assert.doesNotMatch(await (await press(link())).text(), /will not be rung/); down = []; await wait(60 * 1000); assert.deepEqual(to(calls), [DAVID]);
});
test('asking David to get in touch goes to him only', async () => { await post('/contact-me', { by: 'text' }); await wait(200 * 1000); assert.deepEqual(to(sms), [DAVID]); });
