import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

// Holiday for directors and finance: requests to authorise, every employed officer's
// balance, and what the unused holiday would cost today (pay plus employer NI and pension).

const money = n => `${n < 0 ? '-' : ''}£${Math.abs(Number(n) || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const hrs = n => (Number(n) || 0).toFixed(1);
const fmtDay = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const range = r => (r.start_date === r.end_date ? fmtDay(r.start_date) : `${fmtDay(r.start_date)} to ${fmtDay(r.end_date)}`);
const STATUS = {
  pending:   { label: 'Waiting',   bg: 'var(--warning-bg)', color: 'var(--warning)' },
  approved:  { label: 'Approved',  bg: 'var(--success-bg)', color: 'var(--success)' },
  declined:  { label: 'Declined',  bg: 'var(--danger-bg)',  color: 'var(--danger)' },
  cancelled: { label: 'Cancelled', bg: 'var(--surface-2)',  color: 'var(--text-2)' },
};
const num = { textAlign: 'right', whiteSpace: 'nowrap' };
const tall = { minHeight: '44px' };

export function HolidayScreen({ user }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState('');   // '' lets the server pick: this year, or the scheme's first year
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null);
  const [record, setRecord] = useState({ officer_id: '', start_date: '', end_date: '', hours: '', note: '' });

  async function load(y = year) {
    setError('');
    try { const res = await api.leave.admin(y); setData(res.data); if (!y) setYear(res.data.year); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (data && data.year === year) return; setLoading(true); load(year); }, [year]);

  async function decide(r, status) {
    const note = status === 'declined' ? prompt(`Reason for declining ${r.officer_name}'s leave (the officer will see this):`, '') : '';
    if (status === 'declined' && note === null) return;
    setBusy(r.id);
    try { await api.leave.decide(r.id, { status, note }); await load(); }
    catch (e) { alert(e.message); }
    finally { setBusy(null); }
  }

  async function cancel(r) {
    if (!confirm(`Cancel ${r.officer_name}'s leave, ${range(r)}?`)) return;
    setBusy(r.id);
    try { await api.leave.cancel(r.id); await load(); }
    catch (e) { alert(e.message); }
    finally { setBusy(null); }
  }

  async function setContracted(o) {
    const answer = prompt(`Contracted hours a week for ${o.name}.\nLeave it blank if their hours vary.`, o.contracted_weekly_hours ?? '');
    if (answer === null) return;
    setBusy(o.officer_id);
    try { await api.leave.setContracted(o.officer_id, answer.trim() === '' ? null : parseFloat(answer)); await load(); }
    catch (e) { alert(e.message); }
    finally { setBusy(null); }
  }

  async function saveRecord() {
    if (!record.officer_id || !record.start_date || !record.end_date || !record.hours) { alert('Choose an officer and fill in the first day, last day and hours.'); return; }
    setBusy('record');
    try {
      await api.leave.record({ ...record, hours: parseFloat(record.hours) });
      setRecord({ officer_id: '', start_date: '', end_date: '', hours: '', note: '' });
      await load();
    } catch (e) { alert(e.message); }
    finally { setBusy(null); }
  }

  const officers = data?.officers || [];
  const requests = data?.requests || [];
  const pending = requests.filter(r => r.status === 'pending');
  const byId = Object.fromEntries(officers.map(o => [o.officer_id, o]));
  const canDecide = !!data?.can_decide;
  const onCostPct = data ? Math.round((data.on_cost_factor - 1) * 100) : 0;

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
        <div className="topbar-title">Holiday</div>
        <select className="input" aria-label="Holiday year" style={{width:'9rem',...tall}} value={year} onChange={e => setYear(parseInt(e.target.value, 10))}>
          {[thisYear + 1, thisYear, thisYear - 1].filter(y => !data?.starts_on || y >= parseInt(data.starts_on.slice(0, 4), 10)).map(y => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <div className="page-content">
        {loading ? <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
        : error ? <div className="alert alert-danger">{error}</div>
        : (
          <div style={{display:'flex',flexDirection:'column',gap:'1.25rem'}}>
            {data.starts_on && !data.started && (
              <div className="alert alert-warning" style={{margin:0}}>
                <strong>Holiday starts on {fmtDay(data.starts_on)}.</strong> Nothing worked or taken before that date is counted, and officers cannot see or book holiday until then.
              </div>
            )}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(14rem, 1fr))',gap:'1rem'}}>
              {tile('Savings pot should hold', money(data.totals.owed_cost), `Holiday pay plus ${onCostPct}% employer NI and pension`, 'var(--blue)')}
              {tile('Holiday pay owed', money(data.totals.owed_pay), 'Before NI and pension')}
              {tile('Unused holiday', `${hrs(data.totals.owed_hours)} hrs`, `Earned and not yet taken, ${officers.length} employed staff`)}
              {tile('Requests waiting', String(pending.length), pending.length ? 'Need a decision below' : 'Nothing to authorise')}
            </div>

            {/* Requests to authorise */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)'}}>
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Requests to authorise</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>{canDecide ? 'Approve or decline. The officer is emailed your decision.' : 'Only a director can approve or decline.'}</div>
              </div>
              {pending.length === 0 ? <div style={{padding:'1.25rem',color:'var(--text-2)',fontSize:'0.875rem'}}>No requests are waiting.</div> : pending.map(r => {
                const o = byId[r.officer_id];
                return (
                  <div key={r.id} style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)',display:'flex',flexWrap:'wrap',gap:'0.75rem',alignItems:'center',justifyContent:'space-between'}}>
                    <div style={{flex:'1 1 18rem'}}>
                      <div style={{fontWeight:700}}>{r.officer_name}</div>
                      <div style={{fontSize:'0.9375rem',marginTop:'0.125rem'}}>{range(r)}, <strong>{hrs(r.hours)} hrs</strong></div>
                      {o && <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>Has {hrs(o.remaining_hours)} hrs left before this request.</div>}
                      {r.note && <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>Note: {r.note}</div>}
                      {r.rostered_shifts > 0 && <div style={{fontSize:'0.8125rem',fontWeight:700,color:'var(--warning)',marginTop:'0.25rem'}}>Rostered on {r.rostered_shifts} {r.rostered_shifts === 1 ? 'shift' : 'shifts'} in these dates. Cover is needed if you approve.</div>}
                    </div>
                    {canDecide && (
                      <div style={{display:'flex',gap:'0.5rem'}}>
                        <button className="btn btn-primary" style={tall} disabled={busy === r.id} onClick={() => decide(r, 'approved')}>Approve</button>
                        <button className="btn btn-secondary" style={tall} disabled={busy === r.id} onClick={() => decide(r, 'declined')}>Decline</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Balances and cost */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)'}}>
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Holiday by officer, {data.year}</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Employed staff only. "Owed now" is holiday earned to date and not yet taken. The cost adds employer NI and pension.</div>
              </div>
              <div style={{overflowX:'auto'}}>
                <table className="table" style={{margin:0,minWidth:'62rem'}}>
                  <thead><tr>
                    <th>Officer</th><th>Hours</th>
                    <th style={num}>Worked</th><th style={num}>Holiday for year</th><th style={num}>Taken</th><th style={num}>Booked</th><th style={num}>Left</th>
                    <th style={num}>Owed now</th><th style={num}>Holiday rate</th><th style={num}>True cost</th>
                  </tr></thead>
                  <tbody>
                    {officers.map(o => (
                      <tr key={o.officer_id}>
                        <td style={{fontWeight:600}}>{o.name}{!o.active && <span style={{color:'var(--text-2)',fontWeight:400}}> (left)</span>}</td>
                        <td>
                          {o.basis === 'fixed' ? `Fixed, ${o.contracted_weekly_hours} a week` : 'Vary'}
                          {o.basis === 'fixed' && o.counted_from && o.counted_from.slice(5) !== '01-01' && <span style={{color:'var(--text-2)'}}> from {new Date(`${o.counted_from}T12:00:00`).toLocaleDateString('en-GB', { day:'numeric', month:'short' })}</span>}
                          {canDecide && <button type="button" className="btn btn-ghost btn-sm" style={{...tall,marginLeft:'0.375rem'}} disabled={busy === o.officer_id} onClick={() => setContracted(o)}>Change</button>}
                        </td>
                        <td style={num}>{hrs(o.hours_worked)}</td>
                        <td style={num}>{hrs(o.entitlement_hours)}</td>
                        <td style={num}>{hrs(o.taken_hours)}</td>
                        <td style={num}>{hrs(o.booked_hours)}</td>
                        <td style={{...num,fontWeight:700,color: o.remaining_hours < 0 ? 'var(--danger)' : 'var(--text)'}}>{hrs(o.remaining_hours)}{o.carry_left_hours > 0 && <div style={{fontSize:'0.75rem',fontWeight:600,color:'var(--warning)'}}>{hrs(o.carry_left_hours)} carried over</div>}</td>
                        <td style={num}>{hrs(o.owed_hours)}</td>
                        <td style={num}>{o.holiday_rate > 0 ? `${money(o.holiday_rate)}/hr` : <span style={{color:'var(--warning)',fontWeight:700}}>No pay yet</span>}</td>
                        <td style={{...num,fontWeight:700}}>{money(o.owed_cost)}</td>
                      </tr>
                    ))}
                    {officers.length === 0 && <tr><td colSpan={10} style={{color:'var(--text-2)'}}>No officers are marked as employed. Set ED on the P&L dashboard or in the officer's HR record.</td></tr>}
                    {officers.length > 0 && (
                      <tr style={{fontWeight:700}}>
                        <td>Total</td><td></td><td></td><td></td><td></td><td></td><td></td>
                        <td style={num}>{hrs(data.totals.owed_hours)}</td><td></td>
                        <td style={num}>{money(data.totals.owed_cost)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div style={{padding:'0.875rem 1.25rem',borderTop:'1px solid var(--border)',fontSize:'0.8125rem',color:'var(--text-2)'}}>
                Officers whose hours vary earn 12.07% of the hours they work. Officers on fixed hours get 5.6 weeks a year, earned evenly through the year and counted from their first shift if they started part-way through. Holiday is paid at each officer's average pay over the last 52 weeks. Unused holiday is lost on 31 December, except that up to 29% of the year's holiday carries over and must be used by 31 January. These are estimates. Payroll gives the exact figures.
              </div>
            </div>

            {/* Record leave on someone's behalf */}
            {canDecide && (
              <div className="card">
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Record leave for an officer</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',margin:'0.25rem 0 0.875rem'}}>For holiday already taken, or agreed in person. It is saved as approved straight away.</div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(11rem, 1fr))',gap:'0.75rem',alignItems:'end'}}>
                  <div className="field"><label className="label" htmlFor="rec-officer">Officer</label>
                    <select id="rec-officer" className="input" style={tall} value={record.officer_id} onChange={e => setRecord(r => ({...r, officer_id: e.target.value}))}>
                      <option value="">Choose...</option>
                      {officers.map(o => <option key={o.officer_id} value={o.officer_id}>{o.name}</option>)}
                    </select></div>
                  <div className="field"><label className="label" htmlFor="rec-start">First day off</label><input id="rec-start" type="date" className="input" style={tall} value={record.start_date} onChange={e => setRecord(r => ({...r, start_date: e.target.value, end_date: r.end_date && r.end_date >= e.target.value ? r.end_date : e.target.value}))} /></div>
                  <div className="field"><label className="label" htmlFor="rec-end">Last day off</label><input id="rec-end" type="date" className="input" style={tall} min={record.start_date} value={record.end_date} onChange={e => setRecord(r => ({...r, end_date: e.target.value}))} /></div>
                  <div className="field"><label className="label" htmlFor="rec-hours">Hours of holiday</label><input id="rec-hours" type="number" step="0.5" min="0.5" className="input" style={tall} value={record.hours} onChange={e => setRecord(r => ({...r, hours: e.target.value}))} /></div>
                  <div className="field"><label className="label" htmlFor="rec-note">Note (optional)</label><input id="rec-note" className="input" style={tall} value={record.note} onChange={e => setRecord(r => ({...r, note: e.target.value}))} /></div>
                  <button className="btn btn-primary" style={tall} disabled={busy === 'record'} onClick={saveRecord}>Record leave</button>
                </div>
              </div>
            )}

            {/* Reminders sent, as evidence staff were told to take their holiday */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)'}}>
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Reminders sent, {data.year}</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Each officer with holiday left is emailed on 1 October and 1 December. This is your record that they were told.</div>
              </div>
              {(data.reminders || []).length === 0 ? <div style={{padding:'1.25rem',color:'var(--text-2)',fontSize:'0.875rem'}}>No reminders sent yet for {data.year}.</div> : (
                <div style={{overflowX:'auto'}}>
                  <table className="table" style={{margin:0,minWidth:'40rem'}}>
                    <thead><tr><th>Officer</th><th>Reminder</th><th>Sent</th><th>Sent to</th><th style={num}>Hours left then</th></tr></thead>
                    <tbody>
                      {data.reminders.map((r, i) => (
                        <tr key={i}>
                          <td style={{fontWeight:600}}>{r.officer_name}</td>
                          <td>{r.kind === 'october' ? '1 October' : '1 December'}</td>
                          <td>{new Date(r.sent_at).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })}</td>
                          <td>{r.sent_to}</td>
                          <td style={num}>{hrs(r.hours_left)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Everything this year */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)',fontSize:'1.0625rem',fontWeight:700}}>All leave, {data.year}</div>
              <div style={{overflowX:'auto'}}>
                <table className="table" style={{margin:0,minWidth:'44rem'}}>
                  <thead><tr><th>Officer</th><th>Dates</th><th style={num}>Hours</th><th>Status</th><th></th></tr></thead>
                  <tbody>
                    {requests.map(r => {
                      const st = STATUS[r.status] || STATUS.pending;
                      return (
                        <tr key={r.id}>
                          <td style={{fontWeight:600}}>{r.officer_name}</td>
                          <td>{range(r)}{r.rostered_shifts > 0 && <div style={{fontSize:'0.75rem',fontWeight:700,color:'var(--warning)'}}>Rostered on {r.rostered_shifts} {r.rostered_shifts === 1 ? 'shift' : 'shifts'}</div>}</td>
                          <td style={num}>{hrs(r.hours)}</td>
                          <td><span style={{fontSize:'0.75rem',fontWeight:700,padding:'0.1875rem 0.5rem',borderRadius:'4px',background:st.bg,color:st.color}}>{st.label}</span></td>
                          <td style={{textAlign:'right'}}>{canDecide && ['pending','approved'].includes(r.status) && <button type="button" className="btn btn-ghost btn-sm" style={tall} disabled={busy === r.id} onClick={() => cancel(r)}>Cancel</button>}</td>
                        </tr>
                      );
                    })}
                    {requests.length === 0 && <tr><td colSpan={5} style={{color:'var(--text-2)'}}>No leave recorded for {data.year}.</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
