// Keeps welfare records no longer than officers are told. Runs inside the API on an hourly check:
// 1. A day after a welfare text was sent, its wording is removed from our Twilio account.
// 2. After 6 months the record of who and when is deleted. Only a count for the quarter stays, with no names.

const supabase = require('../lib/supabase');

const HOUR_MS = 60 * 60 * 1000;

function getTwilio() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return null;
  return require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

async function wipeTexts(now = new Date()) {
  const twilio = getTwilio();
  if (!twilio) return { wiped: 0 };
  const { data, error } = await supabase.from('welfare_alerts').select('id, text_ids')
    .neq('text_ids', '{}').lte('created_at', new Date(now.getTime() - 24 * HOUR_MS).toISOString()).limit(50);
  if (error) throw error;
  let wiped = 0;
  for (const row of data || []) {
    const left = [];
    for (const id of row.text_ids) {
      try { await twilio.messages(id).update({ body: '' }); wiped++; }
      catch (e) { if (e.status !== 404) { left.push(id); console.error('[welfare-cleanup] text not wiped, will try again:', e.code || e.status || ''); } }
    }
    if (left.length === row.text_ids.length) continue;
    const { error: saveErr } = await supabase.from('welfare_alerts').update({ text_ids: left }).eq('id', row.id);
    if (saveErr) throw saveErr;
  }
  return { wiped };
}

async function deleteOld() {
  const { error } = await supabase.rpc('clear_old_welfare_alerts');
  if (error) throw error;
}

function start() {
  const tick = async () => {
    // One failing must not stop the other
    await wipeTexts().catch(e => console.error('[welfare-cleanup] wipe failed:', e.message));
    await deleteOld().catch(e => console.error('[welfare-cleanup] delete failed:', e.message));
  };
  setTimeout(tick, 2 * 60 * 1000);
  setInterval(tick, HOUR_MS);
}

module.exports = { start, wipeTexts, deleteOld };
