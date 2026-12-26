import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api';

// Training records: the managers' grid, one person's record, and an officer's own list.
// The course list and the wording come from the server (lib/training.js).

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const nice = d => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const stamp = d => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const RED = '#dc2626', AMBER = '#b45309', GREEN = '#15803d', GREY = '#6b7280';
const RED_BACK = 'rgba(220,38,38,0.10)', AMBER_BACK = 'rgba(245,158,11,0.16)', GREEN_BACK = 'rgba(22,163,74,0.10)';
const LOOK = {
  ok:       { colour: GREEN, back: GREEN_BACK, text: 'In date' },
  soon:     { colour: AMBER, back: AMBER_BACK, text: 'Ends soon' },
  unsigned: { colour: AMBER, back: AMBER_BACK, text: 'Officer to sign' },
  started:  { colour: AMBER, back: AMBER_BACK, text: 'Started' },
  redo:     { colour: RED,   back: RED_BACK,   text: 'Needs doing again' },
  ended:    { colour: RED,   back: RED_BACK,   text: 'Ended' },
  missing:  { colour: RED,   back: RED_BACK,   text: 'Missing' },
  none:     { colour: GREY,  back: 'transparent', text: 'Not held' },
};
const siteText = s => (s.state === 'ok' ? 'Done' : LOOK[s.state].text);

// Licence qualifications: gaps in our papers and jobs to do before the renewal, never "can't work".
const LICENCE_LOOK = { ok: [GREEN, GREEN_BACK], renew: [AMBER, AMBER_BACK], lapsed: [AMBER, AMBER_BACK], nofile: [GREY, 'rgba(107,114,128,0.10)'], before: [GREY, 'transparent'] };
function licenceText(x, ends) {
  if (!x) return null;
  if (x.state === 'nofile') return 'Not on file';
  if (x.state === 'lapsed') return `Ended ${nice(x.ends_on)}. Needed before the next renewal`;
  if (x.state === 'renew') return `Needed now, to renew by ${nice(ends)}`;
  if (x.state === 'before') return ends ? `Needed before ${nice(ends)}` : 'Needed before the licence ends';
  return x.ends_on ? `Ends ${nice(x.ends_on)}` : `Passed ${nice(x.on)}`;
}
const Licence = ({ x, ends }) => x
  ? <span style={{ display: 'inline-block', padding: '0.125rem 0.5rem', borderRadius: '4px', fontWeight: 600, fontSize: '0.8125rem', color: LICENCE_LOOK[x.state][0], background: LICENCE_LOOK[x.state][1] }}>{licenceText(x, ends)}</span>
  : <span style={{ color: GREY, fontSize: '0.8125rem' }}>Not needed</span>;
const LICENCE_NOTE = 'Needed for the SIA licence. "Not on file" means we don\'t hold a copy, not that they can\'t work. First aid must have 12 months left when a licence or refresher course starts.';
const LicenceNote = () => <>{LICENCE_NOTE} A refresher counts for one renewal: that is our reading, so check with <a href="https://www.gov.uk/guidance/renew-your-sia-licence" target="_blank" rel="noreferrer" style={{ color: 'var(--blue)' }}>the SIA page</a> before booking a course.</>;

const small = { fontSize: '0.8125rem', color: 'var(--text-2)' };
const Tag = ({ state, text }) => <span style={{ fontSize: '0.75rem', fontWeight: 700, padding: '0.125rem 0.5rem', borderRadius: '4px', whiteSpace: 'nowrap', color: LOOK[state].colour, background: LOOK[state].back }}>{text || LOOK[state].text}</span>;
const Spinner = () => <div style={{ display: 'flex', justifyContent: 'center', padding: '2rem' }}><div className="spinner" /></div>;
const Off = () => <div className="empty-state"><p>Training records are not switched on yet.</p></div>;
const Problem = ({ text }) => <div role="alert" style={{ color: RED, fontSize: '0.875rem', fontWeight: 600, margin: '0.5rem 0' }}>{text}</div>;

// ── Managers' grid ──────────────────────────────────────────────────────────
const cell = { padding: '0.375rem 0.5rem', borderBottom: '1px solid var(--border)', textAlign: 'center', fontSize: '0.75rem', verticalAlign: 'middle' };
const firstCell = { ...cell, position: 'sticky', left: 0, background: 'var(--surface)', textAlign: 'left', minWidth: '9rem', zIndex: 1 };
const headCell = { ...cell, minWidth: '6.5rem', verticalAlign: 'bottom' };
const Under = ({ children }) => <div style={{ fontWeight: 400, fontSize: '0.6875rem' }}>{children}</div>;

const Table = ({ head, empty, children }) => (
  <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
    <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%' }}>
      <thead><tr><th scope="col" style={firstCell}>Name</th>{head}</tr></thead>
      <tbody>{children}</tbody>
    </table>
    {empty && <div className="empty-state"><p>{empty}</p></div>}
  </div>
);

const VIEWS = [
  { key: 'training', label: 'Training', needs: p => p.courses.some(c => ['missing', 'ended', 'soon', 'unsigned'].includes(c.state)) },
  { key: 'sites', label: 'Site inductions', needs: p => p.sites.some(s => s.state !== 'ok') },
  { key: 'licence', label: 'SIA licence', needs: p => p.licences.some(l => l.ended || [l.qualification, l.first_aid, l.refresher].some(x => x && ['nofile', 'lapsed', 'renew'].includes(x.state))) },
];

export function TrainingScreen() {
  const [grid, setGrid] = useState(null);
  const [error, setError] = useState('');
  const [person, setPerson] = useState(null);
  const [only, setOnly] = useState(false);
  const [view, setView] = useState('training');
  const load = useCallback(() => { api.training.list().then(r => { setGrid(r); setError(''); }).catch(() => setError('Could not load the training records. Please try again.')); }, []);
  useEffect(load, [load]);

  if (person) return (
    <div>
      <div className="topbar"><div className="topbar-title">Training Records</div></div>
      <div className="page-content">
        <button className="btn btn-ghost btn-sm" style={{ marginBottom: '1rem' }} onClick={() => { setPerson(null); load(); }}>Back to everyone</button>
        <TrainingRecord userId={person} showName />
      </div>
    </div>
  );

  const people = grid?.data || [];
  const now = VIEWS.find(v => v.key === view);
  const shown = only ? people.filter(now.needs) : people;
  const name = p => (
    <th scope="row" style={firstCell}>
      <button onClick={() => setPerson(p.user_id)} style={{ background: 'none', border: 'none', padding: '0.25rem 0', font: 'inherit', fontWeight: 700, color: 'var(--blue)', cursor: 'pointer', textAlign: 'left' }}>{p.name}</button>
    </th>
  );
  const empty = shown.length ? null : only ? 'Nobody needs anything.' : 'No active officers.';

  return (
    <div>
      <div className="topbar"><div className="topbar-title">Training Records</div></div>
      <div className="page-content">
        {error ? <Problem text={error} /> : !grid ? <Spinner /> : !grid.enabled ? <Off /> : (
          <>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.75rem' }}>
              {VIEWS.map(v => <button key={v.key} aria-pressed={view === v.key} className={`btn btn-sm ${view === v.key ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setView(v.key)}>{v.label}</button>)}
              <label style={{ ...small, display: 'flex', gap: '0.375rem', alignItems: 'center', cursor: 'pointer', marginLeft: '0.5rem' }}>
                <input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> Only people who need something ({people.filter(now.needs).length})
              </label>
            </div>
            <div style={{ ...small, marginBottom: '0.75rem' }}>
              Press a name to open their record.{' '}
              {view === 'training' && 'A tick means a manager has checked they can do it.'}
              {view === 'sites' && `Shows the sites each person works at. Our own rule: do it again after ${grid.away_months} months away, or when a manager says so.`}
              {view === 'licence' && <LicenceNote />}
            </div>

            {view === 'training' && (
              <Table empty={empty} head={grid.courses.map(c => <th scope="col" key={c.key} title={c.label} style={headCell}>{c.short}<Under><span style={{ color: 'var(--text-3)' }}>{c.rule}</span></Under></th>)}>
                {shown.map(p => <tr key={p.user_id}>{name(p)}{p.courses.map(c => (
                  <td key={c.course} style={{ ...cell, background: LOOK[c.state].back, color: LOOK[c.state].colour, fontWeight: 600 }}>
                    {c.state !== 'none' && <>
                      {LOOK[c.state].text}{c.can_do && <span title="Checked they can do it" aria-label="Checked they can do it"> ✓</span>}
                      {c.completed_on && c.state !== 'unsigned' && <Under>{c.ends_on ? (c.state === 'ended' ? '' : 'Ends ') + nice(c.ends_on) : `${grid.courses.find(x => x.key === c.course)?.both ? 'Done' : 'Passed'} ${nice(c.completed_on)}`}</Under>}
                    </>}
                  </td>
                ))}</tr>)}
              </Table>
            )}

            {view === 'sites' && (
              <Table empty={empty} head={grid.sites.map(s => <th scope="col" key={s.id} style={headCell}>{s.name}{s.waiting.map(w => <Under key={w}><span style={{ color: AMBER }}>{w}</span></Under>)}</th>)}>
                {shown.map(p => <tr key={p.user_id}>{name(p)}{grid.sites.map(s => {
                  const c = p.sites.find(x => x.site_id === s.id);
                  return <td key={s.id} style={{ ...cell, ...(c ? { background: LOOK[c.state].back, color: LOOK[c.state].colour, fontWeight: 600 } : {}) }}>
                    {c && <>{siteText(c)}{c.completed_on && <Under>{nice(c.completed_on)}</Under>}</>}
                  </td>;
                })}</tr>)}
              </Table>
            )}

            {view === 'licence' && (
              <Table empty={empty} head={['Licence', 'Qualification', 'First aid', 'Refresher'].map(h => <th scope="col" key={h} style={{ ...headCell, textAlign: 'left' }}>{h}</th>)}>
                {shown.flatMap(p => (p.licences.length ? p.licences : [null]).map((l, i) => (
                  <tr key={p.user_id + i}>{name(p)}
                    {!l ? <td colSpan={4} style={{ ...cell, textAlign: 'left', color: GREY }}>No licence type in DOB Live yet</td> : <>
                      <td style={{ ...cell, textAlign: 'left' }}><b>{l.type}</b><Under><span style={{ color: l.ended ? RED : 'inherit' }}>{l.ends_on ? `${l.ended ? 'Ended' : 'Ends'} ${nice(l.ends_on)}` : 'End date not in DOB Live'}</span></Under></td>
                      {['qualification', 'first_aid', 'refresher'].map(k => <td key={k} style={{ ...cell, textAlign: 'left' }}><Licence x={l[k]} ends={l.ends_on} /></td>)}
                    </>}
                  </tr>
                )))}
              </Table>
            )}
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
  const add = (group, start = {}) => { setError(''); setAdding({ group, ...start }); };
  const form = group => adding?.group === group && (
    <>
      {error && <Problem text={error} />}
      <AddCourse key={(adding.course || '') + (adding.site_id || '')} d={d} group={group} start={adding} busy={busy} onCancel={() => { setAdding(null); setError(''); }}
        onSave={async x => { if (await act({ action: 'add', ...x })) setAdding(null); }} />
    </>
  );
  const heading = (text, group, button) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', margin: '1.5rem 0 0.75rem' }}>
      <div style={{ fontWeight: 700, fontSize: '1rem' }}>{text}</div>
      {d.can_edit && !adding && <button className="btn btn-primary btn-sm" onClick={() => add(group)}>{button}</button>}
    </div>
  );
  const list = (group, stateOf) => live.filter(r => r.group === group).map(r => <Course key={r.id} r={r} state={stateOf(r)} canEdit={d.can_edit} busy={busy} onAct={act} />);
  const newestState = (rows, r) => rows.find(s => s.record_id === r.id)?.state || null;

  return (
    <section style={{ marginBottom: '2rem' }} aria-label="Training record">
      {showName && <div style={{ fontWeight: 700, fontSize: '1.25rem' }}>{d.name}</div>}
      {d.own_file && <div style={small}>This is your own record. Another manager must add to it.</div>}
      {error && !adding && <Problem text={error} />}

      {heading('Training', 'training', 'Add training')}
      {form('training')}
      {missing.length > 0 && (
        <div className="card" style={{ padding: '1rem', marginBottom: '0.75rem', borderLeft: `3px solid ${RED}` }}>
          <div style={{ fontWeight: 700, color: RED, marginBottom: '0.25rem' }}>Missing</div>
          {missing.map(c => (
            <div key={c.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center', padding: '0.25rem 0' }}>
              <span style={{ fontSize: '0.875rem' }}>{c.label} <span style={{ color: 'var(--text-3)', fontSize: '0.75rem' }}>({c.rule}{c.both ? ', both sign' : ''})</span></span>
              {d.can_edit && <button className="btn btn-ghost btn-sm" aria-label={`Add ${c.label}`} onClick={() => add('training', { course: c.key })}>Add</button>}
            </div>
          ))}
        </div>
      )}
      {list('training', r => newestState(d.standing, r))}

      {heading('Site inductions', 'site', 'Start a site induction')}
      {form('site')}
      {d.site_standing.filter(s => ['missing', 'redo'].includes(s.state)).map(s => (
        <div key={s.site_id} className="card" style={{ padding: '1rem', marginBottom: '0.75rem', borderLeft: `3px solid ${RED}`, display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center' }}>
          <div><b>{s.site}</b> <Tag state={s.state} />
            {s.away && <div style={small}>Away from this site for more than {d.away_months} months.</div>}
            {s.waiting.map(w => <div key={w} style={{ ...small, color: AMBER, fontWeight: 600 }}>{w}. You can start it, but not finish it.</div>)}</div>
          {d.can_edit && <button className="btn btn-ghost btn-sm" aria-label={`Start ${s.site}`} onClick={() => add('site', { course: 'site_induction', site_id: s.site_id })}>Start</button>}
        </div>
      ))}
      {!d.site_standing.length && <div style={small}>Not booked at any site.</div>}
      {list('site', r => newestState(d.site_standing, r))}

      {heading('SIA licence qualifications', 'licence', 'Add a qualification')}
      <div style={{ ...small, marginBottom: '0.75rem' }}><LicenceNote /></div>
      {form('licence')}
      {d.licences.map(l => (
        <div key={l.type} className="card" style={{ padding: '1rem', marginBottom: '0.75rem' }}>
          <div><b>{l.type}</b> <span style={{ ...small, color: l.ended ? RED : 'var(--text-2)' }}>{l.ends_on ? `${l.ended ? 'ended' : 'ends'} ${nice(l.ends_on)}` : 'end date not in DOB Live'}</span></div>
          {[['qualification', 'Qualification'], ['first_aid', l.type === 'Close protection' ? 'First aid, level 3' : 'First aid'], ['refresher', 'Refresher, to renew']].map(([k, text]) => l[k] && (
            <div key={k} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', padding: '0.25rem 0' }}><span style={{ fontSize: '0.875rem', minWidth: '10rem' }}>{text}</span><Licence x={l[k]} ends={l.ends_on} /></div>
          ))}
        </div>
      ))}
      {!d.licences.length && <div style={small}>No licence type in DOB Live yet.</div>}
      {list('licence', () => 'held')}

      <div style={{ height: '1rem' }} />
      {wrong.length > 0 && (
        <details style={{ marginBottom: '0.5rem' }}><summary style={{ ...small, cursor: 'pointer' }}>Marked as a mistake ({wrong.length})</summary>
          {wrong.map(r => <div key={r.id} style={{ ...small, padding: '0.25rem 0' }}><s>{r.label}, {nice(r.completed_on)}</s>. Marked by {r.cancelled_by_name}, {stamp(r.cancelled_at)}.</div>)}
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

const Lines = ({ lines }) => <ul style={{ margin: '0.5rem 0', paddingLeft: '1.25rem', fontSize: '0.875rem', lineHeight: 1.6 }}>{lines.map(l => <li key={l} style={{ listStyle: 'disc' }}>{l}</li>)}</ul>;

function AddCourse({ d, group, start, busy, onSave, onCancel }) {
  const courses = d.courses.filter(c => c.group === group);
  const [f, setF] = useState({ course: start.course || (group === 'site' ? 'site_induction' : ''), site_id: start.site_id || '', completed_on: '', provider: '', ends_on: '' });
  const [sure, setSure] = useState(false);
  const set = k => e => { setF({ ...f, [k]: e.target.value }); if (k === 'course' || k === 'site_id') setSure(false); };
  const c = courses.find(x => x.key === f.course), site = d.sites.find(x => x.id === f.site_id);
  return (
    <form className="card" style={{ padding: '1rem', marginBottom: '0.75rem' }} onSubmit={e => { e.preventDefault(); onSave({ ...f, ends_on: f.ends_on || null, confirm: sure }); }}>
      <div style={{ ...small, marginBottom: '0.75rem' }}>
        {c?.both ? 'You sign now, dated today. Then they sign on their own phone, in the Training tab of their HR page.'
          : 'Only add it once you have seen the certificate or were there. Passes only: no scores, certificate numbers or health details. Keep the certificate in their Dropbox folder.'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.75rem', alignItems: 'start' }}>
        {group === 'site'
          ? <div className="field"><label className="label" htmlFor="tr-site">Site</label>
              <select id="tr-site" className="input" required value={f.site_id} onChange={set('site_id')}>
                <option value="">Choose...</option>
                {d.sites.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
          : <div className="field"><label className="label" htmlFor="tr-course">Course</label>
              <select id="tr-course" className="input" required value={f.course} onChange={set('course')}>
                <option value="">Choose...</option>
                {courses.map(x => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select></div>}
        {!c?.both && <div className="field"><label className="label" htmlFor="tr-on">Date they passed</label>
          <input id="tr-on" className="input" type="date" required max={today()} value={f.completed_on} onChange={set('completed_on')} /></div>}
        <div className="field"><label className="label" htmlFor="tr-by">{group === 'site' ? 'Who showed them round' : 'Who trained them'}</label>
          <input id="tr-by" className="input" required maxLength={80} value={f.provider} onChange={set('provider')} /></div>
        {!c?.both && <div className="field"><label className="label" htmlFor="tr-end">End date, if the certificate has one</label>
          <input id="tr-end" className="input" type="date" min={f.completed_on || undefined} value={f.ends_on} onChange={set('ends_on')} />
          {c?.months && <div style={{ fontSize: '0.75rem', color: 'var(--text-3)', marginTop: '0.25rem' }}>Left empty, it ends after {c.months} months.</div>}</div>}
      </div>
      {site && <><Lines lines={site.lines} />{site.waiting.map(w => <div key={w} style={{ ...small, color: AMBER, fontWeight: 600 }}>{w} for {site.name}. That line is left out for now, and the induction can't be finished until it is there.</div>)}</>}
      {c?.both && <label style={{ ...small, display: 'flex', gap: '0.5rem', margin: '0.75rem 0', cursor: 'pointer' }}>
        <input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> {group === 'site' ? 'They have been shown all of this today.' : 'They have done this training, and I have checked it.'}</label>}
      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
        <button className="btn btn-primary btn-sm" disabled={busy || (c?.both && !sure)}>{busy ? 'Saving...' : c?.both ? 'Sign' : 'Save'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// state is null for an older record, and "held" for a licence qualification
function Course({ r, state, canEdit, busy, onAct }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(today());
  const [sure, setSure] = useState(false);
  const site = r.course === 'site_induction';
  const canSign = canEdit && state && state !== 'held' && !r.can_do_on && !r.redo_at && !r.waiting_for_officer && (!site || r.last_lines);
  const green = { ...small, fontWeight: 600, color: GREEN };
  return (
    <div className="card" style={{ padding: '1rem', marginBottom: '0.75rem', opacity: state ? 1 : 0.7 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 16rem' }}>
          <div style={{ fontWeight: 700 }}>{r.label} {state === 'held' ? null : !state ? <span style={{ ...small, fontWeight: 400 }}>(older)</span> : site && state === 'ok' ? <Tag state="ok" text="Done" /> : <Tag state={state} />}</div>
          {r.needs_trainee
            ? <>
              <div style={small}>{site ? 'Shown round' : 'Trained'} by {r.provider}. Manager signed: {r.seen_by_name}, {nice(r.completed_on)}.</div>
              <div style={r.trainee_signed_at ? green : { ...small, fontWeight: 600, color: AMBER }}>{r.trainee_signed_at ? `✓ Officer signed, ${stamp(r.trainee_signed_at)}.` : 'Waiting for the officer to sign.'}</div>
            </>
            : <>
              <div style={small}>Passed {nice(r.completed_on)}. {r.ends_on ? `Ends ${nice(r.ends_on)}.` : 'No end date.'} Trained by {r.provider}.</div>
              <div style={small}>Checked by {r.seen_by_name}, {nice(r.seen_at)}.</div>
            </>}
          {r.can_do_on && <div style={green}>✓ {site ? 'Ready to work there alone, manager signed' : 'Checked they can do it'}: {r.can_do_by_name}, {nice(r.can_do_on)}.</div>}
          {site && r.can_do_on && <div style={r.trainee_last_signed_at ? green : { ...small, fontWeight: 600, color: AMBER }}>{r.trainee_last_signed_at ? `✓ Officer signed the last step, ${stamp(r.trainee_last_signed_at)}.` : 'Waiting for the officer to sign the last step.'}</div>}
          {site && state === 'started' && !r.last_lines && <div style={small}>The last step is signed on a later day, once they are ready to work there alone{r.site_waiting?.length ? `. ${r.site_waiting.join('. ')}` : ''}.</div>}
          {r.redo_at && <div style={{ ...small, fontWeight: 600, color: RED }}>Needs doing again: {r.redo_by_name}, {nice(r.redo_at)}.</div>}
          {!site && state && state !== 'held' && !r.can_do_on && !r.waiting_for_officer && <div style={{ ...small, color: 'var(--text-3)' }}>Not yet checked they can do it.</div>}
          {site && <details><summary style={{ ...small, cursor: 'pointer' }}>What was signed</summary><Lines lines={[...r.covered, ...r.covered_last]} /></details>}
        </div>
        {canEdit && (
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
            {canSign && !open && <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>{site ? 'Sign the last step' : 'I\'ve checked they can do it'}</button>}
            {site && state && !r.redo_at && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Mark "${r.label}" as needing doing again?`)) onAct({ action: 'redo', id: r.id }); }}>Needs doing again</button>}
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Mark "${r.label}" as a mistake? It stays in the history.`)) onAct({ action: 'cancel', id: r.id }); }}>Mark as a mistake</button>
          </div>
        )}
      </div>
      {open && canSign && (
        <div style={{ marginTop: '0.75rem' }}>
          {site ? <Lines lines={r.last_lines} />
            : <div className="field" style={{ maxWidth: '14rem' }}><label className="label" htmlFor={`cd-${r.id}`}>Date you checked</label>
              <input id={`cd-${r.id}`} className="input" type="date" min={r.completed_on} max={today()} value={on} onChange={e => setOn(e.target.value)} /></div>}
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
      {d.director && (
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

const line = { fontSize: '0.8125rem', color: '#4b5563', lineHeight: 1.5 };

export function MyTraining() {
  const loaded = useMine();
  const [after, setAfter] = useState(null);
  const r = after || loaded;
  if (!r) return <Spinner />;
  const due = (r.data || []).filter(c => c.to_sign), rest = (r.data || []).filter(c => !c.to_sign);
  return (
    <div>
      <h2 style={{ fontSize: '1.125rem', fontWeight: 700, color: '#111827', margin: '0 0 0.5rem' }}>My training</h2>
      {r.privacy && <p style={{ ...line, margin: '0 0 1rem' }}>{r.privacy}</p>}
      {due.map(c => <SignCard key={c.id + c.to_sign.step} c={c} onSigned={setAfter} />)}
      {r.failed ? <Problem text="Could not load your training. Please try again." />
        : !r.enabled || !r.data.length ? <p style={line}>Nothing recorded yet.</p>
        : rest.map(c => (
          <div key={c.id} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '0.875rem', marginBottom: '0.625rem' }}>
            <div style={{ fontWeight: 700, color: '#111827' }}>{c.label} {c.state === 'held' ? null : c.group === 'site' && c.state === 'ok' ? <Tag state="ok" text="Done" /> : LOOK[c.state] ? <Tag state={c.state} /> : <span style={{ ...line, fontWeight: 400 }}>(older)</span>}</div>
            <div style={line}>{c.needs_trainee ? `Done ${nice(c.completed_on)}.` : `Passed ${nice(c.completed_on)}.`} {c.ends_on ? `Ends ${nice(c.ends_on)}.` : ''}</div>
            <div style={line}>{c.group === 'site' ? 'Shown round' : 'Trained'} by {c.provider}. {c.needs_trainee ? 'Signed' : 'Checked'} by {c.seen_by_name}{c.trainee_signed_at ? ' and you' : ''}.</div>
            {c.group === 'site' && c.state === 'started' && <div style={line}>There is one more step to sign later, once you are ready to work there alone.</div>}
            {c.can_do_on && <div style={{ ...line, color: GREEN, fontWeight: 600 }}>✓ {c.group === 'site' ? 'Ready to work there alone' : 'Checked you can do it'}: {c.can_do_by_name}, {nice(c.can_do_on)}.</div>}
          </div>
        ))}
      {r.enabled && <p style={{ ...line, color: '#6b7280', marginTop: '1rem' }}>Something wrong or missing? Tell your manager.</p>}
    </div>
  );
}

function SignCard({ c, onSigned }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function sign() {
    setBusy(true); setError('');
    try { onSigned(await api.training.sign(c.id, c.to_sign.step)); }
    catch (e) { setError(e.message || 'That did not save. Please try again.'); setBusy(false); }
  }
  return (
    <div style={{ background: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '8px', padding: '0.875rem', marginBottom: '0.75rem' }}>
      <div style={{ fontWeight: 700, color: '#111827' }}>Please sign: {c.label}{c.to_sign.step === 'last' ? ', last step' : ''}</div>
      <div style={line}>{c.group === 'site' ? 'Shown round' : 'Trained'} by {c.provider}. {c.to_sign.step === 'last' ? c.can_do_by_name : c.seen_by_name} has signed.</div>
      {c.to_sign.lines.length > 0 && <><div style={{ ...line, marginTop: '0.5rem', fontWeight: 600 }}>You are signing that you:</div><Lines lines={c.to_sign.lines.map(forYou)} /></>}
      <label style={{ ...line, display: 'flex', gap: '0.5rem', margin: '0.75rem 0', cursor: 'pointer', color: '#111827' }}>
        <input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} /> {c.to_sign.lines.length ? 'This is all true.' : 'I have done this training and I understood it.'}</label>
      <div style={{ ...line, marginBottom: '0.75rem' }}>If any of it is not right, don't sign. Tell your manager.</div>
      {error && <Problem text={error} />}
      <button className="btn btn-primary btn-sm" disabled={!sure || busy} onClick={sign}>{busy ? 'Saving...' : 'Sign'}</button>
    </div>
  );
}
// "Knows the fire alarm" on the manager's screen reads "Know the fire alarm" on the officer's.
const forYou = t => t.replace(/^Shown/, 'Were shown').replace(/^Has /, 'Have ').replace(/^Knows /, 'Know ').replace(/^Was /, 'Were ').replace(' and knows ', ' and know ').replace(' and is ', ' and are ').replace('they must not', 'you must not');

// On the first page of the HR portal, only when something is waiting for them
export function TrainingToSign({ onOpen }) {
  const r = useMine();
  const n = (r?.data || []).filter(c => c.to_sign).length;
  if (!n) return null;
  return (
    <div style={{ background: '#fffbeb', border: '1.5px solid #f59e0b', borderRadius: '10px', padding: '1rem', marginBottom: '1.25rem', display: 'flex', justifyContent: 'space-between', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ fontWeight: 700, color: '#111827' }}>You have {n} training {n === 1 ? 'record' : 'records'} to sign</div>
      <button className="btn btn-primary btn-sm" onClick={onOpen}>Open</button>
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
