// Runs without a network or database: node --test tests/roster-notices.test.js
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const stub = (path, exports) => { const id = require.resolve(path); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let shifts, recorded, texts, emails;
stub('../lib/supabase', {
  from: table => {
    const q = {
      select: () => q, eq: () => q, not: () => q, gte: () => q, order: () => q,
      upsert: rows => {
        const fresh = rows.filter(r => !recorded.some(x => x.shift_id === r.shift_id && x.officer_id === r.officer_id));
        recorded.push(...fresh);
        return { select: async () => ({ data: fresh, error: null }) };
      },
      then: ok => ok({ data: table === 'companies' ? [{ id: 'c', name: 'Risk Secured Ltd' }] : shifts, error: null }),
    };
    return q;
  },
});
stub('../services/notifications', { sendSms: async m => { texts.push(m); }, sendEmail: async m => { emails.push(m); return true; } });
const { runRosterNotices, noticeDue } = require('../services/rosterNotices');

const officer = { id: 'o', first_name: 'Sam', phone: '07700 900123', email: 'sam@example.com', active: true };
const site = { id: 's', name: 'Nuttall', address: 'Hall Street', city: 'Dudley', postcode: 'DY2 7DQ' };
const shift = (id, start, end, extra = {}) => ({ id, start_time: start, end_time: end, updated_at: '2026-12-24T09:00:00Z', officer, site, notices: [], ...extra });
const now = new Date('2026-12-24T09:15:00Z');
beforeEach(() => {
  recorded = []; texts = []; emails = [];
  shifts = [shift('1', '2026-12-26T07:00:00Z', '2026-12-26T19:00:00Z'), shift('2', '2026-12-27T19:00:00Z', '2026-12-28T07:00:00Z')];
});

test('one text and one email cover all the new shifts, marked day or night', async () => {
  await runRosterNotices(now);
  assert.equal(texts.length, 1);
  assert.equal(texts[0].to, '+447700900123');
  assert.equal(texts[0].body, 'Hi Sam, you are rostered in at Nuttall:\nDAY Sat 26 Dec 07:00 to 19:00\nNIGHT Sun 27 Dec 19:00 to 07:00\nPlease arrive 15 minutes before each shift for handover. Full details to follow by email. Risk Secured');
  assert.equal(emails.length, 1);
  assert.match(emails[0].html, /arrive 15 minutes before/);
  assert.match(emails[0].html, /Hall Street, Dudley, DY2 7DQ/);
});

test('the same shifts are never announced twice', async () => {
  await runRosterNotices(now); await runRosterNotices(now);
  assert.equal(texts.length, 1); assert.equal(emails.length, 1);
});

test('shifts already announced, or marked when switched on, are left out', async () => {
  shifts[0].notices = [{ kind: 'rostered', officer_id: 'o' }];
  await runRosterNotices(now);
  assert.doesNotMatch(texts[0].body, /26 Dec/);
});

test('a shift passed on from another officer is announced to the new one', async () => {
  shifts = [shift('1', '2026-12-26T07:00:00Z', '2026-12-26T19:00:00Z', { notices: [{ kind: 'rostered', officer_id: 'someone-else' }] })];
  await runRosterNotices(now);
  assert.equal(texts.length, 1);
});

test('no text without a phone number, and the text does not promise an email without an address', async () => {
  shifts = [shift('1', '2026-12-26T07:00:00Z', '2026-12-26T19:00:00Z', { officer: { ...officer, phone: null } })];
  await runRosterNotices(now);
  assert.equal(texts.length, 0); assert.equal(emails.length, 1);
  recorded = []; shifts[0].officer = { ...officer, email: null };
  await runRosterNotices(now);
  assert.equal(texts.length, 1); assert.doesNotMatch(texts[0].body, /email/);
});

test('inactive officers are not contacted', async () => {
  shifts.forEach(s => { s.officer = { ...officer, active: false }; });
  await runRosterNotices(now);
  assert.equal(texts.length + emails.length, 0);
});

test('a long roster is summed up in the text and listed in full in the email', async () => {
  shifts = Array.from({ length: 12 }, (_, i) => shift(String(i), new Date(Date.UTC(2027, 0, 1 + i, i < 4 ? 7 : 19)).toISOString(), new Date(Date.UTC(2027, 0, 1 + i, i < 4 ? 19 : 31)).toISOString()));
  await runRosterNotices(now);
  assert.match(texts[0].body, /12 shifts \(4 days, 8 nights\) from Fri,? 1 Jan to Tue,? 12 Jan at Nuttall/);
  assert.equal(emails[0].html.match(/<li>/g).length, 12);
});

test('waits for the manager to finish, and holds messages overnight unless a shift is close', () => {
  assert.equal(noticeDue(shifts, new Date('2026-12-24T09:05:00Z')), false);
  assert.equal(noticeDue(shifts, now), true);
  assert.equal(noticeDue(shifts, new Date('2026-12-24T23:00:00Z')), false);
  assert.equal(noticeDue(shifts, new Date('2026-12-26T04:30:00Z')), true);
});
