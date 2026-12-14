// Holiday reminders: on 1 October and 1 December each employed officer with holiday left
// is emailed what they have and the 31 December deadline. Each send is recorded in
// leave_reminders, which also stops a reminder going out twice.
//
// Runs inside the API on an hourly check. A reminder is sent on the first check in the
// first week of the month, so a restart or a quiet server on the 1st does not lose it.

const supabase = require('../lib/supabase');
const { sendEmail } = require('./notifications');
const { getBalances } = require('../lib/leave');

const HOUR_MS = 60 * 60 * 1000;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function reminderDue(now = new Date()) {
  const [y, m, d] = now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }).split('-').map(Number);
  if (d > 7) return null;
  if (m === 10) return { year: y, kind: 'october' };
  if (m === 12) return { year: y, kind: 'december' };
  return null;
}

async function runLeaveReminders(now = new Date()) {
  const due = reminderDue(now);
  if (!due) return { sent: 0 };
  let sent = 0;
  const { data: companies, error } = await supabase.from('companies').select('id, name, leave_start_date');
  if (error) throw error;
  for (const c of companies || []) {
    if (c.leave_start_date && c.leave_start_date > now.toISOString().slice(0, 10)) continue;   // scheme not started
    const { officers } = await getBalances(c.id, due.year);
    for (const o of officers) {
      if (!o.active || !o.email || o.remaining_hours <= 0) continue;
      // Record first: the unique key means only one process ever sends this reminder.
      const { error: insErr } = await supabase.from('leave_reminders')
        .insert({ company_id: c.id, officer_id: o.officer_id, year: due.year, kind: due.kind, hours_left: o.remaining_hours, sent_to: o.email });
      if (insErr) continue;
      const left = o.remaining_hours.toFixed(1);
      const carry = Math.min(o.remaining_hours, o.carry_over_cap_hours).toFixed(1);
      await sendEmail({
        to: o.email,
        subject: `You have ${left} hours of holiday to use by 31 December`,
        html: `<p>Hi ${esc(o.first_name)},</p>
<p>You have <strong>${left} hours</strong> of paid holiday left for ${due.year}.</p>
<p>Please book it in DOB Live: My Hours, then Holiday, then Request leave.</p>
<p>Holiday you have not taken by <strong>31 December ${due.year}</strong> is lost, except that up to <strong>${carry} hours</strong> can carry over and must then be used by 31 January ${due.year + 1}.</p>
<p>If something is stopping you taking your holiday, tell your manager now.</p>`,
      });
      sent++;
    }
  }
  if (sent) console.log(`[leave-reminders] ${due.kind} ${due.year}: ${sent} sent`);
  return { sent, ...due };
}

function start() {
  const tick = () => runLeaveReminders().catch(e => console.error('[leave-reminders] failed:', e.message));
  setTimeout(tick, 60 * 1000);
  setInterval(tick, HOUR_MS);
}

module.exports = { start, runLeaveReminders, reminderDue };
