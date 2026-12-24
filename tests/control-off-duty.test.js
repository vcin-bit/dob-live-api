// Runs without a network or database: node --test tests/control-off-duty.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

function stub(path, exports) {
  const file = require.resolve(path);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}

let db, user, sms, emails, prompts, reply, sendOk;
function from(table) {
  const tests = [];
  let inserted = null, change = null, head = false, single = false, limit = Infinity;
  const q = {
    select: (_, o) => { head = !!o?.head; return q; },
    eq: (c, v) => { tests.push(r => r[c] === v); return q; },
    neq: (c, v) => { tests.push(r => JSON.stringify(r[c] ?? []) !== (v === '{}' ? '[]' : v)); return q; },
    update: v => { change = v; return q; },
    upsert: row => q.insert(row),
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
      if (change) rows.forEach(r => Object.assign(r, change));
      return Promise.resolve({ data: head ? null : single ? rows[0] || null : rows, count: rows.length, error: null }).then(ok, bad);
    },
  };
  return q;
}
const rpcs = [];
stub('../lib/supabase', { from, rpc: async n => { rpcs.push(n); return { error: null }; } });
stub('../middleware/auth', {
  authenticate: (req, res, next) => { req.user = user; next(); },
  requireRole: () => (req, res, next) => next(),
});
stub('../services/notifications', { sendSms: async m => { sms.push(m); return sendOk; }, sendEmail: async m => { emails.push(m); return sendOk; } });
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
  sms = []; emails = []; prompts = []; sendOk = true;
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

// ── Wellbeing. PRIVATEWORDS stands for what the officer wrote ────────────────
let logs;
const realError = console.error;
beforeEach(() => { logs = []; console.error = (...a) => logs.push(a.join(' ')); });
after(() => { console.error = realError; });
const kept = () => JSON.stringify([db.control_messages, db.welfare_alerts || [], sms, emails, logs]);

const RISKY = ['I want to die', 'I don’t want to live any more', 'thinking of killing myself', 'feeling sucidal', 'might top myself', "everyone's better off without me", 'my mate says he is suicidal',
  'I want to kill myself with a knife', "I've taken an overdose", "life isn't worth living", "I'm going to jump", 'someone is threatening to jump', 'he said he will kill himself', 'gonna jump in front of a train'];
for (const [i, words] of RISKY.entries()) {
  test(`risk to life, off duty: "${words}" texts David, keeps no words and is not sent to the AI`, async () => {
    user.id = `o-risk-${i}`;
    const r = await ask({ question: `${words} PRIVATEWORDS` });
    assert.equal(r.status, 200); assert.equal(sms.length, 1); assert.equal(prompts.length, 0);
    assert.match(sms[0].body, /WELFARE.*Sam Example/);
    assert.match(r.body.data.answer, /999.*116 123.*texted David.*can't tell if it has been seen/);
    assert.deepEqual([db.control_messages.length, db.welfare_alerts.length, db.welfare_alerts[0].texted, db.welfare_alerts[0].called], [0, 1, true, false]);
    assert.doesNotMatch(kept(), /PRIVATEWORDS/);
  });
}
test('risk to life: over the limit, or spotted only by the AI, still texts David', async () => {
  for (let i = 0; i < 30; i++) db.control_messages.push({ officer_id: 'o-1', outcome: 'answered', created_at: new Date().toISOString() });
  assert.equal((await ask({ question: 'I want to end my life' })).status, 200); assert.equal(sms.length, 1);
  user.id = 'o-ai'; reply = { outcome: 'risk', answer: 'AIWORDS' };
  const r = await ask({ question: 'I have written my goodbyes PRIVATEWORDS' });
  assert.equal(sms.length, 2); assert.match(r.body.data.answer, /116 123/);
  assert.doesNotMatch(JSON.stringify(r.body) + kept(), /AIWORDS/); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
});
test('risk to life on duty, or with the AI down: same welfare route, words go nowhere', async () => {
  onDuty();
  for (const [i, words] of RISKY.entries()) {
    db.shifts[0].officer_id = user.id = `o-duty-${i}`; sms = []; db.welfare_alerts = [];
    reply = i % 2 ? new Error('down') : { outcome: 'office', answer: 'x' };
    const r = await ask({ site_id: 's-1', question: `${words} PRIVATEWORDS` });
    assert.equal(r.body.data.outcome, 'wellbeing', words); assert.match(sms[0].body, /WELFARE/); assert.equal(sms.length, 1);
    assert.equal(db.welfare_alerts.length, 1); assert.equal(prompts.length, 0); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
  }
});
const UNCLEAR = ["I can't go on", 'i dont wanna be here anymore', 'the van has done 40 kms', "I've cut myself on broken glass", 'I hurt myself lifting the barrier', 'taken loads of pills', "I don't want to live in Dudley", "I don't want to be here"];
test('unclear words: the AI judges them, and with the AI down David gets a welfare text without the words', async () => {
  for (const [i, words] of UNCLEAR.entries()) {
    const question = `${words} PRIVATEWORDS`;
    user.id = `o-un-${i}`; sms = []; db.control_messages = []; db.welfare_alerts = [];
    reply = { outcome: 'answered', answer: 'ok' };
    assert.equal((await ask({ question })).body.data.outcome, 'answered', words); assert.equal(sms.length, 0, words);
    assert.match(prompts.at(-1).system, /Judge which it is/);
    db.control_messages = []; reply = { outcome: 'risk', answer: 'ok' };
    await ask({ question }); assert.match(sms[0].body, /WELFARE/); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
    reply = new Error('down');
    assert.match((await ask({ question })).body.data.answer, /116 123/); assert.equal(sms.length, 2); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
  }
});
test('unclear words with danger, on duty: David is alerted at once without the words, and gets them only if it is an emergency', async () => {
  onDuty();
  reply = { get outcome() { assert.equal(sms.length, 1); return 'risk'; }, answer: 'ok' };
  await ask({ site_id: 's-1', question: "I can't go on, I have a knife PRIVATEWORDS" });
  assert.equal(sms.length, 1); assert.match(sms[0].body, /WELFARE/); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
  reply = { outcome: 'answered', answer: 'The first aid box is in the hut.', source: 'x' }; sms = [];
  const plainAnswer = await ask({ site_id: 's-1', question: "I've cut myself and it is bleeding" });
  assert.match(sms[0].body, /WELFARE/); assert.match(plainAnswer.body.data.answer, /first aid box.*texted David/);
  sms = []; reply = { outcome: 'wellbeing', answer: 'ok' };
  const feelings = (await ask({ site_id: 's-1', question: "I've cut myself and it is bleeding" })).body.data.answer;
  assert.equal(sms.length, 1); assert.match(feelings, /Thank you for telling me.*texted David/); assert.doesNotMatch(feelings, /I can also ask David|up to you/);
  sms = [{}]; reply = { outcome: 'urgent', answer: 'ok' };
  const r = await ask({ site_id: 's-1', question: 'I cut myself fighting an intruder' });
  assert.equal(r.body.data.outcome, 'urgent'); assert.match(sms[2].body, /URGENT.*intruder/);
});
test('ordinary messages are not treated as a risk, even with the AI down', async () => {
  for (const question of ["I can't go on duty, the button is grey", 'cant go on the app', "I can't go on shift tomorrow", "can't go on patrol, the gate is locked", 'Van breakdown on site', 'depress the button', 'struggling with the gate']) {
    reply = { outcome: 'answered', answer: 'ok' }; assert.equal((await ask({ question })).body.data.outcome, 'answered', question);
    reply = new Error('down'); assert.equal((await ask({ question })).body.data.outcome, 'failed', question);
  }
  assert.equal(sms.length, 0);
});
test('the Urgent button sends the words to David, but a risk to life is still kept out of the record', async () => {
  user.id = 'o-both';
  const r = await ask({ question: 'he has a knife and says he will kill himself', urgent: true });
  assert.match(sms[0].body, /URGENT.*knife/); assert.equal(r.body.data.outcome, 'urgent'); assert.match(r.body.data.answer, /999.*116 123/);
  assert.equal(db.control_messages.length, 0); assert.equal(db.welfare_alerts.length, 1);
  await ask({ question: 'there is a fire', urgent: true }); assert.equal(db.control_messages.length, 1);
});
test('notice: wording and version, remembered once read', async () => {
  const get = async () => (await fetch(`${base}/notice`)).json();
  const n = await get(); assert.equal(n.seen, false); assert.match(n.lines.join(' '), /Anthropic.*6 months/);
  const post = version => fetch(`${base}/notice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }) });
  assert.equal((await post('old')).status, 409); assert.equal((await post(n.version)).status, 200); assert.equal((await get()).seen, true);
});
test('clean-up: texts are wiped at Twilio after a day, a failure is tried again, and old records are deleted by the database', async () => {
  const { wipeTexts, deleteOld } = require('../services/welfareCleanup');
  const old = new Date(Date.now() - 25 * 3600e3).toISOString(), wiped = [];
  db.welfare_alerts = [{ id: 1, text_ids: ['a', 'bad'], created_at: old }, { id: 2, text_ids: ['new'], created_at: new Date().toISOString() }, { id: 3, text_ids: [], created_at: old }, { id: 4, text_ids: ['gone'], created_at: old }];
  stub('twilio', () => ({ messages: id => ({ update: async b => { if (id !== 'a') throw Object.assign(new Error('x'), { status: id === 'gone' ? 404 : 500 }); wiped.push([id, b]); } }) }));
  process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
  try { await wipeTexts(); } finally { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; }
  assert.deepEqual(wiped, [['a', { body: '' }]]); assert.deepEqual(db.welfare_alerts.map(r => r.text_ids), [['bad'], ['new'], [], []]);
  await deleteOld(); assert.deepEqual(rpcs, ['clear_old_welfare_alerts']);
});
test('welfare call: rings even straight after an urgent call, gives no name, and a failed call or text is not hidden', async () => {
  user.id = 'o-welfare';
  const calls = []; let refuse = false;
  stub('twilio', () => ({ calls: { create: async c => { if (refuse) throw new Error('refused'); calls.push(c.twiml); } } }));
  process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
  try {
    await ask({ question: 'help', urgent: true });
    let r = await ask({ question: 'I want to die PRIVATEWORDS' });
    assert.equal(calls.length, 2); assert.doesNotMatch(calls[1], /Example|PRIVATEWORDS/);
    assert.match(r.body.data.answer, /texted David and I'm ringing/);
    user.id = 'o-welfare-2'; refuse = true;
    r = await ask({ question: 'I want to die' });
    assert.match(r.body.data.answer, /I've texted David\./); assert.doesNotMatch(r.body.data.answer, /ringing his/);
    user.id = 'o-welfare-3'; sendOk = false;
    r = await ask({ question: 'I want to die' });
    assert.match(r.body.data.answer, /999.*116 123.*did not go through.*0121/);
    assert.deepEqual(db.welfare_alerts.map(a => [a.texted, a.called]), [[true, true], [true, false], [false, false]]);
  } finally { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; }
});
test('how someone feels: fixed reply, nothing kept, and the AI listens out for the next half hour', async () => {
  user.id = 'o-low';
  let r = await ask({ question: 'I am stressed and not coping PRIVATEWORDS' });
  assert.equal(r.body.data.outcome, 'wellbeing'); assert.equal(r.body.data.support, true); assert.equal(prompts.length, 0);
  assert.equal(kept(), '[[],[],[],[],[]]');
  reply = { outcome: 'wellbeing', answer: 'AIWORDS' };
  r = await ask({ question: 'it is all too much PRIVATEWORDS' });
  assert.match(prompts[0].system, /finding things hard/); assert.doesNotMatch(JSON.stringify(r.body), /AIWORDS/);
  assert.equal(kept(), '[[],[],[],[],[]]');
  user.id = 'o-fine'; reply = { outcome: 'answered', answer: 'x' };
  await ask({ question: 'How do I see my rota?' }); assert.doesNotMatch(prompts.at(-1).system, /half hour this officer/);
});
test('AI down: nothing the officer wrote is saved, emailed or logged, and support is shown', async () => {
  reply = Object.assign(new Error('bad reply PRIVATEWORDS'), { status: 500 });
  const r = await ask({ question: 'things are bad at home PRIVATEWORDS' });
  assert.equal(r.body.data.support, true); assert.match(r.body.data.answer, /not sent it to anyone.*0121/);
  assert.equal(emails.length, 0); assert.equal(db.control_messages.length, 0); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
});
test('Sam only says David was told when the message was accepted', async () => {
  reply = { outcome: 'office', answer: 'I am emailing David.' };
  assert.equal((await ask({ question: 'swap my shift' })).body.data.told, true);
  sendOk = false;
  let r = (await ask({ question: 'swap my shift' })).body.data;
  assert.equal(r.told, false); assert.match(r.answer, /did not go through.*0121/);
  r = (await ask({ question: 'help', urgent: true })).body.data;
  assert.equal(r.told, false); assert.match(r.answer, /999.*did not go through.*0121/);
});
test('asking David to get in touch says who, not why, once in ten minutes, and is honest if it fails', async () => {
  const contact = async () => (await fetch(`${base}/contact-me`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by: 'call', reason: 'PRIVATEWORDS' }) })).json();
  sendOk = false; assert.deepEqual(await contact(), { told: false });
  sendOk = true; assert.deepEqual(await contact(), { told: true }); assert.deepEqual(await contact(), { told: true });
  assert.equal(sms.length, 2); assert.match(sms[1].body, /Sam Example would like a call/);
  assert.equal(db.control_messages.length, 0); assert.doesNotMatch(kept(), /PRIVATEWORDS/);
  user.role = 'FD'; assert.equal((await fetch(`${base}/contact-me`, { method: 'POST' })).status, 403);
});
test('everyday words do not set anything off', async () => {
  for (const question of ['I cut my hair, is that ok with uniform', 'this gate is killing me', 'can I end my shift early', 'the lift had a breakdown of the door', 'struggling to open the gate']) await ask({ question });
  assert.equal(sms.length, 0);
});
test('one small reminder at a time', async () => {
  user.phone = null;
  assert.equal((await ask({ question: 'How do I see my rota?' })).body.data.reminders.length, 1);
});
