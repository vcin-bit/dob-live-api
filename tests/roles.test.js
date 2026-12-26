// Runs without a network or database: node --test tests/roles.test.js
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
let me, target, saved, mails;
stub('../lib/supabase', { from: () => {
  let write; const q = { select: () => q, eq: () => q, insert: v => { write = v; return q; }, update: v => { write = v; return q; },
    maybeSingle: async () => ({ data: target, error: null }),
    single: async () => { if (!write) return { data: null, error: null }; saved.push(write); return { data: { id: 'x', ...write }, error: null }; } };
  return q; } });
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = { id: 'me', company_id: 'c', role: me }; next(); }, requireRole: (...r) => (req, res, next) => r.includes(req.user.role) ? next() : res.status(403).json({ error: 'no' }) });
stub('../services/notifications', { sendEmail: async m => { mails.push(m); return true; } });
const express = require('express'), app = express();
app.use(express.json()); app.use('/invite', require('../routes/invite')); app.use('/users', require('../routes/users'));
const server = app.listen(0); after(() => server.close());
const send = async (as, method, path, body) => {
  me = as; saved = []; mails = [];
  const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const person = { email: 'new@example.test', first_name: 'New', last_name: 'Example' };

test('an Ops Manager can invite an officer, and nobody higher', async () => {
  for (const role of ['OFFICER', undefined]) { assert.ok((await send('OPS_MANAGER', 'POST', '/invite', { ...person, role })).status < 300); assert.equal(saved[0].role, 'OFFICER'); }
  for (const role of ['OPS_MANAGER', 'FD', 'COMPANY', 'SUPER_ADMIN']) {
    const r = await send('OPS_MANAGER', 'POST', '/invite', { ...person, role });
    assert.equal(r.status, 403); assert.match(r.body.error, /only add officers/); assert.equal(saved.length + mails.length, 0);
  }
});
test('a director or admin can give a higher role, but not Super Admin', async () => {
  for (const as of ['FD', 'COMPANY']) for (const path of ['/invite', '/users']) {
    for (const role of ['OPS_MANAGER', 'FD', 'COMPANY']) { assert.ok((await send(as, 'POST', path, { ...person, role })).status < 300); assert.equal(saved[0].role, role); }
    assert.equal((await send(as, 'POST', path, { ...person, role: 'SUPER_ADMIN' })).status, 403); assert.equal(saved.length, 0);
  }
  assert.ok((await send('SUPER_ADMIN', 'POST', '/invite', { ...person, role: 'SUPER_ADMIN' })).status < 300);
});
test('a role that is not on the list is refused everywhere', async () => {
  target = { role: 'OFFICER' };
  for (const role of ['fd', 'OWNER', 'constructor', ['FD'], { a: 1 }]) {
    for (const [m, p] of [['POST', '/invite'], ['POST', '/users'], ['PATCH', '/users/x']]) { assert.equal((await send('SUPER_ADMIN', m, p, { ...person, role })).status, 403, `${p} ${role}`); assert.equal(saved.length, 0); }
  }
});
test('editing someone still works, and only a real role change is checked', async () => {
  target = { role: 'SUPER_ADMIN' };
  assert.equal((await send('FD', 'PATCH', '/users/x', { phone: '1', role: 'SUPER_ADMIN' })).status, 200);
  assert.equal((await send('FD', 'PATCH', '/users/x', { role: 'OFFICER' })).status, 403);
  target = { role: 'OFFICER' };
  assert.equal((await send('FD', 'PATCH', '/users/x', { role: 'FD' })).status, 200);
  assert.equal((await send('OPS_MANAGER', 'PATCH', '/users/x', { phone: '1', role: 'FD' })).status, 200);
  assert.deepEqual(saved, [{ phone: '1' }]);
});
