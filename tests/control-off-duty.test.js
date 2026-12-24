// Runs without a network or database: node --test tests/control-off-duty.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

function stub(path, exports) {
  const file = require.resolve(path);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

let db, user, sms, emails, prompts, reply;
function from(table) {
  const tests = [];
  let inserted = null, head = false, single = false, limit = Infinity;
  const q = {
    select: (_, o) => { head = !!o?.head; return q; },
    eq: (c, v) => { tests.push(r => r[c] === v); return q; },
    is: (c, v) => { tests.push(r => (r[c] ?? null) === v); return q; },
    in: (c, v) => { tests.push(r => v.includes(r[c])); return q; },
    gte: (c, v) => { tests.push(r => r[c] >= v); return q; },
    lte: (c, v) => { tests.push(r => r[c] <= v); return q; },
    order: () => q,
    limit: n => { limit = n; return q; },
    insert: row => { inserted = { id: 'm-new', created_at: new Date().toISOString(), ...row }; (db[table] ||= []).push(inserted); return q; },
    maybeSingle: () => { single = true; return q; },
    single: () => { single = true; return q; },
    then: (ok, bad) => {
      const rows = inserted ? [inserted] : (db[table] || []).filter(r => tests.every(t => t(r))).slice(0, limit);
      return Promise.resolve({ data: head ? null : single ? rows[0] || null : rows, count: rows.length, error: null }).then(ok, bad);
    },
  };
  return q;
}
stub('../lib/supabase', { from });
stub('../middleware/auth', {
  authenticate: (req, res, next) => { req.user = user; next(); },
  requireRole: () => (req, res, next) => next(),
});
stub('../services/notifications', { sendSms: async m => { sms.push(m); }, sendEmail: async m => { emails.push(m); } });
stub('@anthropic-ai/sdk', class {
  messages = { create: async args => { prompts.push(args); if (reply instanceof Error) throw reply; return { content: [{ text: JSON.stringify(reply) }] }; } };
});
process.env.ANTHROPIC_API_KEY = 'made-up';
delete process.env.TWILIO_ACCOUNT_SID;

let server, base;
before(async () => {
  const app = express();
  app.use(express.json(), require('../routes/control'));
  server = http.createServer(app);
  await new Promise(r => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  sms = []; emails = []; prompts = [];
  reply = { outcome: 'answered', answer: 'Open the My Roster tab.', source: 'Q&A' };
  user = { id: 'o-1', company_id: 'co-1', role: 'OFFICER', first_name: 'Sam', last_name: 'Example', phone: '1', email: 'sam@example.test' };
  db = {
    sites: [{ id: 's-1', company_id: 'co-1', name: 'Example Park', ask_control_enabled: true, contact_name: 'SITECONTACT', contact_phone: '555' }],
    site_assignment_instructions: [{ id: 'ai-1', site_id: 's-1', company_id: 'co-1', status: 'published', revision: 1, sections: [{ title: 'Keys', content: 'SITESECRET' }] }],
    control_qa: [
      { company_id: 'co-1', active: true, site_id: null, question: 'Rota?', answer: 'GENERALANSWER' },
      { company_id: 'co-1', active: true, site_id: 's-1', question: 'Gate?', answer: 'SITEONLYANSWER' },
    ],
    shifts: [], control_messages: [],
  };
});
const ask = async body => {
  const r = await fetch(`${base}/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const onDuty = () => db.shifts.push({ id: 'sh-1', officer_id: 'o-1', site_id: 's-1', status: 'ACTIVE', start_time: '2026-01-01', site: { name: 'Example Park' } });

test('off duty: answered from the general Q&A, with nothing about any site', async () => {
  db.control_messages.push({ officer_id: 'o-1', company_id: 'co-1', site_id: 's-1', question: 'q', answer: 'OLDSITEANSWER', outcome: 'answered', created_at: new Date().toISOString() });
  const r = await ask({ question: 'How do I see my rota?' });
  assert.equal(r.status, 200);
  const sent = JSON.stringify(prompts[0]);
  assert.match(sent, /OFF DUTY/); assert.match(sent, /GENERALANSWER/);
  assert.doesNotMatch(sent, /SITESECRET|SITECONTACT|SITEONLYANSWER|OLDSITEANSWER/);
  assert.equal(db.control_messages.at(-1).site_id, null);
});
test('off duty: naming a site does not get its instructions', async () => {
  assert.equal((await ask({ site_id: 's-1', question: 'Where are the keys?' })).status, 403);
  assert.equal(prompts.length, 0);
});
test('on duty: the site instructions are still used', async () => {
  onDuty();
  assert.equal((await ask({ site_id: 's-1', question: 'Where are the keys?' })).status, 200);
  assert.match(prompts[0].system, /SITESECRET/); assert.match(prompts[0].system, /SITECONTACT/);
});
test('off duty: a danger word alone does not ring, and points to 999 and Urgent', async () => {
  const r = await ask({ question: 'I heard about the break-in last week' });
  assert.equal(sms.length, 0); assert.match(r.body.data.answer, /999.*Urgent/);
});
test('off duty: the Urgent button, the AI judging danger, and a danger word with no AI all ring', async () => {
  await ask({ question: 'please ring me', urgent: true }); assert.equal(sms.length, 1);
  assert.match(sms[0].body, /\(off duty\)/);
  reply = { outcome: 'urgent', answer: 'Call 999.' };
  await ask({ question: 'someone is hurting me' }); assert.equal(sms.length, 2);
  reply = new Error('down');
  await ask({ question: 'there is an intruder' }); assert.equal(sms.length, 3);
});
test('on duty: a danger word still rings', async () => {
  onDuty(); await ask({ site_id: 's-1', question: 'intruder on site' }); assert.equal(sms.length, 1);
});
test('off duty: the office email says off duty', async () => {
  reply = { outcome: 'office', answer: 'Emailed.' };
  await ask({ question: 'swap my shift' });
  assert.match(emails[0].subject, /Sam Example \(off duty\)/);
});
test('switched off everywhere: closed off duty too', async () => {
  db.sites[0].ask_control_enabled = false;
  assert.equal((await ask({ question: 'hello' })).status, 403);
  assert.deepEqual(await (await fetch(`${base}/status`)).json(), { enabled: false });
});
test('off duty history leaves out what was asked at a site', async () => {
  const now = new Date().toISOString();
  db.control_messages.push({ id: 'a', officer_id: 'o-1', company_id: 'co-1', site_id: 's-1', created_at: now }, { id: 'b', officer_id: 'o-1', company_id: 'co-1', site_id: null, created_at: now });
  const r = await (await fetch(`${base}/history`)).json();
  assert.deepEqual(r.data.map(m => m.id), ['b']);
});
test('shift closed while the app still shows it: urgent rings, names the site, gives no site details', async () => {
  const r = await ask({ site_id: 's-1', question: 'help, he has a knife', urgent: true });
  assert.equal(r.status, 200); assert.equal(r.body.data.outcome, 'urgent');
  assert.match(sms[0].body, /says they are at Example Park/);
  assert.doesNotMatch(JSON.stringify(prompts), /SITESECRET|SITECONTACT|SITEONLYANSWER/);
  await ask({ site_id: 's-1', question: 'there is an intruder' }); assert.equal(sms.length, 2);
});
test('urgent naming a site of another company still rings, without its name', async () => {
  db.sites.push({ id: 's-2', company_id: 'co-2', name: 'OTHERCOMPANY', ask_control_enabled: true });
  assert.equal((await ask({ site_id: 's-2', question: 'help', urgent: true })).status, 200);
  assert.equal(sms.length, 1); assert.doesNotMatch(sms[0].body, /OTHERCOMPANY/);
});
test('the hourly limit stops ordinary questions but never an urgent one', async () => {
  onDuty();
  for (let i = 0; i < 30; i++) db.control_messages.push({ officer_id: 'o-1', outcome: 'answered', created_at: new Date().toISOString() });
  assert.equal((await ask({ site_id: 's-1', question: 'Where are the keys?' })).status, 429);
  assert.equal((await ask({ site_id: 's-1', question: 'please ring me', urgent: true })).status, 200);
  assert.equal((await ask({ site_id: 's-1', question: 'intruder on site' })).status, 200);
  assert.equal(sms.length, 2); assert.equal(prompts.length, 0);
});
test('urgent: every message is texted, with one phone call per officer in five minutes', async () => {
  user.id = 'o-gap';
  const calls = [];
  stub('twilio', () => ({ calls: { create: async c => { calls.push(c); } } }));
  process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
  try {
    await ask({ question: 'help', urgent: true });
    const second = await ask({ question: 'help again', urgent: true });
    assert.equal(sms.length, 2); assert.equal(calls.length, 1);
    assert.match(second.body.data.answer, /999.*by text/);
    const now = Date.now; Date.now = () => now() + 6 * 60 * 1000;
    try { await ask({ question: 'help', urgent: true }); } finally { Date.now = now; }
    assert.equal(calls.length, 2);
  } finally { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; }
});
test('urgent: a call that fails is tried again on the next press, and the officer is not told it went through', async () => {
  user.id = 'o-retry';
  let tries = 0;
  stub('twilio', () => ({ calls: { create: async () => { tries++; if (tries === 1) throw new Error('refused'); } } }));
  process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
  try {
    await ask({ question: 'help', urgent: true });
    const second = await ask({ question: 'help again', urgent: true });
    assert.equal(tries, 2); assert.doesNotMatch(second.body.data.answer, /few minutes ago/);
  } finally { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; }
});
test('the Urgent button rings before the AI is asked', async () => {
  let textsWhenAsked = null;
  reply = { get outcome() { textsWhenAsked = sms.length; return 'answered'; }, answer: 'ok' };
  await ask({ question: 'help', urgent: true });
  assert.equal(textsWhenAsked, 1); assert.equal(sms.length, 1);
});
