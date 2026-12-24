// Runs without a network or database: node --test tests/limits.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
let checks = 0;
stub('@clerk/express', { verifyToken: async t => { checks++; if (!t.startsWith('good-')) throw new Error('bad token'); return { sub: t.split('-')[1] }; }, clerkClient: {} });
stub('../lib/supabase', { from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data: { id: 'u', active: true, role: 'OFFICER', company_id: 'c' } }) }; return q; } });
const { limits, PER_PERSON, NOT_SIGNED_IN, SAFETY_PER_PERSON } = require('../lib/limits');
const { authenticate } = require('../middleware/auth');

let server, base;
before(async () => {
  const app = express(); app.use(limits);
  app.get('/api/signed-in', authenticate, (req, res) => res.json({ id: req.auth.userId }));
  app.use((req, res) => res.json({ ok: true }));
  server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const status = async (path, token) => { const r = await fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); await r.text(); return r.status; };
const many = async (n, path, token) => { let last; for (let i = 0; i < n; i += 50) last = await Promise.all(Array.from({ length: Math.min(50, n - i) }, (_, k) => status(path, token && `${token}-${i + k}`))); return last; };

test('one person using up their allowance does not stop another, and a new token is still the same person', async () => {
  await many(PER_PERSON, '/api/logs', 'good-ann');
  assert.equal(await status('/api/logs', 'good-ann-new'), 429);
  assert.equal(await status('/api/logs', 'good-bob-1'), 200);
});
test('SOS, safety checks and Ask Control still work when the rest is used up', async () => {
  for (const p of ['/api/escalation/panic', '/api/escalation/check-call', '/api/control/ask', '/API/Escalation/panic']) assert.equal(await status(p, 'good-ann-1'), 200);
  await many(SAFETY_PER_PERSON, '/api/escalation/panic', 'good-cat'); assert.equal(await status('/api/escalation/panic', 'good-cat-x'), 429);
  assert.equal(await status('/api/escalation/panic', 'good-bob-1'), 200);
});
test('requests with no valid sign-in share one allowance and cannot use up anyone else\'s', async () => {
  await many(NOT_SIGNED_IN, '/api/logs', 'forged-bob');
  assert.equal(await status('/api/logs'), 429); assert.equal(await status('/api/logs', 'forged-other-1'), 429);
  assert.equal(await status('/api/logs', 'good-bob-1'), 200);
});
test('the health check, Twilio and the outside timer are never turned away', async () => {
  for (const p of ['/health', '/api/escalation/cron-check', '/api/visitors/expire', '/api/control/welfare-answer/x']) assert.ok((await many(NOT_SIGNED_IN + 20, p)).every(s => s === 200), p);
});
test('sign-in still works and the token is checked once', async () => {
  checks = 0; assert.equal(await status('/api/signed-in', 'good-dan-1'), 200); assert.equal(checks, 1);
  const realError = console.error; console.error = () => {};
  try { assert.equal(await status('/api/signed-in', 'forged-1'), 429); } finally { console.error = realError; }
});
