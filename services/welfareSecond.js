// Someone may harm themselves: David is texted and rung first, and asked to press a key. If he has not pressed one
// in a minute and a half, the second person is texted and rung. A voicemail can't press a key, so it never counts
// as an answer. Whenever it is unclear whether David answered, the second person is told.

const supabase = require('../lib/supabase');

const WAIT_MS = 90 * 1000;
const SWEEP_MS = 60 * 1000;
const PUBLIC_URL = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_API_URL || '').replace(/\/$/, '');

const answered = new Map(); // alert id -> time. Also saved on the record, as this is lost on a restart
const handled = new Set();  // alerts this server has already passed on, so a failed save can't pass one on twice

// Where Twilio reports the key press. Without a public address nobody can press a key.
const answerPath = id => `/api/control/welfare-answer/${id}`;
const answerUrl = id => (PUBLIC_URL ? PUBLIC_URL + answerPath(id) : null);

// David pressed a key. True if that was in time to stop the second person being told.
async function markAnswered(id) {
  const inTime = !handled.has(id);
  if (inTime) answered.set(id, Date.now());
  const { data, error } = await supabase.from('welfare_alerts')
    .update({ answered_at: new Date().toISOString(), second_due: false }).eq('id', id).eq('second_due', true).select('id');
  if (error) { console.error('[welfare] key press not saved'); return inTime; }
  if (data.length > 0 || !inTime) return inTime;
  // Nothing was waiting. Either another server has passed it on, or the record never saved and only this one knows.
  const { data: row } = await supabase.from('welfare_alerts').select('id').eq('id', id).maybeSingle();
  return !row;
}

// Passes the alert on unless David answered or another server already has. tell() texts and rings the second person.
async function passOn(id, tell, retryMs = 20 * 1000) {
  if (answered.has(id) || handled.has(id)) return false;
  handled.add(id);
  const { data, error } = await supabase.from('welfare_alerts')
    .update({ second_due: false }).eq('id', id).eq('second_due', true).select('id, text_ids');
  // No row back means it was answered, or passed on by another server. An error means we can't know, so tell them.
  if (!error && data.length === 0) return false;
  let sent = null;
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await new Promise(r => setTimeout(r, retryMs));
    sent = await tell().catch(() => null);
    if (sent && (sent.texted || sent.called)) break;
  }
  const told = !!(sent && (sent.texted || sent.called));
  if (!told) console.error('[welfare] second person could not be reached');
  const ids = [...((data && data[0]?.text_ids) || []), sent?.sid].filter(x => typeof x === 'string');
  const { error: saveError } = await supabase.from('welfare_alerts').update({ second_told: told, text_ids: ids }).eq('id', id);
  if (saveError) console.error('[welfare] record not updated');
  return told;
}

// saved is false when the record could not be saved. Then only this server knows about the alert.
function passOnLater(id, tell, { saved = true, waitMs = WAIT_MS } = {}) {
  setTimeout(() => {
    if (saved) return passOn(id, tell).catch(() => console.error('[welfare] passing on failed'));
    if (!answered.has(id)) tell().catch(() => console.error('[welfare] second person could not be reached'));
  }, waitMs);
}

// Picks up alerts left waiting by a restart. tellFor(officer) texts and rings the second person.
async function sweep(tellFor, now = Date.now()) {
  const { data, error } = await supabase.from('welfare_alerts')
    .select('id, officer:users!welfare_alerts_officer_id_fkey(id, first_name, last_name, phone)')
    .eq('second_due', true).lte('created_at', new Date(now - WAIT_MS - 15 * 1000).toISOString());
  if (error) throw error;
  for (const row of data || []) await passOn(row.id, () => tellFor(row.officer));
}

function start(tellFor) {
  const tick = () => sweep(tellFor).catch(e => console.error('[welfare] check failed:', e.message));
  setTimeout(tick, 10 * 1000);
  setInterval(tick, SWEEP_MS);
}

module.exports = { answerUrl, markAnswered, passOn, passOnLater, sweep, start };
