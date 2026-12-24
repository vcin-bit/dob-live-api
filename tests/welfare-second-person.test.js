// Runs without a network or database: node --test tests/welfare-second-person.test.js
process.env.CONTROL_WELFARE_PHONE_2 = '+440000000002'; process.env.CONTROL_WELFARE_NAME_2 = 'Pat';
process.env.CONTROL_URGENT_PHONE = '+440000000001';
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

const rows = [], sms = [], calls = []; let down = [];
stub('../lib/supabase', { from: t => { const q = { insert: async r => { rows.push([t, r]); return {}; }, then: ok => Promise.resolve({ data: [{ id: 's' }], error: null }).then(ok) }; for (const f of ['select', 'eq', 'limit']) q[f] = () => q; return q; } });
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = { id: req.headers['x-id'], company_id: 'c', role: 'OFFICER', first_name: 'Sam', last_name: 'Example' }; next(); }, requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async m => { sms.push(m); return down.includes(m.to) ? false : `SM${sms.length}`; }, sendEmail: async () => true });
stub('twilio', () => ({ calls: { create: async c => { if (down.includes(c.to)) throw new Error('refused'); calls.push(c.to); } } }));

test('a risk to life texts and rings both people, says who was told, and a contact request goes to David only', async () => {
  const app = express(); app.use(express.json(), require('../routes/control'));
  const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (id, path, body) => (await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-id': id }, body: JSON.stringify(body) })).json();
  const risk = async id => (await post(id, '/ask', { question: 'I want to die PRIVATEWORDS' })).data.answer;
  try {
    assert.match(await risk('a'), /to David and to Pat/); assert.equal(sms.length, 2); assert.equal(calls.length, 2);
    assert.deepEqual([rows[0][1].second_told, rows[0][1].text_ids.length], [true, 2]);
    down = ['+440000000001']; assert.match(await risk('b'), /could not reach David.*Pat/);
    down = ['+440000000002']; const c = await risk('c'); assert.match(c, /texted David/); assert.doesNotMatch(c, /Pat/); assert.equal(rows[2][1].second_told, false);
    down = ['+440000000001', '+440000000002']; assert.match(await risk('d'), /did not go through.*0121/);
    down = []; sms.length = 0; await post('e', '/contact-me', { by: 'text' }); assert.deepEqual(sms.map(m => m.to), ['+440000000001']);
    assert.doesNotMatch(JSON.stringify([rows, sms]), /PRIVATEWORDS/);
  } finally { server.close(); }
});
