import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

// Roster Overview: every site on one page for a week, with who is on each shift and
// which shifts have nobody assigned (gaps). A gap can be filled from here.

const TZ = 'Europe/London';
const DAY_MS = 86400000;
const dayKey = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const hhmm = iso => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const times = s => `${hhmm(s.start_time)} to ${s.end_time ? hhmm(s.end_time) : '?'}`;
const longDay = iso => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
const shiftHours = s => (s.end_time ? Math.max(0, (new Date(s.end_time) - new Date(s.start_time)) / 3600000) : 0);
const officerName = o => (o ? `${o.first_name || ''} ${o.last_name || ''}`.trim() : '');
const isGap = s => !s.officer_id;
const live = s => String(s.status || '').toUpperCase() !== 'CANCELLED';
const overlaps = (a, b) => a.end_time && b.end_time && new Date(a.start_time) < new Date(b.end_time) && new Date(a.end_time) > new Date(b.start_time);
function mondayOf(d) { const r = new Date(d); r.setHours(0, 0, 0, 0); r.setDate(r.getDate() - ((r.getDay() + 6) % 7)); return r; }
const tall = { minHeight: '44px' };

export function RosterOverview({ user }) {
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [shifts, setShifts] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [sites, setSites] = useState([]);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [edit, setEdit] = useState(null);
  const [editOfficer, setEditOfficer] = useState('');
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    setError('');
    try {
      const weekEnd = new Date(weekStart.getTime() + 7 * DAY_MS - 1);
      const now = new Date();
      const [wk, up, st, us] = await Promise.all([
        api.shifts.list({ from: weekStart.toISOString(), to: weekEnd.toISOString() }),
        api.shifts.list({ from: now.toISOString(), to: new Date(now.getTime() + 28 * DAY_MS).toISOString() }),
        api.sites.list(),
        api.users.list().catch(() => ({ data: [] })),
      ]);
      setShifts((wk.data || []).filter(live));
      setUpcoming((up.data || []).filter(live));
      setSites(st.data || []);
      setPeople((us.data || []).filter(u => u.active !== false));
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { setLoading(true); load(); }, [weekStart]);

  function openShift(s) { setEdit(s); setEditOfficer(s.officer_id || ''); setEditError(''); }

  async function saveShift() {
    setSaving(true); setEditError('');
    try {
      await api.shifts.update(edit.id, { officer_id: editOfficer || null });
      setEdit(null);
      await load();
    } catch (e) { setEditError(e.message); }
    finally { setSaving(false); }
  }

  const days = Array.from({ length: 7 }, (_, i) => new Date(weekStart.getTime() + i * DAY_MS + 12 * 3600000));
  const dayKeys = days.map(d => dayKey(d.toISOString()));
  const todayKey = dayKey(new Date().toISOString());

  const siteName = id => sites.find(s => s.id === id)?.name || 'Unknown site';
  const bySite = {};
  shifts.forEach(s => {
    const k = dayKey(s.start_time);
    if (!dayKeys.includes(k)) return;
    if (!bySite[s.site_id]) bySite[s.site_id] = {};
    (bySite[s.site_id][k] = bySite[s.site_id][k] || []).push(s);
  });
  const rows = Object.keys(bySite).map(id => {
    const all = Object.values(bySite[id]).flat();
    return { id, name: siteName(id), cells: bySite[id], gaps: all.filter(isGap).length, total: all.length };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const visibleRows = gapsOnly ? rows.filter(r => r.gaps > 0) : rows;

  const weekShifts = rows.reduce((t, r) => t + r.total, 0);
  const weekGaps = shifts.filter(s => dayKeys.includes(dayKey(s.start_time)) && isGap(s));
  const weekGapHours = weekGaps.reduce((t, s) => t + shiftHours(s), 0);
  const comingGaps = upcoming.filter(isGap).sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

  // Who is already working at the time of the shift being edited
  const busy = new Set();
  if (edit) [...shifts, ...upcoming].forEach(s => { if (s.id !== edit.id && s.officer_id && overlaps(s, edit)) busy.add(s.officer_id); });

  const weekLabel = `${days[0].toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${days[6].toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const tile = (label, value, sub, color) => (
    <div className="card" style={{padding:'1.125rem 1.25rem'}}>
      <div style={{fontSize:'0.875rem',color:'var(--text-2)',fontWeight:600}}>{label}</div>
      <div style={{fontSize:'1.75rem',fontWeight:700,marginTop:'0.25rem',color: color || 'var(--text)'}}>{value}</div>
      <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.25rem'}}>{sub}</div>
    </div>
  );

  return (
    <div>
      <div className="topbar">
        <div className="topbar-title">Roster Overview</div>
        <div style={{display:'flex',gap:'0.5rem',alignItems:'center',flexWrap:'wrap'}}>
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => setWeekStart(new Date(weekStart.getTime() - 7 * DAY_MS))} aria-label="Previous week">←</button>
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => setWeekStart(mondayOf(new Date()))}>This week</button>
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => setWeekStart(new Date(weekStart.getTime() + 7 * DAY_MS))} aria-label="Next week">→</button>
          <span style={{fontSize:'0.9375rem',fontWeight:600,marginLeft:'0.5rem'}}>{weekLabel}</span>
        </div>
      </div>
      <div className="page-content">
        {loading ? <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
        : error ? <div className="alert alert-danger">{error}</div>
        : (
          <div style={{display:'flex',flexDirection:'column',gap:'1.25rem'}}>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(13rem, 1fr))',gap:'1rem'}}>
              {tile('Gaps this week', String(weekGaps.length), weekGaps.length ? `${weekGapHours.toFixed(0)} hours with nobody assigned` : 'Every shift has an officer', weekGaps.length ? 'var(--danger)' : 'var(--success)')}
              {tile('Shifts this week', String(weekShifts), `${weekShifts - weekGaps.length} have an officer`)}
              {tile('Sites with gaps', String(rows.filter(r => r.gaps > 0).length), `Out of ${rows.length} sites working this week`)}
              {tile('Gaps in the next 4 weeks', String(comingGaps.length), comingGaps.length ? `First one is ${longDay(comingGaps[0].start_time)}` : 'Nothing to fill', comingGaps.length ? 'var(--danger)' : 'var(--success)')}
            </div>

            {/* The week, all sites */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)',display:'flex',flexWrap:'wrap',gap:'0.75rem',alignItems:'center',justifyContent:'space-between'}}>
                <div>
                  <div style={{fontSize:'1.0625rem',fontWeight:700}}>All sites, {weekLabel}</div>
                  <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Red means nobody is assigned. Click any shift to change who is on it.</div>
                </div>
                <label style={{display:'inline-flex',alignItems:'center',gap:'0.5rem',fontWeight:600,cursor:'pointer',...tall}}>
                  <input type="checkbox" style={{width:'1.25rem',height:'1.25rem'}} checked={gapsOnly} onChange={e => setGapsOnly(e.target.checked)} /> Show only sites with gaps
                </label>
              </div>
              {visibleRows.length === 0 ? (
                <div style={{padding:'1.5rem',color:'var(--text-2)',fontSize:'0.875rem'}}>{rows.length === 0 ? 'No shifts on the roster for this week.' : 'No gaps this week. Every shift has an officer.'}</div>
              ) : (
                <div style={{overflowX:'auto'}}>
                  <table className="table" style={{margin:0,minWidth:'70rem',tableLayout:'fixed'}}>
                    <thead>
                      <tr>
                        <th style={{width:'11rem',padding:'0.75rem 1rem'}}>Site</th>
                        {days.map((d, i) => (
                          <th key={i} style={{padding:'0.75rem 0.5rem',background: dayKeys[i] === todayKey ? 'var(--blue-light)' : undefined,color: dayKeys[i] === todayKey ? 'var(--blue)' : undefined}}>
                            {d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}{dayKeys[i] === todayKey ? ' (today)' : ''}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map(r => (
                        <tr key={r.id} style={{verticalAlign:'top'}}>
                          <td style={{padding:'0.75rem 1rem'}}>
                            <div style={{fontWeight:700}}>{r.name}</div>
                            <div style={{fontSize:'0.8125rem',fontWeight:700,marginTop:'0.25rem',color: r.gaps ? 'var(--danger)' : 'var(--success)'}}>{r.gaps ? `${r.gaps} ${r.gaps === 1 ? 'gap' : 'gaps'}` : 'All covered'}</div>
                          </td>
                          {dayKeys.map((k, i) => (
                            <td key={k} style={{padding:'0.375rem',background: k === todayKey ? 'rgba(26,82,168,0.04)' : undefined}}>
                              <div style={{display:'flex',flexDirection:'column',gap:'0.375rem'}}>
                                {(r.cells[k] || []).sort((a, b) => new Date(a.start_time) - new Date(b.start_time)).map(s => {
                                  const gap = isGap(s);
                                  return (
                                    <button key={s.id} type="button" onClick={() => openShift(s)}
                                      aria-label={`${r.name}, ${longDay(s.start_time)}, ${times(s)}, ${gap ? 'gap, nobody assigned' : officerName(s.officer)}`}
                                      style={{textAlign:'left',width:'100%',minHeight:'44px',padding:'0.375rem 0.5rem',borderRadius:'6px',cursor:'pointer',font:'inherit',
                                        background: gap ? 'var(--danger-bg)' : 'var(--surface)',
                                        border: gap ? '2px solid var(--danger)' : '1px solid var(--border-strong)'}}>
                                      <div style={{fontSize:'0.8125rem',fontWeight:700,color:'var(--text)'}}>{hhmm(s.start_time)}–{s.end_time ? hhmm(s.end_time) : '?'}</div>
                                      <div style={{fontSize:'0.8125rem',fontWeight: gap ? 700 : 500,color: gap ? 'var(--danger)' : 'var(--text)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{gap ? 'GAP' : officerName(s.officer)}</div>
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Gaps coming up */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)'}}>
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Gaps to fill in the next 4 weeks</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Shifts on the roster with nobody assigned, soonest first.</div>
              </div>
              {comingGaps.length === 0 ? <div style={{padding:'1.25rem',color:'var(--text-2)',fontSize:'0.875rem'}}>No gaps in the next 4 weeks.</div> : (
                <div style={{overflowX:'auto'}}>
                  <table className="table" style={{margin:0,minWidth:'36rem'}}>
                    <thead><tr><th>Day</th><th>Site</th><th>Time</th><th style={{textAlign:'right'}}>Hours</th><th></th></tr></thead>
                    <tbody>
                      {comingGaps.slice(0, 40).map(s => (
                        <tr key={s.id}>
                          <td style={{fontWeight:600}}>{longDay(s.start_time)}</td>
                          <td>{s.site?.name || siteName(s.site_id)}</td>
                          <td>{times(s)}</td>
                          <td style={{textAlign:'right'}}>{shiftHours(s).toFixed(1)}</td>
                          <td style={{textAlign:'right'}}><button type="button" className="btn btn-primary btn-sm" style={tall} onClick={() => openShift(s)}>Assign</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {comingGaps.length > 40 && <div style={{padding:'0.75rem 1.25rem',fontSize:'0.8125rem',color:'var(--text-2)'}}>Showing the first 40 of {comingGaps.length}.</div>}
                </div>
              )}
            </div>
          </div>
        )}

        {edit && (
          <div className="modal-overlay" onClick={() => setEdit(null)}>
            <div className="modal" onClick={e => e.stopPropagation()} style={{maxWidth:'440px'}}>
              <div className="modal-header">
                <div className="modal-title">{isGap(edit) ? 'Fill this gap' : 'Change officer'}</div>
                <button className="modal-close" onClick={() => setEdit(null)} aria-label="Close">×</button>
              </div>
              <div style={{fontWeight:700}}>{edit.site?.name || siteName(edit.site_id)}</div>
              <div style={{fontSize:'0.9375rem',margin:'0.25rem 0 1rem'}}>{longDay(edit.start_time)}, {times(edit)}</div>
              {editError && <div className="alert alert-danger" role="alert" style={{marginBottom:'0.75rem'}}>{editError}</div>}
              <div className="field">
                <label className="label" htmlFor="ro-officer">Officer</label>
                <select id="ro-officer" className="input" style={tall} value={editOfficer} onChange={e => setEditOfficer(e.target.value)}>
                  <option value="">Nobody (leave as a gap)</option>
                  {people.slice().sort((a, b) => officerName(a).localeCompare(officerName(b))).map(p => (
                    <option key={p.id} value={p.id} disabled={busy.has(p.id)}>{officerName(p)}{busy.has(p.id) ? ' (already on a shift then)' : ''}</option>
                  ))}
                </select>
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setEdit(null)}>Cancel</button>
                <button className="btn btn-primary" disabled={saving || editOfficer === (edit.officer_id || '')} onClick={saveShift}>{saving ? 'Saving...' : 'Save'}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
