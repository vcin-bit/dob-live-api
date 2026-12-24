// Runs without a network or database: node --test tests/sam.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

function stub(path, exports) {
  const file = require.resolve(path);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
let db, user, broken, writes;
function from(table) {
  const tests = [];
  let single = false;
  const write = () => { writes++; return q; };
  const q = {
    select: () => q, order: () => q, limit: () => q,
    eq: (c, v) => { tests.push(r => r[c] === v); return q; },
    in: (c, v) => { tests.push(r => v.includes(r[c])); return q; },
    gte: (c, v) => { tests.push(r => r[c] >= v); return q; },
    lte: (c, v) => { tests.push(r => r[c] <= v); return q; },
    maybeSingle: () => { single = true; return q; },
    insert: write, update: write, delete: write, upsert: write,
    then: (ok, bad) => {
      if (broken === table) return Promise.resolve({ data: null, error: new Error('down') }).then(ok, bad);
      const rows = (db[table] || []).filter(r => tests.every(t => t(r)));
      return Promise.resolve({ data: single ? rows[0] || null : rows, error: null }).then(ok, bad);
    },
  };
  return q;
}
stub('../lib/supabase', { from });
stub('../middleware/auth', { authenticate: (req, res, next) => { req.user = user; next(); }, requireRole: () => (req, res, next) => next() });
stub('../services/notifications', { sendSms: async () => {}, sendEmail: async () => {} });

let server, base;
before(async () => {
  const app = express();
  app.use('/docs', require('../routes/controlled-documents'));
  app.use(require('../routes/control'));
  app.use((err, req, res, next) => res.status(500).json({ error: 'failed' }));
  server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const hour = h => new Date(Date.now() + h * 3600000).toISOString();
beforeEach(() => {
  broken = null; writes = 0;
  user = { id: 'o-1', company_id: 'co-1', role: 'OFFICER', first_name: 'Alex' };
  db = {
    officer_hr: [{ user_id: 'o-2', nok_name: 'OTHERPERSON', nok_phone: '1', address_line_1: 'x', postcode: 'x', ni_number: 'x', right_to_work_status: 'x' }],
    controlled_documents: ['d-1', 'd-2'].map(id => ({ id, title: `Title ${id}`, company_id: 'co-1', audience: 'Officer', status: 'Approved', is_current: true })),
    controlled_document_acknowledgements: [{ document_id: 'd-1', user_id: 'o-1' }, { document_id: 'd-2', user_id: 'o-2' }],
    shifts: [], site_assignment_instructions: [{ id: 'ai-1', site_id: 's-1', company_id: 'co-1', status: 'published', revision: 2 }], site_ai_declarations: [],
  };
});
const todo = async () => { const r = await fetch(`${base}/todo`); return { status: r.status, body: await r.json() }; };
const states = body => Object.fromEntries(body.data.map(i => [i.key, i.state]));

test('a new starter sees everything still to do, and nothing from another officer', async () => {
  const { body } = await todo(), s = states(body);
  for (const k of ['phone', 'address', 'next_of_kin', 'sia', 'right_to_work', 'pins', 'policies', 'pay']) assert.equal(s[k], 'todo', k);
  assert.match(body.data.find(i => i.key === 'policies').label, /One policy to read: Title d-2/);
  assert.equal(s.site_instructions, undefined);
  assert.equal(writes, 0);
});
test('the list says what is there, never what it is, and never that a check is passed', async () => {
  Object.assign(user, { phone: '07SECRET', safe_pin: '4321', duress_pin: '8765', sia_licence_number: 'LICSECRET', sia_expiry_date: '2030-01-01' });
  db.officer_hr.push({ user_id: 'o-1', nok_name: 'KINSECRET', nok_phone: '1', address_line_1: 'ADDRSECRET', postcode: 'x', ni_number: 'NISECRET', bank_account_holder: 'x', bank_account_number: 'BANKSECRET', sia_front_path: 'p', sia_back_path: 'p', right_to_work_doc_path: 'PATHSECRET', right_to_work_status: 'STATUSSECRET' });
  const { body } = await todo(), s = states(body);
  assert.equal(s.sia, 'received'); assert.equal(s.right_to_work, 'received'); assert.equal(s.pay, 'done'); assert.equal(s.pins, 'done');
  assert.doesNotMatch(JSON.stringify(body), /SECRET|4321|8765|cleared|passed|vetted/i);
});
test('only a new starter is told a person must check before the first shift', async () => {
  const noted = async () => (await todo()).body.data.filter(i => i.note).map(i => i.key);
  assert.deepEqual(await noted(), ['sia', 'right_to_work']);
  db.shifts.push({ id: 'x', officer_id: 'o-1', site_id: 's-1', status: 'COMPLETED', start_time: hour(-36), end_time: hour(-24) });
  assert.deepEqual(await noted(), []);
});
test('site instructions must be signed at the current revision', async () => {
  db.shifts.push({ officer_id: 'o-1', site_id: 's-1', status: 'SCHEDULED', start_time: hour(24), end_time: hour(36) });
  db.site_ai_declarations.push({ ai_id: 'ai-1', user_id: 'o-1', revision: 1 });
  assert.equal(states((await todo()).body).site_instructions, 'todo');
  db.site_ai_declarations.push({ ai_id: 'ai-1', user_id: 'o-1', revision: 2 });
  assert.equal(states((await todo()).body).site_instructions, 'done');
});
test('a failed look-up is an error, not a list of things not done', async () => {
  broken = 'officer_hr';
  assert.equal((await todo()).status, 500);
});
test('managers get no list', async () => {
  user.role = 'FD';
  assert.deepEqual((await todo()).body, { data: [] });
});

test('a licence past its end date goes back to to do', async () => {
  Object.assign(user, { sia_licence_number: 'x', sia_expiry_date: hour(-48).slice(0, 10) });
  db.officer_hr.push({ user_id: 'o-1', sia_front_path: 'p', sia_back_path: 'p' });
  assert.equal(states((await todo()).body).sia, 'todo');
  user.sia_expiry_date = hour(48).slice(0, 10);
  assert.equal(states((await todo()).body).sia, 'received');
});

test('the policies list remembers what this officer acknowledged, not what others did', async () => {
  const { data } = await (await fetch(`${base}/docs?audience=Officer&status=Approved`)).json();
  assert.deepEqual(data.map(d => [d.id, d.acknowledged_by_me]), [['d-1', true], ['d-2', false]]);
});
