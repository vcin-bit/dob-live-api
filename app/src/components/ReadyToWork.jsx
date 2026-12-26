import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

// Ready to work: the checks each officer needs before their first shift. The wording comes
// from the server (lib/readiness.js), so it is changed in one place.

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const nice = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const stamp = d => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const RED = '#dc2626', AMBER = '#b45309', GREEN = '#16a34a';

// Where everyone stands, by officer. Empty while the feature is off or can't be read: the
// server makes the real decision when a shift is saved.
export function useReadiness(reloadKey) {
  const [map, setMap] = useState({});
  useEffect(() => {
    let on = true;
    api.readiness.list().then(r => { if (on) setMap(Object.fromEntries((r.data || []).map(s => [s.user_id, s]))); }).catch(() => {});
    return () => { on = false; };
  }, [reloadKey]);
  return map;
}

function summary(s) {
  if (!s) return null;
  if (s.right_to_work_ended) return { text: 'Right to work needs checking again', colour: RED };
  if (s.licence_expired) return { text: 'SIA licence ended', colour: RED };
  if (!s.already_working && !s.ready) return { text: 'Not ready to work', colour: RED };
  if (s.overdue) return { text: 'Full screening overdue', colour: RED };
  if (!s.ready) return { text: 'Checks to finish', colour: AMBER };
  return { text: 'Ready to work', colour: GREEN };
}

export function ReadyBadge({ status }) {
  const s = summary(status);
  return s ? <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: s.colour, whiteSpace: 'nowrap' }}>{s.text}</div> : null;
}

const isStopped = s => (s.already_working ? s.right_to_work_ended || s.licence_expired : !s.ready || s.overdue);
export const notReadyLabel = s => (s && isStopped(s) ? ' (not ready to work)' : '');

// Under the officer box when a shift is being given to someone
export function ReadyNote({ status }) {
  const s = summary(status);
  if (!s || s.colour === GREEN) return null;
  const stopped = isStopped(status);
  return (
    <div role="status" style={{ marginTop: '0.375rem', fontSize: '0.8125rem', fontWeight: 600, color: stopped ? RED : AMBER }}>
      {s.text}. {stopped ? 'They can\'t be given a shift yet.' : 'You can still book them.'} See Ready to work in Personnel Files.
    </div>
  );
}

const card = { padding: '1rem', marginBottom: '0.75rem' };
const small = { fontSize: '0.8125rem', color: 'var(--text-2)' };
const privacy = <div style={{ ...small, marginTop: '0.25rem', fontWeight: 600 }}>No private details here.</div>;

function TickRow({ tick, record, missing, canEdit, blocked, onAct, busy }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(today());
  const [by, setBy] = useState('');
  const [ends, setEnds] = useState('');
  const [noEnd, setNoEnd] = useState(false);
  const rtw = tick.key === 'right_to_work';
  const date = record[`${tick.key}_on`];
  const done = !missing;
  return (
    <div className="card" style={{ ...card, borderLeft: `3px solid ${done ? GREEN : AMBER}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 16rem' }}>
          <div style={{ fontWeight: 700 }}>{tick.label}</div>
          <div style={small}>{tick.proof}</div>
          <div style={{ fontSize: '0.8125rem', fontWeight: 700, marginTop: '0.375rem', color: done ? GREEN : AMBER }}>
            {done ? `Done. Checked ${nice(date)}. Checked by ${record[`${tick.key}_by`]}.`
              : date ? `Checked ${nice(date)}, but ${rtw ? `that ran to ${nice(record.right_to_work_ends)}` : 'the licence has changed or ended since'}. It needs checking again.` : 'Not done'}
            {done && rtw && <div>{record.right_to_work_ends ? `Runs to ${nice(record.right_to_work_ends)}` : 'No end date'}</div>}
          </div>
        </div>
        {canEdit && (
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
            {!done && !open && !blocked && <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Mark as done</button>}
            {!done && blocked && <span style={small}>{blocked}</span>}
            {done && !open && !blocked && <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>Checked again</button>}
            {done && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Remove "${tick.label}"? The sign-off goes too.`)) onAct({ action: 'untick', key: tick.key }); }}>Remove</button>}
          </div>
        )}
      </div>
      {open && (
        <div style={{ marginTop: '0.75rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.75rem', alignItems: 'start' }}>
          <div className="field"><label className="label" htmlFor={`on-${tick.key}`}>Date checked</label>
            <input id={`on-${tick.key}`} type="date" className="input" max={today()} value={on} onChange={e => setOn(e.target.value)} /></div>
          <div className="field"><label className="label" htmlFor={`by-${tick.key}`}>Checked by</label>
            <input id={`by-${tick.key}`} className="input" maxLength={80} value={by} onChange={e => setBy(e.target.value)} placeholder="Name of the person or firm" />{privacy}</div>
          {rtw && <div className="field"><label className="label" htmlFor="rtw-ends">Right to work ends</label>
            <input id="rtw-ends" type="date" className="input" min={today()} disabled={noEnd} value={noEnd ? '' : ends} onChange={e => setEnds(e.target.value)} />
            <Confirm text="No end date" checked={noEnd} onChange={setNoEnd} /></div>}
          <div style={{ display: 'flex', gap: '0.5rem', gridColumn: '1/-1' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" disabled={busy || !by.trim() || !on || (rtw && !noEnd && !ends)} onClick={async () => { if (await onAct({ action: 'tick', key: tick.key, checked_on: on, checked_by: by, ...(rtw ? { ends_on: noEnd ? null : ends, no_end_date: noEnd } : {}) })) setOpen(false); }}>Save</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Confirm({ text, checked, onChange }) {
  return (
    <label style={{ display: 'flex', gap: '0.625rem', alignItems: 'flex-start', cursor: 'pointer', fontSize: '0.875rem', margin: '0.5rem 0 0.75rem' }}>
      <input type="checkbox" style={{ width: '1.25rem', height: '1.25rem', flexShrink: 0 }} checked={checked} onChange={e => onChange(e.target.checked)} /> <span>{text}</span>
    </label>
  );
}

export function ReadyToWork({ userId, onChanged }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [pass, setPass] = useState({ on: today(), agree: false });
  const [ext, setExt] = useState({ open: false, weeks: '4', reason: '', chased: false });

  useEffect(() => { setD(null); setError(''); api.readiness.get(userId).then(setD).catch(e => setError(e.message)); }, [userId]);

  async function act(data) {
    setBusy(true); setError('');
    try { setD(await api.readiness.act(userId, data)); setAgree(false); onChanged?.(); return true; }
    catch (e) { setError(e.message); return false; }
    finally { setBusy(false); }
  }

  if (!d) return error ? <div className="alert alert-danger">{error}</div> : <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}><div className="spinner" /></div>;
  if (!d.enabled) return <div className="card" style={card}>Ready to work is not switched on yet.</div>;
  const { status: s, record: r } = d;
  const top = summary(s);
  const noLicence = !d.licence_complete ? 'Add the licence number and end date first' : s.licence_expired ? 'The licence has ended' : '';

  return (
    <div style={{ maxWidth: '48rem' }}>
      <div className="card" style={{ ...card, borderLeft: `3px solid ${top.colour}` }}>
        <div style={{ fontSize: '1.125rem', fontWeight: 700, color: top.colour }}>{top.text}</div>
        <div style={{ ...small, marginTop: '0.25rem' }}>
          {s.already_working && isStopped(s) ? 'They can\'t be given new shifts until this is checked again.'
            : s.already_working ? 'They already worked for us when this began, so they are not stopped from working. Please finish anything missing.'
            : s.ready && !s.overdue ? 'They can be given shifts.' : 'They can\'t be given a shift until this is done.'}
        </div>
        <div style={{ ...small, marginTop: '0.25rem' }}>Dates and names only. Keep the papers in their Dropbox folder, not here.</div>
        {!d.can_edit && <div style={{ ...small, marginTop: '0.25rem', fontWeight: 600 }}>Only a director can change this, and not on their own file.</div>}
      </div>
      {error && <div className="alert alert-danger" role="alert" style={{ marginBottom: '0.75rem' }}>{error}</div>}

      {d.booked_after?.length > 0 && (
        <div className="card" style={{ ...card, borderLeft: `3px solid ${RED}` }}>
          <div style={{ fontWeight: 700 }}>Shifts booked after {nice(s.last_day)}</div>
          <div style={small}>Their {s.last_day === s.right_to_work_ends_on ? 'right to work needs checking again' : 'SIA licence ends'} by then. Finish the check in time, or give these to someone else.</div>
          <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem', fontSize: '0.875rem' }}>
            {d.booked_after.slice(0, 20).map(b => <li key={b.id}>{stamp(b.start_time)}{b.site ? `, ${b.site}` : ''}</li>)}
          </ul>
          {d.booked_after.length > 20 && <div style={small}>And {d.booked_after.length - 20} more.</div>}
        </div>
      )}

      {d.ticks.map(t => <TickRow key={t.key} tick={t} record={r} missing={s.missing.includes(t.key)} canEdit={d.can_edit} busy={busy} onAct={act} blocked={t.key === 'sia_licence' ? noLicence : ''} />)}

      <div className="card" style={{ ...card, borderLeft: `3px solid ${s.signed_off ? GREEN : AMBER}` }}>
        <div style={{ fontWeight: 700 }}>Director's sign-off</div>
        {s.signed_off ? (
          <>
            <div style={small}>{d.sign_off}</div>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: GREEN, marginTop: '0.375rem' }}>Signed off {nice(r.signed_off_on)}{r.signed_off_name ? ` by ${r.signed_off_name}` : ''}</div>
            {d.can_edit && <button className="btn btn-ghost btn-sm" disabled={busy} style={{ marginTop: '0.5rem' }} onClick={() => { if (window.confirm('Remove the sign-off?')) act({ action: 'undo_sign_off' }); }}>Remove sign-off</button>}
          </>
        ) : s.missing.length ? <div style={small}>Finish the {s.missing.length === 1 ? 'check' : `${s.missing.length} checks`} above first.</div>
        : d.can_edit ? (
          <>
            <Confirm text={d.sign_off} checked={agree} onChange={setAgree} />
            <div style={{ ...small, marginBottom: '0.5rem' }}>Your name stays on this record, so your login can be made inactive later but not deleted.</div>
            <button className="btn btn-primary btn-sm" disabled={!agree || busy} onClick={() => act({ action: 'sign_off', confirm: true })}>Sign off</button>
          </>
        ) : <div style={small}>Waiting for a director.</div>}
      </div>

      <div className="card" style={{ ...card, borderLeft: `3px solid ${s.full_passed_on ? GREEN : s.overdue ? RED : 'var(--border)'}` }}>
        <div style={{ fontWeight: 700 }}>Full screening</div>
        <div style={small}>
          {s.first_shift_on ? `First shift ${nice(s.first_shift_on)}. Full screening ${s.full_passed_on ? 'was due' : 'is due'} by ${nice(s.full_due_on)}, which is 12 weeks${r.extension_weeks ? ` plus ${r.extension_weeks} more` : ''}.` : 'The 12 weeks start with their first shift.'}
        </div>
        {r.extension_weeks && <div style={small}>Extended {nice(r.extended_on)}{r.extended_name ? ` by ${r.extended_name}` : ''}: {r.extension_reason}</div>}
        {s.full_passed_on ? (
          <>
            <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: GREEN, marginTop: '0.375rem' }}>{d.full_pass} {nice(s.full_passed_on)}{r.full_passed_name ? `, recorded by ${r.full_passed_name}` : ''}</div>
            {d.can_edit && <button className="btn btn-ghost btn-sm" disabled={busy} style={{ marginTop: '0.5rem' }} onClick={() => { if (window.confirm('Remove the full screening pass?')) act({ action: 'undo_full_pass' }); }}>Remove</button>}
          </>
        ) : (
          <>
            {s.overdue && <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: RED, marginTop: '0.375rem' }}>Overdue</div>}
            {d.can_edit && s.missing.length === 0 && s.signed_off && (
              <div style={{ marginTop: '0.5rem' }}>
                <div className="field" style={{ maxWidth: '14rem' }}><label className="label" htmlFor="pass-on">Date passed</label>
                  <input id="pass-on" type="date" className="input" max={today()} value={pass.on} onChange={e => setPass({ ...pass, on: e.target.value })} /></div>
                <Confirm text="Full screening is finished and passed. I have seen the result in the screening file." checked={pass.agree} onChange={v => setPass({ ...pass, agree: v })} />
                <button className="btn btn-primary btn-sm" disabled={!pass.agree || busy} onClick={() => act({ action: 'full_pass', passed_on: pass.on, confirm: true })}>Record as passed</button>
              </div>
            )}
            {d.can_edit && s.first_shift_on && !r.extension_weeks && !ext.open && <button className="btn btn-ghost btn-sm" style={{ marginTop: '0.5rem' }} onClick={() => setExt({ ...ext, open: true })}>Give more time (once only)</button>}
            {d.can_edit && ext.open && !r.extension_weeks && (
              <div style={{ marginTop: '0.75rem' }}>
                <div className="field" style={{ maxWidth: '14rem' }}><label className="label" htmlFor="ext-weeks">How much longer</label>
                  <select id="ext-weeks" className="input" value={ext.weeks} onChange={e => setExt({ ...ext, weeks: e.target.value })}>
                    {Array.from({ length: d.max_extension_weeks }, (_, i) => <option key={i} value={i + 1}>{i + 1} week{i ? 's' : ''}</option>)}
                  </select></div>
                <div className="field"><label className="label" htmlFor="ext-why">Reason</label>
                  <input id="ext-why" className="input" maxLength={300} value={ext.reason} onChange={e => setExt({ ...ext, reason: e.target.value })} />{privacy}</div>
                <Confirm text="The missing checks have been chased in writing." checked={ext.chased} onChange={v => setExt({ ...ext, chased: v })} />
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => setExt({ ...ext, open: false })}>Cancel</button>
                  <button className="btn btn-primary btn-sm" disabled={busy || !ext.chased || !ext.reason.trim()} onClick={() => act({ action: 'extend', weeks: Number(ext.weeks), reason: ext.reason, chased: true })}>Save</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {d.log.length > 0 && (
        <details className="card" style={card}>
          <summary style={{ fontWeight: 700, cursor: 'pointer' }}>Who changed what</summary>
          {d.log.map(l => (
            <div key={l.id} style={{ ...small, padding: '0.5rem 0', borderTop: '1px solid var(--border)', marginTop: '0.5rem' }}>
              <strong>{l.actor ? `${l.actor.first_name} ${l.actor.last_name}` : 'DOB Live'}</strong>, {stamp(l.created_at)}<br />{l.detail}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
