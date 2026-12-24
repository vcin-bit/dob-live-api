// Runs without a network or database: node --test tests/compliance.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

function stub(path, exports) {
  const file = require.resolve(path);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
let db, user;
function from(table) {
  const tests = [];
  let single = false, written = null;
  const rows = () => written || (db[table] || []).filter(r => tests.every(t => t(r)));
  const q = {
    select: () => q, order: () => q,
    eq: (c, v) => { if (!c.includes('.')) tests.push(r => r[c] === v); return q; },
    single: () => { single = true; return q; }, maybeSingle: () => { single = true; return q; },
    insert: row => { (db[table] ||= []).push(row); written = [row]; return q; },
    upsert: row => {
      db[table] = db[table].filter(r => !(r.company_id === row.company_id && r.indicator_id === row.indicator_id)).concat(row);
      written = [row];
      return q;
    },
    then: (ok, bad) => Promise.resolve({ data: single ? rows()[0] || null : rows(), error: null }).then(ok, bad),
  };
  return q;
}
stub('../lib/supabase', { from });
stub('../middleware/auth', {
  authenticate: (req, res, next) => { req.user = user; next(); },
  requireRole: (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'no' }),
});

let server, base;
before(async () => {
  const app = express();
  app.use(express.json(), require('../routes/compliance'));
  server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  user = { id: 'm-1', company_id: 'co-1', role: 'FD' };
  db = {
    acs_criteria: [{ id: 1, criterion_number: 1, criterion_name: 'Strategy' }, { id: 6, criterion_number: 6, criterion_name: 'People' }],
    acs_indicators: [{ id: 1, criterion_id: 1, indicator_code: '1.1.1' }, { id: 2, criterion_id: 1, indicator_code: '1.1.2' }, { id: 48, criterion_id: 6, indicator_code: '6.1.1' }],
    company_acs_assessment: [], acs_audit_log: [],
  };
});
const overall = async () => (await (await fetch(`${base}/dashboard`)).json()).dashboard.overall;
const put = (id, body) => fetch(`${base}/indicators/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const proof = { met: true, proof_note: 'Signed plan', proof_link: 'https://www.dropbox.com/scl/plan.pdf' };

test('an old automatic mark with no proof does not count', async () => {
  db.company_acs_assessment = [{ company_id: 'co-1', indicator_id: 1, your_level: 2, compliance_status: 'completed', evidence_files: null }];
  assert.deepEqual(await overall(), { met: 0, total: 3, percentage: 0 });
});

test('a point with checked proof counts, for that company only, and the change is kept', async () => {
  assert.equal((await put(1, proof)).status, 200);
  assert.deepEqual(await overall(), { met: 1, total: 3, percentage: 33 });
  assert.equal(db.acs_audit_log.length, 1);
  assert.equal(db.acs_audit_log[0].user_id, 'm-1');
  user = { ...user, company_id: 'co-2' };
  assert.equal((await overall()).met, 0);
});

test('a point cannot be met without a note and a link', async () => {
  for (const bad of [{ met: true }, { ...proof, proof_note: ' ' }, { ...proof, proof_link: '' }]) assert.equal((await put(1, bad)).status, 400);
  assert.equal(db.company_acs_assessment.length, 0);
});

test('only a Dropbox or DOB Live link is accepted', async () => {
  for (const link of ['javascript:alert(1)', 'http://www.dropbox.com/x', 'https://dropbox.com.example.org/x', 'https://notdropbox.com/x', 'x']) {
    assert.equal((await put(1, { ...proof, proof_link: link })).status, 400, link);
  }
  assert.equal((await put(1, { ...proof, proof_link: 'https://app.doblive.co.uk/document-control' })).status, 200);
});

test('a point can be set back to not met', async () => {
  await put(1, proof);
  await put(1, { ...proof, met: false });
  assert.equal((await overall()).met, 0);
  assert.equal(db.acs_audit_log[1].old_values.compliance_status, 'completed');
});

test('officers cannot see or change the points, and nothing scores them automatically', async () => {
  assert.equal((await fetch(`${base}/auto-collect`, { method: 'POST' })).status, 404);
  user = { ...user, role: 'OFFICER' };
  assert.equal((await fetch(`${base}/dashboard`)).status, 403);
  assert.equal((await put(1, proof)).status, 403);
  assert.equal((await put(999, proof)).status, 403);
});
