// Runs without a network or database: node --test tests/check-call.test.js
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
process.env.ESCALATION_PHONE_1 = '+440000000001'; process.env.W3W_API_KEY = 'made-up';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

let sent, emails, logged, resets, dbDown, dbSlow, twilioDown, emailDown, texts;
stub('../lib/supabase', { from: table => {
  let row = null, change = null; const where = {};
  const q = {
    insert: r => { row = r; return q; }, update: v => { change = v; return q; }, select: () => q, single: () => q,
    eq: (c, v) => { where[c] = v; return q; },
    then: (ok, bad) => new Promise(r => setTimeout(r, dbSlow)).then(() => {
      if (dbDown) return { data: null, error: { message: 'database is down' } };
      if (row) logged.push(row);
      if (change) resets.push({ table, ...where });
      return { data: table === 'sites' ? { name: 'Example Park' } : null, error: null };
    }).then(ok, bad),
  };
  return q;
} });
const officer = { id: 'o1', company_id: 'c', first_name: 'Sam', last_name: 'Example', safe_pin: '1111', duress_pin: '2222' };
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = officer; next(); }, requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async () => true, sendEmail: async m => { emails.push(m); return !emailDown; } });
const make = kind => ({ create: async m => { if (twilioDown) throw new Error('down'); sent.push(kind); if (m.body) texts.push(m.body); } });
stub('twilio', () => ({ messages: make('text'), calls: make('call') }));

let server, base; const realFetch = global.fetch, realError = console.error, realLog = console.log;
before(async () => { const app = express(); app.use(express.json(), require('../routes/escalation')); server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; console.error = console.log = () => {}; });
after(() => { server.close(); global.fetch = realFetch; console.error = realError; console.log = realLog; });
beforeEach(() => { sent = []; emails = []; logged = []; resets = []; texts = []; dbDown = false; dbSlow = 0; twilioDown = emailDown = false; global.fetch = async () => ({ json: async () => ({ words: 'one.two.three' }) }); });
const post = async (path, body) => { const r = await realFetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const check = pin => post('/check-call', { pin, site_id: 's', shift_id: 'sh', lat: 52.5, lng: -2 });
const settle = () => new Promise(r => setTimeout(r, 30));
const NORMAL = { status: 200, body: { success: true, message: 'Check call logged' } };

test('a saved check says so and clears the alert on the officer\'s own shift only', async () => {
  assert.deepEqual(await check('1111'), NORMAL);
  assert.equal(logged.length, 1); assert.deepEqual(sent, []);
  assert.deepEqual(resets, [{ table: 'shifts', id: 'sh', officer_id: 'o1' }]);
});
test('a check that was not saved is never reported as logged', async () => {
  dbDown = true; const r = await check('1111');
  assert.equal(r.status, 503); assert.match(r.body.error, /NOT saved/); assert.equal(resets.length, 0);
});
test('the duress alert goes even when nothing can be saved, and the screen looks normal', async () => {
  dbDown = true; assert.deepEqual(await check('2222'), NORMAL); await settle();
  assert.deepEqual(sent.sort(), ['call', 'text']);
});
test('duress answers the same as a normal check, and does not wait for the alert', async () => {
  global.fetch = (u, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('slow'))));
  const t = Date.now(); assert.deepEqual(await check('2222'), NORMAL); assert.ok(Date.now() - t < 500);
});
test('a wrong PIN is refused', async () => { assert.equal((await check('9999')).status, 403); assert.equal(logged.length, 0); });
test('panic: a slow what3words look-up holds the alert for no more than about 3 seconds', async () => {
  global.fetch = (u, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('slow'))));
  const t = Date.now(); const r = await post('/panic', { site_id: 's', lat: 52.5, lng: -2 });
  assert.equal(r.status, 200); assert.ok(Date.now() - t < 4000); assert.match(texts[0], /GPS: 52\.50000/);
});
test('panic goes out with the database down', async () => {
  dbDown = true; const r = await post('/panic', { site_id: 's' });
  assert.equal(r.status, 200); assert.deepEqual(sent.sort(), ['call', 'text']);
});
test('panic: if the text and call fail, control is emailed; if that fails too the officer is told', async () => {
  assert.equal((await post('/panic', { site_id: 's' })).body.email_only, false);
  twilioDown = true; const byEmail = await post('/panic', { site_id: 's' });
  assert.equal(byEmail.status, 200); assert.equal(byEmail.body.email_only, true);
  assert.equal(emails.length, 1); assert.match(emails[0].subject, /URGENT: PANIC/);
  emailDown = true; const r = await post('/panic', { site_id: 's' }); assert.equal(r.status, 502); assert.equal(r.body.error, 'SOS not sent');
});
