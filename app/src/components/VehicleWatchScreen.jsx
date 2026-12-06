import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

const fmt = t => t ? new Date(t).toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'Europe/London' }) : '';

// Managers: vehicles to watch for, and entries where an officer logged a vehicle seen before.
export function VehicleWatchScreen() {
  const [list, setList] = useState([]);
  const [repeats, setRepeats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reg, setReg] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const r = await api.vehicleWatch.list();
      setList(r.data || []); setRepeats(r.repeats || []); setError('');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function add() {
    if (!reg.trim()) return;
    setSaving(true); setError('');
    try { await api.vehicleWatch.add({ registration: reg, reason }); setReg(''); setReason(''); await load(); }
    catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function remove(item) {
    if (!window.confirm(`Take ${item.registration} off the watch list?`)) return;
    try { await api.vehicleWatch.remove(item.id); setList(prev => prev.filter(x => x.id !== item.id)); }
    catch (e) { setError(e.message); }
  }

  return (
    <div>
      <div className="topbar"><div className="topbar-title">Vehicle Watch</div></div>
      <div className="page-content">
        <div style={{fontSize:'0.8125rem',color:'var(--text-3)',marginBottom:'1rem',maxWidth:'46rem',lineHeight:1.5}}>
          Officers are warned on screen, and you are emailed, when a vehicle on this list is logged at any site.
          The same happens automatically for any registration an officer has logged before, whether in a vehicle report or written into another entry. Visitor and contractor vehicles are not included.
        </div>
        {error && <div className="alert alert-danger" style={{marginBottom:'0.75rem'}}>{error}</div>}

        <div className="card" style={{padding:'1rem',marginBottom:'1.25rem'}}>
          <div style={{fontWeight:600,marginBottom:'0.625rem'}}>Add a vehicle to watch for</div>
          <div style={{display:'flex',gap:'0.5rem',flexWrap:'wrap'}}>
            <input className="input" style={{width:'170px',textTransform:'uppercase',letterSpacing:'0.06em'}} placeholder="Registration" value={reg} onChange={e => setReg(e.target.value.toUpperCase())} />
            <input className="input" style={{flex:'1 1 260px'}} placeholder="Why, and what officers should do (shown to the officer)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500}
              onKeyDown={e => { if (e.key === 'Enter') add(); }} />
            <button className="btn btn-primary btn-sm" onClick={add} disabled={saving || !reg.trim()}>{saving ? 'Adding…' : 'Add'}</button>
          </div>
        </div>

        {loading ? <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div> : (
          <>
            <div style={{fontWeight:700,marginBottom:'0.5rem'}}>Watch list ({list.length})</div>
            {list.length === 0 ? <div className="empty-state"><p>No vehicles on the watch list yet.</p></div> : (
              <div style={{display:'flex',flexDirection:'column',gap:'0.5rem',marginBottom:'1.5rem'}}>
                {list.map(item => (
                  <div key={item.id} className="card" style={{padding:'0.875rem',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'1rem'}}>
                    <div style={{minWidth:0}}>
                      <div style={{fontWeight:700,letterSpacing:'0.06em'}}>{item.registration}</div>
                      {item.reason && <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>{item.reason}</div>}
                      <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginTop:'0.125rem'}}>Added {fmt(item.created_at)}{item.added ? ` by ${item.added.first_name} ${item.added.last_name}` : ''}</div>
                    </div>
                    <button onClick={() => remove(item)} style={{background:'none',border:'none',color:'#dc2626',fontSize:'0.75rem',cursor:'pointer',flexShrink:0}}>Remove</button>
                  </div>
                ))}
              </div>
            )}

            <div style={{fontWeight:700,margin:'1.5rem 0 0.5rem'}}>Vehicles seen again ({repeats.length})</div>
            {repeats.length === 0 ? <div className="empty-state"><p>No repeat sightings yet.</p></div> : (
              <div style={{display:'flex',flexDirection:'column',gap:'0.5rem'}}>
                {repeats.map(r => (
                  <div key={r.id} className="card" style={{padding:'0.875rem'}}>
                    <div style={{display:'flex',justifyContent:'space-between',gap:'1rem',flexWrap:'wrap'}}>
                      <div style={{fontWeight:700,letterSpacing:'0.06em'}}>{r.registration}{r.on_watch_list && <span style={{marginLeft:'0.5rem',fontSize:'0.6875rem',fontWeight:700,color:'#b45309',background:'#fef3c7',padding:'0.125rem 0.375rem',borderRadius:'4px',letterSpacing:0}}>WATCH LIST</span>}</div>
                      <div style={{fontSize:'0.8125rem',color:'var(--text-3)'}}>{fmt(r.occurred_at)}</div>
                    </div>
                    <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.25rem'}}>{r.site_name}{r.officer ? ` · ${r.officer}` : ''} · {r.title}</div>
                    <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginTop:'0.25rem'}}>
                      {r.previous_count > 0 ? `Logged ${r.previous_count} time${r.previous_count > 1 ? 's' : ''} before. Last: ${fmt(r.last_seen_at)}, ${r.last_seen_site}.` : 'First sighting since it was added to the watch list.'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
