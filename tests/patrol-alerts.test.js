// Runs without a network or database: node --test tests/patrol-alerts.test.js
process.env.TWILIO_ACCOUNT_SID = 'made-up'; process.env.TWILIO_AUTH_TOKEN = 'made-up';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const stub = (path, exports) => { const file = require.resolve(path); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };

let db, texts, textsDown, failTable;
stub('../lib/supabase', { from: table => {
  let row = null, del = false; const wants = [];
  const q = {
    insert: r => { row = r; return q; }, delete: () => { del = true; return q; },
    eq: (c, v) => { wants.push(r => r[c] === v); return q; },
    then: (ok, bad) => Promise.resolve().then(() => {
      if (failTable === table) return { data: null, error: { message: 'database is down' } };
      const all = db[table];
      if (row) {
        if (all.some(r => r.site_id === row.site_id && r.officer_id === row.officer_id && r.due_at === row.due_at)) return { data: null, error: { code: '23505', message: 'duplicate' } };
        const saved = { id: `a${all.length + 1}${Math.random()}`, ...row }; all.push(saved); return { data: [saved], error: null };
      }
      const hit = all.filter(r => wants.every(w => w(r)));
      if (del) { db[table] = all.filter(r => !hit.includes(r)); return { error: null }; }
      return { data: hit, error: null };
    }).then(ok, bad),
  };
  for (const f of ['select', 'in', 'gte', 'order', 'limit']) q[f] = () => q;
  return q;
} });
stub('twilio', () => ({ messages: { create: async m => { if (textsDown) throw new Error('down'); texts.push(m); } } }));
const { runPatrolAlerts, patrolStatus } = require('../services/patrolAlerts');

const T0 = +new Date('2026-12-25T07:00:00Z');
const at = mins => new Date(T0 + mins * 60000);
const iso = mins => at(mins).toISOString();
const patrol = (from, to, status = 'completed') => db.patrol_sessions.push({ site_id: 's', company_id: 'c', status, started_at: iso(from), ended_at: to == null ? null : iso(to) });
beforeEach(() => {
  texts = []; textsDown = false; failTable = null;
  const shift = (id, phone) => ({ id: `sh-${id}`, site_id: 's', company_id: 'c', status: 'ACTIVE', start_time: iso(0), checked_in_at: iso(0), officer: { id, first_name: id, phone } });
  db = {
    site_playbooks: [{ site_id: 's', company_id: 'c', patrol_frequency_hours: '1.5', patrol_min_minutes: 15, patrol_short_ignored: true, patrol_alerts_enabled: true, site: { name: 'Example Park' } }],
    shifts: [shift('Ann', '07000000001'), shift('Bob', '07000000002')], patrol_sessions: [], patrol_alerts: [], occurrence_logs: [],
  };
});

test('everyone on duty is texted once, 90 minutes after the last patrol ended', async () => {
  patrol(10, 30);
  await runPatrolAlerts(at(119)); assert.equal(texts.length, 0);
  await runPatrolAlerts(at(120)); assert.deepEqual(texts.map(t => t.to), ['+447000000001', '+447000000002']);
  assert.match(texts[0].body, /Hi Ann, a patrol is due now at Example Park\. It must last at least 15 minutes/);
  await runPatrolAlerts(at(125)); await runPatrolAlerts(at(205)); assert.equal(texts.length, 2);
  await runPatrolAlerts(at(210)); assert.equal(texts.length, 4); // still nothing done, a full gap later
});

test('a patrol by either officer resets it for both', async () => {
  patrol(10, 30); patrol(100, 118);
  await runPatrolAlerts(at(207)); assert.equal(texts.length, 0);
  await runPatrolAlerts(at(208)); assert.equal(texts.length, 2);
});

test('a patrol under 15 minutes does not count, and the text says so', async () => {
  patrol(10, 30); patrol(90, 98);
  await runPatrolAlerts(at(120)); assert.equal(texts.length, 2);
  assert.match(texts[0].body, /The last one was under 15 minutes, so it doesn't count/);
  assert.ok(texts[0].body.length <= 160);
});

test('no text while a patrol is under way, unless it was left running', async () => {
  patrol(10, 30); patrol(115, null, 'active');
  await runPatrolAlerts(at(125)); assert.equal(texts.length, 0);
  await runPatrolAlerts(at(176)); assert.equal(texts.length, 2);
});

test('officers just on duty get 30 minutes, and the first patrol of an unpatrolled site is due after a full gap', () => {
  const onDuty = db.shifts, p = { onDuty, gapMins: 90, minMins: 15 };
  assert.equal(patrolStatus({ ...p, sessions: [] }).due_at, iso(90));
  assert.equal(patrolStatus({ ...p, sessions: [{ status: 'completed', started_at: iso(-120), ended_at: iso(-90) }] }).due_at, iso(30));
  assert.equal(patrolStatus({ ...p, onDuty: [], sessions: [] }), null);
});

test('nothing is sent when switched off or with nobody on duty', async () => {
  db.site_playbooks[0].patrol_alerts_enabled = false;
  await runPatrolAlerts(at(300));
  db.site_playbooks[0].patrol_alerts_enabled = true; db.shifts = [];
  await runPatrolAlerts(at(300)); assert.equal(texts.length, 0);
});

test('a text that fails is tried again at the next check, and a database fault is reported', async () => {
  patrol(10, 30); textsDown = true;
  await assert.rejects(runPatrolAlerts(at(120)), /text: down/); assert.equal(db.patrol_alerts.length, 0);
  textsDown = false; await runPatrolAlerts(at(125)); assert.equal(texts.length, 2);
  failTable = 'patrol_sessions'; await assert.rejects(runPatrolAlerts(at(300)), /read patrols/); assert.equal(texts.length, 2);
});

test('nobody is texted after their shift has ended, even if they never signed off', async () => {
  db.shifts[0].end_time = iso(110); db.shifts[1].end_time = iso(400);
  patrol(10, 30);
  await runPatrolAlerts(at(120)); assert.deepEqual(texts.map(t => t.to), ['+447000000002']);
  texts = []; await runPatrolAlerts(at(700)); assert.equal(texts.length, 0);
});

test('an officer joining a colleague gets 30 minutes before a text', async () => {
  db.shifts[1].checked_in_at = iso(110); patrol(10, 30);
  await runPatrolAlerts(at(120)); assert.deepEqual(texts.map(t => t.to), ['+447000000001']);
  await runPatrolAlerts(at(140)); assert.deepEqual(texts.map(t => t.to), ['+447000000001', '+447000000002']);
});

test('a long enough patrol closed by starting another still counts', async () => {
  patrol(10, 30); patrol(80, 98, 'ended');
  await runPatrolAlerts(at(187)); assert.equal(texts.length, 0);
  await runPatrolAlerts(at(188)); assert.equal(texts.length, 2);
});

test('unless short ones are ignored, any patrol of a minute or more resets the clock, and the text still asks for 15 minutes', async () => {
  Object.assign(db.site_playbooks[0], { patrol_alert_minutes: 80, patrol_short_ignored: false });
  patrol(10, 30); patrol(90, 98); patrol(150, 150);
  await runPatrolAlerts(at(177)); assert.equal(texts.length, 0);
  await runPatrolAlerts(at(178)); assert.equal(texts.length, 2);
  assert.match(texts[0].body, /It must last at least 15 minutes/); assert.doesNotMatch(texts[0].body, /doesn't count/);
});

test('an officer who pressed SOS is not texted about patrols until their next safety check', async () => {
  patrol(10, 30);
  db.occurrence_logs.push({ officer_id: 'Ann', occurred_at: iso(100), type_data: { panic: true } });
  await runPatrolAlerts(at(120)); assert.deepEqual(texts.map(t => t.to), ['+447000000002']);
  db.occurrence_logs.push({ officer_id: 'Ann', occurred_at: iso(121), type_data: { check_call: true } });
  await runPatrolAlerts(at(125)); assert.deepEqual(texts.map(t => t.to), ['+447000000002', '+447000000001']);
});
