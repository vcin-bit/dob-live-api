import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';
import { ReadyNote, notReadyLabel, useReadiness } from './ReadyToWork';

// Roster Overview: every site on one page for a month or a week, with who is on each shift
// and which shifts have nobody assigned (gaps). Each officer has their own colour.
// A gap can be filled from here.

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
function firstOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
const plainInitials = o => (o ? `${(o.first_name || '').trim().charAt(0)}${(o.last_name || '').trim().charAt(0)}`.toUpperCase() : '');
// One colour per officer. All are dark enough for white text, and none is red (red means a gap).
// The most different colours come first, so the officers on the roster are easy to tell apart.
const PALETTE = ['#1d4ed8','#a16207','#7c3aed','#047857','#be185d','#334155','#0e7490','#92400e','#86198f','#3f6212','#1e3a8a',
  '#0f766e','#6d28d9','#166534','#9d174d','#155e75','#78350f','#4338ca','#365314','#5b21b6','#134e4a','#0369a1'];
const tall = { minHeight: '44px' };

export function RosterOverview({ user }) {
  const [view, setView] = useState('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [shifts, setShifts] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [sites, setSites] = useState([]);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [edit, setEdit] = useState(null);
  const [editOfficer, setEditOfficer] = useState('');
  const readiness = useReadiness(edit?.id);
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);

  // The period on screen: a calendar month, or a Monday-to-Sunday week
  const periodStart = view === 'week' ? mondayOf(anchor) : firstOfMonth(anchor);
  const periodEnd = view === 'week' ? new Date(periodStart.getTime() + 7 * DAY_MS) : new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 1);
  const dayCount = Math.round((periodEnd - periodStart) / DAY_MS);
  const period = view === 'week' ? 'week' : 'month';

  async function load() {
    setError('');
    try {
      const now = new Date();
      const [wk, up, st, us] = await Promise.all([
        api.shifts.list({ from: periodStart.toISOString(), to: new Date(periodEnd.getTime() - 1).toISOString() }),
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
  useEffect(() => { setLoading(true); load(); }, [periodStart.getTime(), view]);

  function move(dir) {
    const d = new Date(anchor);
    if (view === 'week') d.setDate(d.getDate() + dir * 7); else d.setMonth(d.getMonth() + dir, 1);
    setAnchor(d);
  }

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

  const days = Array.from({ length: dayCount }, (_, i) => new Date(periodStart.getFullYear(), periodStart.getMonth(), periodStart.getDate() + i, 12));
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

  const weekLabel = view === 'week'
    ? `${days[0].toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${days[6].toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
    : periodStart.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  // A colour for each person. Officers who are on the roster get the first, most different
  // colours; the order is fixed by the officer, so someone keeps their colour from month to month
  // unless the team on the roster changes.
  const rostered = new Set([...shifts, ...upcoming].map(s => s.officer_id).filter(Boolean));
  const colourOf = {};
  [...rostered].sort().forEach((id, i) => { colourOf[id] = PALETTE[i % PALETTE.length]; });
  const colour = id => colourOf[id] || '#334155';

  // Initials for the small month boxes. Two officers with the same initials get a third letter.
  const initialsOf = {};
  const seen = {};
  [...shifts, ...upcoming].forEach(s => { if (s.officer_id && s.officer && !seen[s.officer_id]) seen[s.officer_id] = s.officer; });
  const counts = {};
  Object.values(seen).forEach(o => { const k = plainInitials(o); counts[k] = (counts[k] || 0) + 1; });
  Object.entries(seen).forEach(([id, o]) => {
    const k = plainInitials(o);
    initialsOf[id] = counts[k] > 1 ? `${k}${(o.last_name || '').trim().charAt(1).toLowerCase()}` : k;
  });
  const initials = (o, id) => initialsOf[id] || plainInitials(o);

  // Who is working in this period, with their shifts and hours, for the key
  const tally = {};
  shifts.forEach(s => {
    if (!s.officer_id || !dayKeys.includes(dayKey(s.start_time))) return;
    const t = tally[s.officer_id] = tally[s.officer_id] || { id: s.officer_id, officer: s.officer, shifts: 0, hours: 0 };
    t.shifts += 1; t.hours += shiftHours(s);
  });
  const key = Object.values(tally).sort((a, b) => b.hours - a.hours);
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
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => move(-1)} aria-label={`Previous ${period}`}>←</button>
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => setAnchor(new Date())}>This {period}</button>
          <button className="btn btn-ghost btn-sm" style={tall} onClick={() => move(1)} aria-label={`Next ${period}`}>→</button>
          <span style={{fontSize:'0.9375rem',fontWeight:600,marginLeft:'0.5rem'}}>{weekLabel}</span>
          <div style={{display:'flex',gap:'2px',background:'var(--surface-2)',borderRadius:'6px',padding:'2px',marginLeft:'0.5rem'}}>
            {[['month','Month'],['week','Week']].map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} aria-pressed={view === k}
                style={{minHeight:'40px',padding:'0 0.875rem',borderRadius:'4px',border:'none',cursor:'pointer',fontSize:'0.875rem',fontWeight:600,
                  background: view === k ? 'var(--blue)' : 'transparent', color: view === k ? '#fff' : 'var(--text-2)'}}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="page-content">
        {loading ? <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
        : error ? <div className="alert alert-danger">{error}</div>
        : (
          <div style={{display:'flex',flexDirection:'column',gap:'1.25rem'}}>
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(13rem, 1fr))',gap:'1rem'}}>
              {tile(`Gaps this ${period}`, String(weekGaps.length), weekGaps.length ? `${weekGapHours.toFixed(0)} hours with nobody assigned` : 'Every shift has an officer', weekGaps.length ? 'var(--danger)' : 'var(--success)')}
              {tile(`Shifts this ${period}`, String(weekShifts), `${weekShifts - weekGaps.length} have an officer`)}
              {tile('Sites with gaps', String(rows.filter(r => r.gaps > 0).length), `Out of ${rows.length} sites working this ${period}`)}
              {tile('Gaps in the next 4 weeks', String(comingGaps.length), comingGaps.length ? `First one is ${longDay(comingGaps[0].start_time)}` : 'Nothing to fill', comingGaps.length ? 'var(--danger)' : 'var(--success)')}
            </div>

            {/* The week, all sites */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)',display:'flex',flexWrap:'wrap',gap:'0.75rem',alignItems:'center',justifyContent:'space-between'}}>
                <div>
                  <div style={{fontSize:'1.0625rem',fontWeight:700}}>All sites, {weekLabel}</div>
                  <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Each officer has their own colour. Red means nobody is assigned. Click any shift to change who is on it.</div>
                </div>
                <label style={{display:'inline-flex',alignItems:'center',gap:'0.5rem',fontWeight:600,cursor:'pointer',...tall}}>
                  <input type="checkbox" style={{width:'1.25rem',height:'1.25rem'}} checked={gapsOnly} onChange={e => setGapsOnly(e.target.checked)} /> Show only sites with gaps
                </label>
              </div>
              {visibleRows.length === 0 ? (
                <div style={{padding:'1.5rem',color:'var(--text-2)',fontSize:'0.875rem'}}>{rows.length === 0 ? `No shifts on the roster for this ${period}.` : `No gaps this ${period}. Every shift has an officer.`}</div>
              ) : (
                <div style={{overflowX:'auto'}}>
                  <table className="table" style={{margin:0,minWidth: view === 'week' ? '70rem' : `${11 + dayCount * 3.5}rem`,tableLayout:'fixed'}}>
                    <thead>
                      <tr>
                        <th style={{width:'11rem',padding:'0.75rem 1rem',position:'sticky',left:0,zIndex:2,background:'var(--surface-2)'}}>Site</th>
                        {days.map((d, i) => {
                          const today = dayKeys[i] === todayKey;
                          const weekend = d.getDay() === 0 || d.getDay() === 6;
                          return (
                            <th key={i} style={{padding: view === 'week' ? '0.75rem 0.5rem' : '0.5rem 0.125rem',textAlign: view === 'week' ? 'left' : 'center',
                              background: today ? 'var(--blue-light)' : weekend ? '#e2e8f0' : undefined,color: today ? 'var(--blue)' : undefined}}>
                              {view === 'week'
                                ? <>{d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}{today ? ' (today)' : ''}</>
                                : <><div>{d.toLocaleDateString('en-GB', { weekday: 'short' })}</div><div style={{fontSize:'0.9375rem',color: today ? 'var(--blue)' : 'var(--text)'}}>{d.getDate()}</div></>}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map(r => (
                        <tr key={r.id} style={{verticalAlign:'top'}}>
                          <td style={{padding:'0.75rem 1rem',position:'sticky',left:0,zIndex:1,background:'var(--surface)',borderRight:'1px solid var(--border)'}}>
                            <div style={{fontWeight:700}}>{r.name}</div>
                            <div style={{fontSize:'0.8125rem',fontWeight:700,marginTop:'0.25rem',color: r.gaps ? 'var(--danger)' : 'var(--success)'}}>{r.gaps ? `${r.gaps} ${r.gaps === 1 ? 'gap' : 'gaps'}` : 'All covered'}</div>
                          </td>
                          {dayKeys.map((k, i) => {
                            const weekend = days[i].getDay() === 0 || days[i].getDay() === 6;
                            return (
                            <td key={k} style={{padding: view === 'week' ? '0.375rem' : '0.1875rem',background: k === todayKey ? 'rgba(26,82,168,0.06)' : weekend ? 'rgba(100,116,139,0.07)' : undefined}}>
                              <div style={{display:'flex',flexDirection:'column',gap: view === 'week' ? '0.375rem' : '0.1875rem'}}>
                                {(r.cells[k] || []).sort((a, b) => new Date(a.start_time) - new Date(b.start_time)).map(s => {
                                  const gap = isGap(s);
                                  const label = `${r.name}, ${longDay(s.start_time)}, ${times(s)}, ${gap ? 'gap, nobody assigned' : officerName(s.officer)}`;
                                  if (view === 'month') return (
                                    <button key={s.id} type="button" onClick={() => openShift(s)} aria-label={label} title={`${times(s)}: ${gap ? 'GAP, nobody assigned' : officerName(s.officer)}`}
                                      style={{width:'100%',minHeight:'44px',padding:'0.125rem 0',borderRadius:'5px',cursor:'pointer',font:'inherit',textAlign:'center',lineHeight:1.2,
                                        background: gap ? 'var(--danger-bg)' : colour(s.officer_id), color: gap ? 'var(--danger)' : '#fff',
                                        border: gap ? '2px solid var(--danger)' : '1px solid transparent'}}>
                                      <div style={{fontSize:'0.8125rem',fontWeight:700}}>{gap ? 'GAP' : initials(s.officer, s.officer_id)}</div>
                                      <div style={{fontSize:'0.6875rem',fontWeight:600}}>{hhmm(s.start_time)}</div>
                                    </button>
                                  );
                                  return (
                                    <button key={s.id} type="button" onClick={() => openShift(s)} aria-label={label}
                                      style={{textAlign:'left',width:'100%',minHeight:'44px',padding:'0.375rem 0.5rem',borderRadius:'6px',cursor:'pointer',font:'inherit',
                                        background: gap ? 'var(--danger-bg)' : colour(s.officer_id), color: gap ? 'var(--danger)' : '#fff',
                                        border: gap ? '2px solid var(--danger)' : '1px solid transparent'}}>
                                      <div style={{fontSize:'0.8125rem',fontWeight:700}}>{hhmm(s.start_time)}–{s.end_time ? hhmm(s.end_time) : '?'}</div>
                                      <div style={{fontSize:'0.8125rem',fontWeight: gap ? 700 : 600,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{gap ? 'GAP' : officerName(s.officer)}</div>
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {key.length > 0 && (
                <div style={{padding:'0.875rem 1.25rem',borderTop:'1px solid var(--border)'}}>
                  <div style={{fontSize:'0.875rem',fontWeight:700,marginBottom:'0.5rem'}}>Who is who, and their hours this {period}</div>
                  <div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem 1.25rem'}}>
                    {key.map(t => (
                      <div key={t.id} style={{display:'flex',alignItems:'center',gap:'0.5rem',fontSize:'0.875rem'}}>
                        <span aria-hidden="true" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minWidth:'2.25rem',height:'1.75rem',borderRadius:'5px',background:colour(t.id),color:'#fff',fontWeight:700,fontSize:'0.8125rem'}}>{initials(t.officer, t.id)}</span>
                        <span><strong>{officerName(t.officer)}</strong> <span style={{color:'var(--text-2)'}}>{t.hours.toFixed(0)} hrs, {t.shifts} {t.shifts === 1 ? 'shift' : 'shifts'}</span></span>
                      </div>
                    ))}
                    <div style={{display:'flex',alignItems:'center',gap:'0.5rem',fontSize:'0.875rem'}}>
                      <span aria-hidden="true" style={{display:'inline-flex',alignItems:'center',justifyContent:'center',minWidth:'2.25rem',height:'1.75rem',borderRadius:'5px',background:'var(--danger-bg)',border:'2px solid var(--danger)',color:'var(--danger)',fontWeight:700,fontSize:'0.6875rem'}}>GAP</span>
                      <span><strong>Nobody assigned</strong></span>
                    </div>
                  </div>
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
                    <option key={p.id} value={p.id} disabled={busy.has(p.id)}>{officerName(p)}{busy.has(p.id) ? ' (already on a shift then)' : notReadyLabel(readiness[p.id])}</option>
                  ))}
                </select>
                {editOfficer !== (edit.officer_id || '') && <ReadyNote status={readiness[editOfficer]} />}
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
