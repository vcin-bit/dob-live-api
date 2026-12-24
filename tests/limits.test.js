// Runs without a network or database: node --test tests/limits.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
let checks = 0, asked = 0, keys = [];
// A made-up token: its first part names the key, as a real one does
const jwt = (name, kid = 'k1') => `${Buffer.from(JSON.stringify({ kid })).toString('base64url')}.${name}`;
stub('@clerk/express', { verifyToken: async t => { checks++; const name = t.split('.')[1]; if (!name.startsWith('good-')) throw new Error('bad token'); return { sub: name.split('-')[1] }; }, clerkClient: { jwks: { getJwks: async () => { asked++; return { keys }; } } } });
stub('../lib/supabase', { from: () => { const q = { select: () => q, eq: () => q, single: async () => ({ data: { id: 'u', active: true, role: 'OFFICER', company_id: 'c' } }) }; return q; } });
const { limits, PER_PERSON, NOT_SIGNED_IN, SAFETY_PER_PERSON, OUTSIDE } = require('../lib/limits');
const { authenticate } = require('../middleware/auth');

let server, base;
before(async () => {
  const app = express(); app.use(limits);
  app.get('/api/signed-in', authenticate, (req, res) => res.json({ id: req.auth.userId }));
  app.use((req, res) => res.json({ ok: true }));
  server = app.listen(0); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const status = async (path, token) => { const r = await fetch(base + path, { headers: token ? { Authorization: `Bearer ${token.includes('.') ? token : jwt(token)}` } : {} }); await r.text(); return r.status; };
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
test('the health check is never turned away, and each outside caller has its own allowance', async () => {
  assert.ok(await many(NOT_SIGNED_IN + 20, '/health').then(all => all.every(s => s === 200)));
  for (const [path, max] of Object.entries(OUTSIDE)) {
    const p = path.endsWith('/') ? path + 'x' : path; // refused only once its own allowance is gone
    assert.ok((await many(max, p)).every(s => s === 200), p); assert.equal(await status(p), 429, p);
  }
});
test('sign-in still works and the token is checked once', async () => {
  checks = 0; assert.equal(await status('/api/signed-in', 'good-dan-1'), 200); assert.equal(checks, 1);
  const realError = console.error; console.error = () => {};
  try { assert.equal(await status('/api/signed-in', 'forged-1'), 429); } finally { console.error = realError; }
});
test('made-up keys never reach Clerk, a new real key is picked up, and Clerk is asked at most once a minute', async () => {
  const realNow = Date.now; let now = realNow(); Date.now = () => now; const realError = console.error; console.error = () => {};
  try {
    now += 61000; keys = [{ kid: 'k1' }]; checks = asked = 0;
    await Promise.all(Array.from({ length: 50 }, (_, i) => status('/api/signed-in', jwt('forged-x', `made-up-${i}`))));
    assert.equal(asked, 1); assert.equal(checks, 0);
    assert.equal(await status('/api/signed-in', jwt('good-eve-1')), 200);
    keys = [{ kid: 'k1' }, { kid: 'k2' }]; now += 61000;
    assert.equal(await status('/api/signed-in', jwt('good-eve-1', 'k2')), 200); assert.equal(asked, 2);
  } finally { Date.now = realNow; console.error = realError; }
});
