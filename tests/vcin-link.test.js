// Runs without a network or database: node --test tests/vcin-link.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const lib = require.resolve('../lib/supabase');
require.cache[lib] = { id: lib, filename: lib, loaded: true, exports: {
  from: table => {
    const wanted = {};
    const query = {
      select: () => query,
      eq: (column, value) => { wanted[column] = value; return query; },
      gte: (column, value) => { wanted.since = value; return query; },
      order: () => query,
      limit: () => query,
      maybeSingle: async () => {
        assert.equal(table, 'shifts');
        return { data: wanted.status === 'ACTIVE' && wanted.company_id === 'co-1' && wanted.officer_id === 'o-1' && new Date(wanted.since) <= shiftStarted ? { site: { name: 'Example Park' } } : null, error: null };
      },
      single: async () => (wanted.id === 's-1' && wanted.company_id === 'co-1'
        ? { data: { name: 'Example Park' }, error: null } : { data: null, error: { message: 'no rows' } }),
    };
    return query;
  },
} };
const { sendToVcin, plateToSend, checkInVcin } = require('../services/vcinLink');

let server, received, answers, reply, shiftStarted;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; }).on('end', () => {
      received.push({ auth: req.headers.authorization, body: JSON.parse(body), ...(req.url === '/' ? {} : { url: req.url }) });
      res.statusCode = answers.shift() || 201;
      res.end(reply);
    });
  });
  await new Promise(resolve => server.listen(0, resolve));
});
after(() => server.close());
beforeEach(() => {
  received = []; answers = []; reply = '{}'; shiftStarted = new Date();
  process.env.VCIN_LINK_URL = `http://127.0.0.1:${server.address().port}/`;
  process.env.VCIN_LINK_SECRET = 'made-up';
  process.env.VCIN_LINK_COMPANY_ID = 'co-1';
});

const log = (extra = {}, details = {}) => ({
  id: 'log-1', company_id: 'co-1', site_id: 's-1', officer_id: 'o-1', log_type: 'VEHICLE_CHECK',
  title: 'Vehicle — Suspicious — XX01 AAA', description: 'driver was Mr Example', occurred_at: '2026-12-01T10:00:00Z',
  type_data: { registration: 'xx01 aaa', vehicle_type: 'Suspicious', location: 'bay 1', media: [{ url: 'https://x' }], police_reported: false, police_incident_number: 'OLD', ...details },
  ...extra,
});

test('sends only the agreed details', async () => {
  await sendToVcin(log());
  assert.deepEqual(received, [{ auth: 'Bearer made-up', body: {
    report_id: 'log-1', vrn: 'XX01AAA', vehicle_type: 'Suspicious', site_name: 'Example Park',
    datetime: '2026-12-01T10:00:00Z', reported_to_police: false, police_incident_number: null,
  } }]);
});

test('sends nothing for another company, another kind of entry or no real plate', async () => {
  await sendToVcin(log({ company_id: 'co-2' }));
  await sendToVcin(log({ log_type: 'INCIDENT' }));
  await sendToVcin(log({ site_id: null }));
  await sendToVcin(log({ site_id: 'another-companys-site' }));
  for (const registration of ['NA', 'n/a', 'UNKNOWN', 'NO PLATES', '', null, '12345', 'NOPLATEONVEHICLE1']) await sendToVcin(log({}, { registration }));
  assert.equal(received.length, 0);
  assert.equal(plateToSend('A1'), 'A1');
});

test('removing any setting switches it off', async () => {
  for (const name of ['VCIN_LINK_URL', 'VCIN_LINK_SECRET', 'VCIN_LINK_COMPANY_ID']) {
    const saved = process.env[name];
    delete process.env[name];
    await sendToVcin(log());
    process.env[name] = saved;
  }
  assert.equal(received.length, 0);
});

test('tries again when VCIN is down, not when it refuses, and never throws', async () => {
  answers = [503, 503, 201];
  await sendToVcin(log(), [1, 1]);
  assert.equal(received.length, 3);
  received = []; answers = [400];
  await sendToVcin(log(), [1, 1]);
  assert.equal(received.length, 1);
  process.env.VCIN_LINK_URL = 'http://127.0.0.1:1/';
  await sendToVcin(log(), [1]);
  await sendToVcin(undefined);
});

const officer = { id: 'o-1', company_id: 'co-1' };
const clear = { site_matched: true, banned: false, alert: null };

test('a plate check sends only the plate, the officer id and the site they are on shift at', async () => {
  process.env.VCIN_LINK_URL += 'api/dob-live/vehicle-reports';
  answers = [200]; reply = JSON.stringify({ ...clear, extra: 'dropped' });
  assert.deepEqual(await checkInVcin('xx01 aaa', officer), { status: 'ok', ...clear });
  assert.deepEqual(received, [{ auth: 'Bearer made-up', url: '/api/dob-live/vehicle-alerts', body: { vrn: 'XX01AAA', site_name: 'Example Park', checked_by: 'o-1' } }]);
});

test('no check for another company, off shift, or without a real plate', async () => {
  assert.equal((await checkInVcin('XX01AAA', { id: 'o-1', company_id: 'co-2' })).status, 'off');
  assert.equal((await checkInVcin('XX01AAA', { id: 'o-2', company_id: 'co-1' })).status, 'off_shift');
  assert.equal((await checkInVcin('UNKNOWN', officer)).status, 'not_a_plate');
  shiftStarted = new Date(Date.now() - 25 * 60 * 60 * 1000); // never ended
  assert.equal((await checkInVcin('XX01AAA', officer)).status, 'off_shift');
  shiftStarted = new Date();
  delete process.env.VCIN_LINK_SECRET;
  assert.equal((await checkInVcin('XX01AAA', officer)).status, 'off');
  assert.equal(received.length, 0);
});

test('any fault is "unavailable", never "nothing known"', async () => {
  for (const status of [404, 401, 500, 503]) {
    answers = [status]; reply = JSON.stringify(clear);
    assert.deepEqual(await checkInVcin('XX01AAA', officer), { status: 'unavailable' });
  }
  for (const nonsense of ['{}', '<html>', JSON.stringify({ ...clear, alert: {} })]) {
    answers = [200]; reply = nonsense;
    assert.deepEqual(await checkInVcin('XX01AAA', officer), { status: 'unavailable' });
  }
  answers = [429];
  assert.deepEqual(await checkInVcin('XX01AAA', officer), { status: 'limit' });
  process.env.VCIN_LINK_URL = 'http://127.0.0.1:1/';
  assert.deepEqual(await checkInVcin('XX01AAA', officer), { status: 'unavailable' });
});
