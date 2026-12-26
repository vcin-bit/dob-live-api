import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api';

// Training records: the managers' grid, one person's record, and an officer's own list.
// The course list and the wording come from the server (lib/training.js).

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const nice = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const stamp = d => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const RED = '#dc2626', AMBER = '#b45309', GREEN = '#15803d', GREY = '#6b7280';
const LOOK = {
  ok:      { colour: GREEN, back: 'rgba(22,163,74,0.10)',  text: 'In date' },
  soon:    { colour: AMBER, back: 'rgba(245,158,11,0.16)', text: 'Ends soon' },
  ended:   { colour: RED,   back: 'rgba(220,38,38,0.10)',  text: 'Ended' },
  missing: { colour: RED,   back: 'rgba(220,38,38,0.10)',  text: 'Missing' },
  none:    { colour: GREY,  back: 'transparent',           text: 'Not held' },
};
const small = { fontSize: '0.8125rem', color: 'var(--text-2)' };
const Tag = ({ state }) => <span style={{ fontSize: '0.75rem', fontWeight: 700, padding: '0.125rem 0.5rem', borderRadius: '4px', whiteSpace: 'nowrap', color: LOOK[state].colour, background: LOOK[state].back }}>{LOOK[state].text}</span>;
const Spinner = () => <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}><div className="spinner" /></div>;
const Off = () => <div className="empty-state"><p>Training records are not switched on yet.</p></div>;
const Problem = ({ text }) => <div role="alert" style={{ color: RED, fontSize: '0.875rem', fontWeight: 600, margin: '0.5rem 0' }}>{text}</div>;

// ── Managers' grid ──────────────────────────────────────────────────────────
export function TrainingScreen() {
  const [grid, setGrid] = useState(null);
  const [error, setError] = useState('');
  const [person, setPerson] = useState(null);
  const [only, setOnly] = useState(false);
  const load = useCallback(() => { api.training.list().then(r => { setGrid(r); setError(''); }).catch(() => setError('Could not load the training records. Please try again.')); }, []);
  useEffect(load, [load]);

  if (person) return (
    <div>
      <div className="topbar"><div className="topbar-title">Training</div></div>
      <div className="page-content">
        <button className="btn btn-ghost btn-sm" style={{ marginBottom: '1rem' }} onClick={() => { setPerson(null); load(); }}>Back to everyone</button>
        <TrainingRecord userId={person} showName />
      </div>
    </div>
  );

  const people = grid?.data || [];
  const needs = p => p.courses.some(c => ['missing', 'ended', 'soon'].includes(c.state));
  const count = states => people.reduce((n, p) => n + p.courses.filter(c => states.includes(c.state)).length, 0);
  const shown = only ? people.filter(needs) : people;
  const cell = { padding: '0.375rem 0.5rem', borderBottom: '1px solid var(--border)', textAlign: 'center', fontSize: '0.75rem', verticalAlign: 'middle' };
  const first = { position: 'sticky', left: 0, background: 'var(--surface)', textAlign: 'left', minWidth: '9rem', zIndex: 1 };

  return (
    <div>
      <div className="topbar"><div className="topbar-title">Training</div></div>
      <div className="page-content">
        {error ? <Problem text={error} /> : !grid ? <Spinner /> : !grid.enabled ? <Off /> : (
          <>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem' }}>
              <span style={{ fontWeight: 700, color: RED }}>{count(['missing', 'ended'])} missing or ended</span>
              <span style={{ fontWeight: 700, color: AMBER }}>{count(['soon'])} ending within {grid.warn_days / 7} weeks</span>
              <label style={{ ...small, display: 'flex', gap: '0.375rem', alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> Only people who need something
              </label>
            </div>
            <div style={{ ...small, marginBottom: '0.75rem' }}>Press a name to open their record. A tick means a manager has checked they can do it. Site inductions are not on here yet.</div>
            <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
              <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
                <thead><tr>
                  <th scope="col" style={{ ...cell, ...first }}>Name</th>
                  {grid.courses.map(c => (
                    <th scope="col" key={c.key} title={c.label} style={{ ...cell, minWidth: '6.5rem', verticalAlign: 'bottom' }}>
                      <div>{c.short}</div>
                      <div style={{ fontWeight: 400, fontSize: '0.6875rem', color: 'var(--text-3)' }}>{c.rule}</div>
                    </th>
                  ))}
                </tr></thead>
                <tbody>
                  {shown.map(p => (
                    <tr key={p.user_id}>
                      <th scope="row" style={{ ...cell, ...first }}>
                        <button onClick={() => setPerson(p.user_id)} style={{ background: 'none', border: 'none', padding: '0.25rem 0', font: 'inherit', fontWeight: 700, color: 'var(--blue)', cursor: 'pointer', textAlign: 'left' }}>{p.name}</button>
                      </th>
                      {p.courses.map(c => (
                        <td key={c.course} style={{ ...cell, background: LOOK[c.state].back, color: LOOK[c.state].colour, fontWeight: 600 }}>
                          {c.state !== 'none' && <>
                            <div>{LOOK[c.state].text}{c.can_do && <span title="Checked they can do it" aria-label="Checked they can do it"> ✓</span>}</div>
                            {c.completed_on && <div style={{ fontWeight: 400, fontSize: '0.6875rem' }}>{c.ends_on ? (c.state === 'ended' ? '' : 'Ends ') + nice(c.ends_on) : `Passed ${nice(c.completed_on)}`}</div>}
                          </>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!shown.length && <div className="empty-state"><p>{only ? 'Nobody needs anything.' : 'No active officers.'}</p></div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── One person, for managers ────────────────────────────────────────────────
export function TrainingRecord({ userId, showName }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(null);
  useEffect(() => {
    let on = true;
    setD(null); setError(''); setAdding(null);
    api.training.get(userId).then(r => { if (on) setD(r); }).catch(() => { if (on) setError('Could not load the training record. Please try again.'); });
    return () => { on = false; };
  }, [userId]);

  async function act(data) {
    setBusy(true); setError('');
    try { setD(await api.training.act(userId, data)); return true; }
    catch (e) { setError(e.message || 'That did not save. Please try again.'); return false; }
    finally { setBusy(false); }
  }

  if (!d) return error ? <Problem text={error} /> : <Spinner />;
  if (!d.enabled) return showName ? <Off /> : null;
  const live = d.records.filter(r => !r.cancelled_at), wrong = d.records.filter(r => r.cancelled_at);
  const missing = d.standing.filter(s => s.state === 'missing').map(s => d.courses.find(c => c.key === s.course));
  const stateOf = r => {
    const s = d.standing.find(x => x.course === r.course);
    return s && s.completed_on === r.completed_on ? s.state : null;
  };

  return (
    <section style={{ marginBottom: '2rem' }} aria-label="Courses">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem' }}>
        <div style={{ fontWeight: 700, fontSize: '1rem' }}>{showName ? d.name : 'Courses'}</div>
        {d.can_edit && !adding && <button className="btn btn-primary btn-sm" onClick={() => setAdding({})}>Add a course</button>}
      </div>
      {d.own_file && <div style={{ ...small, marginBottom: '0.75rem' }}>This is your own record. Another director must add to it.</div>}
      {error && <Problem text={error} />}
      {adding && <AddCourse key={adding.course || ''} courses={d.courses} start={adding.course} busy={busy} onCancel={() => { setAdding(null); setError(''); }}
        onSave={async x => { if (await act({ action: 'add', ...x })) setAdding(null); }} />}

      {missing.length > 0 && (
        <div className="card" style={{ padding: '1rem', marginBottom: '0.75rem', borderLeft: `3px solid ${RED}` }}>
          <div style={{ fontWeight: 700, color: RED, marginBottom: '0.25rem' }}>Missing</div>
          {missing.map(c => (
            <div key={c.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center', padding: '0.25rem 0' }}>
              <span style={{ fontSize: '0.875rem' }}>{c.label} <span style={{ color: 'var(--text-3)', fontSize: '0.75rem' }}>({c.rule})</span></span>
              {d.can_edit && <button className="btn btn-ghost btn-sm" aria-label={`Add ${c.label}`} onClick={() => setAdding({ course: c.key })}>Add</button>}
            </div>
          ))}
        </div>
      )}
      {live.map(r => <Course key={r.id} r={r} state={stateOf(r)} canEdit={d.can_edit} busy={busy} onAct={act} />)}
      {!live.length && !missing.length && <div style={small}>Nothing recorded.</div>}

      {wrong.length > 0 && (
        <details style={{ marginBottom: '0.5rem' }}><summary style={{ ...small, cursor: 'pointer' }}>Marked as a mistake ({wrong.length})</summary>
          {wrong.map(r => <div key={r.id} style={{ ...small, padding: '0.25rem 0' }}><s>{r.label}, passed {nice(r.completed_on)}</s>. Marked by {r.cancelled_by_name}, {stamp(r.cancelled_at)}.</div>)}
        </details>
      )}
      {d.log.length > 0 && (
        <details><summary style={{ ...small, cursor: 'pointer' }}>Who changed what ({d.log.length})</summary>
          {d.log.map(l => <div key={l.id} style={{ ...small, padding: '0.25rem 0' }}>{stamp(l.created_at)}, {l.actor?.first_name} {l.actor?.last_name}: {l.detail}</div>)}
        </details>
      )}
      {!d.active && <Leaver d={d} busy={busy} onAct={act} />}
    </section>
  );
}

function AddCourse({ courses, start, busy, onSave, onCancel }) {
  const [f, setF] = useState({ course: start || '', completed_on: '', provider: '', ends_on: '' });
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const c = courses.find(x => x.key === f.course);
  return (
    <form className="card" style={{ padding: '1rem', marginBottom: '0.75rem' }} onSubmit={e => { e.preventDefault(); onSave({ ...f, ends_on: f.ends_on || null }); }}>
      <div style={{ ...small, marginBottom: '0.75rem' }}>Only add it once you have seen the certificate or were there. Passes only: no scores, certificate numbers or health details. Keep the certificate in their Dropbox folder.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.75rem', alignItems: 'start' }}>
        <div className="field"><label className="label" htmlFor="tr-course">Course</label>
          <select id="tr-course" className="input" required value={f.course} onChange={set('course')}>
            <option value="">Choose...</option>
            {courses.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select></div>
        <div className="field"><label className="label" htmlFor="tr-on">Date they passed</label>
          <input id="tr-on" className="input" type="date" required max={today()} value={f.completed_on} onChange={set('completed_on')} /></div>
        <div className="field"><label className="label" htmlFor="tr-by">Who trained them</label>
          <input id="tr-by" className="input" required maxLength={80} value={f.provider} onChange={set('provider')} /></div>
        <div className="field"><label className="label" htmlFor="tr-end">End date, if the certificate has one</label>
          <input id="tr-end" className="input" type="date" min={f.completed_on || undefined} value={f.ends_on} onChange={set('ends_on')} />
          {c?.months && <div style={{ fontSize: '0.75rem', color: 'var(--text-3)', marginTop: '0.25rem' }}>Left empty, it ends after {c.months} months.</div>}</div>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
        <button className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Course({ r, state, canEdit, busy, onAct }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(today());
  const [sure, setSure] = useState(false);
  return (
    <div className="card" style={{ padding: '1rem', marginBottom: '0.75rem', opacity: state ? 1 : 0.7 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 16rem' }}>
          <div style={{ fontWeight: 700 }}>{r.label} {state ? <Tag state={state} /> : <span style={{ ...small, fontWeight: 400 }}>(older)</span>}</div>
          <div style={small}>Passed {nice(r.completed_on)}. {r.ends_on ? `Ends ${nice(r.ends_on)}.` : 'No end date.'} Trained by {r.provider}.</div>
          <div style={small}>Checked by {r.seen_by_name}, {nice(r.seen_at)}.</div>
          <div style={{ ...small, fontWeight: 600, color: r.can_do_on ? GREEN : 'var(--text-3)' }}>{r.can_do_on ? `✓ Checked they can do it by ${r.can_do_by_name}, ${nice(r.can_do_on)}.` : 'Not yet checked they can do it.'}</div>
        </div>
        {canEdit && (
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start' }}>
            {!r.can_do_on && !open && state && <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>I've checked they can do it</button>}
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Mark "${r.label}" as a mistake? It stays in the history.`)) onAct({ action: 'cancel', id: r.id }); }}>Mark as a mistake</button>
          </div>
        )}
      </div>
      {open && (
        <div style={{ marginTop: '0.75rem' }}>
          <div className="field" style={{ maxWidth: '14rem' }}><label className="label" htmlFor={`cd-${r.id}`}>Date you checked</label>
            <input id={`cd-${r.id}`} className="input" type="date" min={r.completed_on} max={today()} value={on} onChange={e => setOn(e.target.value)} /></div>
          <label style={{ ...small, display: 'flex', gap: '0.5rem', margin: '0.5rem 0', cursor: 'pointer' }}>
            <input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> I checked this myself, not on someone else's word.</label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="btn btn-primary btn-sm" disabled={busy || !sure} onClick={async () => { if (await onAct({ action: 'can_do', id: r.id, can_do_on: on, confirm: sure })) setOpen(false); }}>Sign</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Leaver({ d, busy, onAct }) {
  const [on, setOn] = useState(d.left_on || '');
  return (
    <div className="card" style={{ padding: '1rem', marginTop: '0.75rem' }}>
      <div style={{ fontWeight: 700 }}>No longer active</div>
      <div style={small}>{d.left_on ? `Left ${nice(d.left_on)}.` : 'No leaving date yet.'} Training records are kept for {d.keep_years} years after they leave.</div>
      {d.can_edit && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end', marginTop: '0.5rem' }}>
          <div className="field"><label className="label" htmlFor="tr-left">Date they left</label>
            <input id="tr-left" className="input" type="date" max={today()} value={on} onChange={e => setOn(e.target.value)} /></div>
          <button className="btn btn-ghost btn-sm" disabled={busy || !on || on === d.left_on} onClick={() => onAct({ action: 'left', left_on: on })}>Save date</button>
          {d.can_clear && <button className="btn btn-ghost btn-sm" style={{ color: RED }} disabled={busy}
            onClick={() => { if (window.confirm(`Delete all of ${d.name}'s training records for good? This can't be undone.`)) onAct({ action: 'clear', confirm: true }); }}>Delete their training records</button>}
        </div>
      )}
    </div>
  );
}

// ── An officer's own list ───────────────────────────────────────────────────
function useMine() {
  const [r, setR] = useState(null);
  useEffect(() => { let on = true; api.training.mine().then(x => { if (on) setR(x); }).catch(() => { if (on) setR({ failed: true }); }); return () => { on = false; }; }, []);
  return r;
}

export function MyTraining() {
  const r = useMine();
  if (!r) return <Spinner />;
  const line = { fontSize: '0.8125rem', color: '#4b5563', lineHeight: 1.5 };
  return (
    <div>
      <h2 style={{ fontSize: '1.125rem', fontWeight: 700, color: '#111827', margin: '0 0 0.5rem' }}>My training</h2>
      {r.privacy && <p style={{ ...line, margin: '0 0 1rem' }}>{r.privacy}</p>}
      {r.failed ? <Problem text="Could not load your training. Please try again." />
        : !r.enabled || !r.data.length ? <p style={line}>Nothing recorded yet.</p>
        : r.data.map(c => (
          <div key={c.id} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '0.875rem', marginBottom: '0.625rem' }}>
            <div style={{ fontWeight: 700, color: '#111827' }}>{c.label} {LOOK[c.state] ? <Tag state={c.state} /> : <span style={{ ...line, fontWeight: 400 }}>(older)</span>}</div>
            <div style={line}>Passed {nice(c.completed_on)}. {c.ends_on ? `Ends ${nice(c.ends_on)}.` : 'No end date.'}</div>
            <div style={line}>Trained by {c.provider}. Checked by {c.seen_by_name}.</div>
            {c.can_do_on && <div style={{ ...line, color: GREEN, fontWeight: 600 }}>✓ Checked you can do it by {c.can_do_by_name}, {nice(c.can_do_on)}.</div>}
          </div>
        ))}
      {r.enabled && <p style={{ ...line, color: '#6b7280', marginTop: '1rem' }}>Something wrong or missing? Tell your manager.</p>}
    </div>
  );
}

export function TrainingPrivacy({ style, titleStyle }) {
  const r = useMine();
  if (!r?.privacy) return null;
  return <div style={style}><div style={titleStyle}>Your training record</div><div style={{ fontSize: '0.8125rem', color: '#4b5563', lineHeight: 1.5 }}>{r.privacy}</div></div>;
}

// The same words in the box officers accept the first time they sign in
export function TrainingPrivacyLine() {
  const r = useMine();
  if (!r?.privacy) return null;
  return <p style={{ margin: '0 0 0.5rem' }}><strong style={{ color: 'rgba(255,255,255,0.7)' }}>Training</strong> — {r.privacy}</p>;
}
