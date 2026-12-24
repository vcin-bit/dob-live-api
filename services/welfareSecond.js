// Someone may harm themselves: David is texted and rung first, and asked to press a key. If he has not pressed one
// in a minute and a half, the second person is texted and rung. A voicemail can't press a key, so it never counts
// as an answer. Whenever it is unclear whether David answered, the second person is told.

const supabase = require('../lib/supabase');

const WAIT_MS = 90 * 1000;
const SWEEP_MS = 60 * 1000;
const PUBLIC_URL = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_API_URL || '').replace(/\/$/, '');

const RETRY_MS = 2 * 60 * 1000;       // passed on, but not known to have been sent: try again after this
const GIVE_UP_MS = 60 * 60 * 1000;    // stop trying a phone that keeps refusing after this
const DB_MS = 5 * 1000;

const answered = new Map(); // alert id -> time David pressed. Also on the record, as this is lost on a restart
const started = new Set();  // alerts this server has begun passing on
const busy = new Set();     // alerts this server is passing on right now
const told = new Set();     // alerts the second person has been told about
const unsaved = new Set();  // alerts whose record could not be saved. Only this server knows about them

// A database that does not reply must never hold up an alert. No reply in time counts as an error.
function within(query, ms = DB_MS) {
  let timer;
  const late = new Promise(done => { timer = setTimeout(() => done({ data: null, error: { message: 'no reply in time' } }), ms); });
  return Promise.race([Promise.resolve(query).catch(error => ({ data: null, error })), late]).finally(() => clearTimeout(timer));
}

// Where Twilio reports the key press. Without a public address nobody can press a key.
const answerPath = id => `/api/control/welfare-answer/${id}`;
const answerUrl = id => (PUBLIC_URL ? PUBLIC_URL + answerPath(id) : null);

// David pressed a key. True if that was in time to stop the second person being told.
async function markAnswered(id) {
  const inTime = !started.has(id);
  answered.set(id, Date.now());
  const { data, error } = await within(supabase.from('welfare_alerts')
    .update({ answered_at: new Date().toISOString(), second_due: false }).eq('id', id).select('claimed_at'));
  if (error) { console.error('[welfare] key press not saved'); return inTime; }
  // No record means it never saved. A claim means another server has already begun passing it on.
  return inTime && !data[0]?.claimed_at;
}

// Passes the alert on unless David answered or another server already has. tell() texts and rings the second person.
// lastClaim is set when an earlier try was claimed but is not known to have reached them.
async function passOn(id, tell, { retryMs = 20 * 1000, lastClaim = null } = {}) {
  if (answered.has(id) || busy.has(id) || told.has(id)) return false;
  started.add(id); busy.add(id);
  try {
    const claim = supabase.from('welfare_alerts').update({ second_due: false, claimed_at: new Date().toISOString() }).eq('id', id);
    const { data, error } = await within((lastClaim ? claim.eq('claimed_at', lastClaim) : claim.eq('second_due', true)).select('id, text_ids'));
    // No row back means it was answered, or claimed by another server. If the record never saved, or the database
    // did not answer, we can't know, so tell them.
    if (!error && data.length === 0 && !unsaved.has(id)) return false;
    let sent = null;
    for (let tries = 0; tries < 3 && !answered.has(id); tries++) {
      if (tries) await new Promise(r => setTimeout(r, retryMs));
      if (answered.has(id)) break;
      sent = await tell().catch(() => null);
      if (sent && (sent.texted || sent.called)) { told.add(id); break; }
    }
    if (!told.has(id)) console.error('[welfare] second person not told');
    const ids = [...((data && data[0]?.text_ids) || []), sent?.sid].filter(x => typeof x === 'string');
    const { error: saveError } = await within(supabase.from('welfare_alerts').update({ second_told: told.has(id), ...(data?.length && { text_ids: ids }) }).eq('id', id));
    if (saveError) console.error('[welfare] record not updated');
    return told.has(id);
  } finally { busy.delete(id); }
}

// Starts the wait. Call it as soon as David's phone is rung, before anything that could be slow.
function passOnLater(id, tell, waitMs = WAIT_MS) {
  setTimeout(() => passOn(id, tell).catch(() => console.error('[welfare] passing on failed')), waitMs);
}
const notSaved = id => unsaved.add(id);

// Picks up alerts left waiting by a restart, and ones claimed but not known to have been sent. Telling someone
// twice is better than not at all. tellFor(officer) texts and rings the second person.
async function sweep(tellFor, now = Date.now()) {
  const ago = ms => new Date(now - ms).toISOString();
  const alerts = () => supabase.from('welfare_alerts')
    .select('id, claimed_at, created_at, second_told, officer:users!welfare_alerts_officer_id_fkey(id, first_name, last_name, phone)');
  const [waiting, unsent] = await Promise.all([
    within(alerts().eq('second_due', true).lte('created_at', ago(WAIT_MS + 15 * 1000))),
    within(alerts().eq('second_due', false).lte('claimed_at', ago(RETRY_MS)).is('answered_at', null).not('second_told', 'is', true)),
  ]);
  const again = (unsent.data || []).filter(row => row.second_told === null || Date.parse(row.created_at) > now - GIVE_UP_MS);
  await Promise.all([
    ...(waiting.data || []).map(row => passOn(row.id, () => tellFor(row.officer))),
    ...again.map(row => passOn(row.id, () => tellFor(row.officer), { lastClaim: row.claimed_at })),
  ]);
  if (waiting.error || unsent.error) throw waiting.error || unsent.error;
}

function start(tellFor) {
  const tick = () => sweep(tellFor).catch(e => console.error('[welfare] check failed:', e.message));
  setTimeout(tick, 10 * 1000);
  setInterval(tick, SWEEP_MS);
}

module.exports = { answerUrl, markAnswered, passOn, passOnLater, notSaved, within, sweep, start };
