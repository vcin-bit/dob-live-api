import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

// Officer's own holiday: what they have, what is left, and a leave request form.
// Shown inside My Hours & Pay, so it sits behind the officer's safe PIN.

const fmtDay = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const hrs = n => `${(Number(n) || 0).toFixed(1)} hrs`;
const STATUS = {
  pending:   { label: 'Waiting for approval', color: '#fbbf24', bg: 'rgba(251,191,36,0.12)' },
  approved:  { label: 'Approved',             color: '#4ade80', bg: 'rgba(74,222,128,0.12)' },
  declined:  { label: 'Declined',             color: '#f87171', bg: 'rgba(239,68,68,0.12)' },
  cancelled: { label: 'Cancelled',            color: 'rgba(255,255,255,0.5)', bg: 'rgba(255,255,255,0.06)' },
};

export default function OfficerHoliday() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ start_date: '', end_date: '', hours: '', note: '' });

  async function load() {
    try { const res = await api.leave.mine(); setData(res.data); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function submit() {
    setError(''); setSuccess('');
    if (!form.start_date || !form.end_date || !form.hours) { setError('Fill in the first day, last day and hours.'); return; }
    setSaving(true);
    try {
      await api.leave.request({ start_date: form.start_date, end_date: form.end_date, hours: parseFloat(form.hours), note: form.note });
      setForm({ start_date: '', end_date: '', hours: '', note: '' });
      setSuccess('Request sent. You will be told when it is approved or declined.');
      await load();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function cancel(r) {
    if (!confirm('Cancel this leave?')) return;
    setError(''); setSuccess('');
    try { await api.leave.cancel(r.id); await load(); }
    catch (e) { setError(e.message); }
  }

  if (loading) return <div style={{padding:'2rem',textAlign:'center',color:'rgba(255,255,255,0.4)'}}>Loading...</div>;

  const section = { marginBottom:'16px', padding:'14px', background:'rgba(255,255,255,0.02)', border:'1px solid rgba(255,255,255,0.07)', borderRadius:'10px' };
  const title = { fontSize:'0.9375rem', fontWeight:700, color:'#fff', marginBottom:'10px' };
  const inp = { width:'100%', minHeight:'44px', background:'rgba(255,255,255,0.05)', border:'1.5px solid rgba(255,255,255,0.15)', borderRadius:'8px', padding:'10px 12px', fontSize:'15px', color:'#fff', boxSizing:'border-box', fontFamily:'inherit' };
  const lbl = { fontSize:'0.8125rem', fontWeight:600, color:'rgba(255,255,255,0.7)', marginBottom:'5px', display:'block' };

  if (!data?.eligible || !data.started) {
    return (
      <div style={section}>
        <div style={title}>Holiday</div>
        <div style={{fontSize:'0.875rem',color:'rgba(255,255,255,0.6)',lineHeight:1.5}}>
          {error || (data?.eligible ? `Holiday booking starts on ${fmtDay(data.starts_on)}.` : 'Holiday booking is for employed staff. If you think you should see a holiday balance here, speak to your manager.')}
        </div>
      </div>
    );
  }

  const b = data.balance;
  const fixed = b.basis === 'fixed';
  const available = Math.max(0, b.remaining_hours - b.pending_hours);
  const today = new Date().toISOString().slice(0, 10);
  const stat = (label, value, color) => (
    <div style={{padding:'12px',background:'rgba(255,255,255,0.04)',border:'1px solid rgba(255,255,255,0.08)',borderRadius:'10px'}}>
      <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.6)',fontWeight:600}}>{label}</div>
      <div style={{fontSize:'1.375rem',fontWeight:700,color: color || '#fff',marginTop:'2px'}}>{value}</div>
    </div>
  );

  return (
    <div>
      <div style={section}>
        <div style={title}>My holiday for {data.year}</div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
          {stat(fixed ? 'Holiday for the year' : 'Earned so far', hrs(b.entitlement_hours))}
          {stat('Left to book', hrs(available), '#4ade80')}
          {stat('Taken', hrs(b.taken_hours))}
          {stat('Booked', hrs(b.booked_hours))}
        </div>
        {b.carry_left_hours > 0 && <div style={{fontSize:'0.8125rem',color:'#fbbf24',marginTop:'10px',fontWeight:600,lineHeight:1.4}}>{hrs(b.carry_left_hours)} of this was carried over from last year. Use it by {fmtDay(data.carry_expires)} or it is lost.</div>}
        {b.pending_hours > 0 && <div style={{fontSize:'0.8125rem',color:'#fbbf24',marginTop:'10px',fontWeight:600}}>{hrs(b.pending_hours)} waiting for approval.</div>}
        <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.55)',marginTop:'10px',lineHeight:1.5}}>
          {fixed
            ? `You get 5.6 weeks of paid holiday a year on your ${b.contracted_weekly_hours} contracted hours a week. For this year, counted from when you started, that is ${hrs(b.entitlement_hours)}.`
            : `Your holiday builds up as you work. Every hour you work earns paid holiday (12.07%). You have worked ${hrs(b.hours_worked)} this year.`}
        </div>
        <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.55)',marginTop:'8px',lineHeight:1.5}}>
          Holiday not taken by 31 December is lost. Up to {hrs(b.carry_over_cap_hours)} can carry over, to be used by 31 January.
        </div>
      </div>

      <div style={section}>
        <div style={title}>Request leave</div>
        {error && <div role="alert" style={{background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',borderRadius:'8px',padding:'10px',fontSize:'0.875rem',color:'#fca5a5',marginBottom:'12px'}}>{error}</div>}
        {success && <div style={{background:'rgba(74,222,128,0.1)',border:'1px solid rgba(74,222,128,0.25)',borderRadius:'8px',padding:'10px',fontSize:'0.875rem',color:'#4ade80',marginBottom:'12px'}}>{success}</div>}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
          <div><label style={lbl} htmlFor="leave-start">First day off</label><input id="leave-start" type="date" min={today} value={form.start_date} onChange={e => setForm(f => ({...f, start_date: e.target.value, end_date: f.end_date && f.end_date >= e.target.value ? f.end_date : e.target.value}))} style={inp} /></div>
          <div><label style={lbl} htmlFor="leave-end">Last day off</label><input id="leave-end" type="date" min={form.start_date || today} value={form.end_date} onChange={e => setForm(f => ({...f, end_date: e.target.value}))} style={inp} /></div>
        </div>
        <div style={{marginBottom:'8px'}}>
          <label style={lbl} htmlFor="leave-hours">Hours of paid holiday to use</label>
          <input id="leave-hours" type="number" inputMode="decimal" step="0.5" min="0.5" value={form.hours} onChange={e => setForm(f => ({...f, hours: e.target.value}))} placeholder="For example 12 for one 12-hour shift" style={inp} />
          <div style={{fontSize:'0.75rem',color:'rgba(255,255,255,0.5)',marginTop:'4px'}}>You have {hrs(available)} left to book.</div>
        </div>
        <div style={{marginBottom:'12px'}}><label style={lbl} htmlFor="leave-note">Note (optional)</label><input id="leave-note" value={form.note} onChange={e => setForm(f => ({...f, note: e.target.value}))} maxLength={500} style={inp} /></div>
        <button onClick={submit} disabled={saving} style={{width:'100%',minHeight:'48px',background:'#1a52a8',border:'none',borderRadius:'10px',color:'#fff',fontSize:'0.9375rem',fontWeight:700,cursor:'pointer',opacity: saving ? 0.7 : 1}}>{saving ? 'Sending...' : 'Send request'}</button>
      </div>

      <div style={section}>
        <div style={title}>My leave this year</div>
        {(data.requests || []).length === 0 && <div style={{fontSize:'0.875rem',color:'rgba(255,255,255,0.5)'}}>No leave requested yet.</div>}
        {(data.requests || []).map(r => {
          const st = STATUS[r.status] || STATUS.pending;
          const canCancel = r.status === 'pending' || (r.status === 'approved' && r.start_date > today);
          return (
            <div key={r.id} style={{padding:'10px 0',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
              <div style={{display:'flex',justifyContent:'space-between',gap:'8px',alignItems:'flex-start'}}>
                <div>
                  <div style={{fontSize:'0.875rem',fontWeight:600,color:'#fff'}}>{r.start_date === r.end_date ? fmtDay(r.start_date) : `${fmtDay(r.start_date)} to ${fmtDay(r.end_date)}`}</div>
                  <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.6)',marginTop:'2px'}}>{hrs(r.hours)}</div>
                  {r.decision_note && <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.6)',marginTop:'2px'}}>Manager's note: {r.decision_note}</div>}
                </div>
                <span style={{fontSize:'0.75rem',fontWeight:700,padding:'4px 8px',borderRadius:'6px',background:st.bg,color:st.color,whiteSpace:'nowrap'}}>{st.label}</span>
              </div>
              {canCancel && <button onClick={() => cancel(r)} style={{marginTop:'8px',minHeight:'44px',padding:'0 14px',background:'rgba(239,68,68,0.08)',border:'1px solid rgba(239,68,68,0.3)',borderRadius:'8px',color:'#fca5a5',fontSize:'0.8125rem',fontWeight:600,cursor:'pointer'}}>Cancel this leave</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
