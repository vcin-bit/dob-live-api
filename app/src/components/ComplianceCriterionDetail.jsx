import React, { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api';

const label = {display:'block',fontSize:'0.8125rem',fontWeight:600,margin:'0.75rem 0 0.25rem'};

function Point({ point, onSaved }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function edit() {
    setForm({ met: point.met, proof_note: point.proof_note, proof_link: point.proof_link, extra_level: point.extra_level });
    setError('');
    setOpen(true);
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.compliance.updateIndicator(point.id, form);
      await onSaved();
      setOpen(false);
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  const set = (key, value) => setForm(prev => ({ ...prev, [key]: value }));
  const noProof = !form?.proof_note.trim() || !form?.proof_link.trim();

  return (
    <div style={{background:'#fff',border:'1px solid #e5e7eb',borderRadius:'10px',padding:'1rem'}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:'1rem',alignItems:'flex-start'}}>
        <div>
          <div style={{fontWeight:600}}><span style={{color:'#1a52a8'}}>{point.indicator_code}</span> {point.indicator_text}</div>
          <div style={{fontSize:'0.8125rem',fontWeight:600,marginTop:'0.25rem',color: point.met ? '#15803d' : '#4b5563'}}>
            {point.met ? 'Met' : 'Not met yet'}{point.met && point.extra_level > 0 && `, extra level ${point.extra_level}`}
          </div>
        </div>
        {!open && <button type="button" className="btn btn-ghost btn-sm" onClick={edit} aria-label={`Change ${point.indicator_code}`}>Change</button>}
      </div>

      {!open && point.proof_note && <p style={{fontSize:'0.875rem',margin:'0.5rem 0 0',whiteSpace:'pre-line'}}>{point.proof_note}</p>}
      {!open && point.proof_link && <a href={point.proof_link} target="_blank" rel="noopener noreferrer" style={{fontSize:'0.875rem',color:'#1a52a8'}}>Open the proof</a>}
      {!open && point.checked_by && <div style={{fontSize:'0.75rem',color:'#4b5563',marginTop:'0.375rem'}}>Last changed by {point.checked_by}, {new Date(`${point.checked_at}Z`).toLocaleDateString('en-GB', { timeZone: 'Europe/London' })}</div>}

      {open && (
        <form onSubmit={save}>
          <label style={label} htmlFor={`note-${point.id}`}>What is the proof?</label>
          <textarea id={`note-${point.id}`} className="input" rows={2} maxLength={2000} style={{width:'100%'}} value={form.proof_note} onChange={e => set('proof_note', e.target.value)} />
          <p style={{fontSize:'0.75rem',color:'#4b5563',margin:'0.25rem 0 0'}}>Do not type officers' personal details here. Say where they are kept.</p>
          <label style={label} htmlFor={`link-${point.id}`}>Link to it in Dropbox or DOB Live</label>
          <input id={`link-${point.id}`} className="input" type="url" placeholder="https://www.dropbox.com/..." style={{width:'100%'}} value={form.proof_link} onChange={e => set('proof_link', e.target.value)} />
          <label style={label} htmlFor={`level-${point.id}`}>Extra level (leave as none if not sure)</label>
          <select id={`level-${point.id}`} className="input" value={form.extra_level} onChange={e => set('extra_level', Number(e.target.value))}>
            <option value={0}>None</option><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
          </select>
          <label style={{display:'flex',gap:'0.5rem',alignItems:'center',margin:'0.875rem 0',fontWeight:600,opacity: noProof && !form.met ? 0.6 : 1}}>
            <input type="checkbox" checked={form.met} disabled={noProof && !form.met} onChange={e => set('met', e.target.checked)} />
            I have checked the proof and this point is met
          </label>
          {noProof && <p style={{fontSize:'0.8125rem',color:'#4b5563',marginTop:0}}>Add the note and the link first.</p>}
          {error && <p role="alert" style={{fontSize:'0.875rem',color:'#b91c1c'}}>{error}</p>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>{' '}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={saving}>Cancel</button>
        </form>
      )}
    </div>
  );
}

export default function ComplianceCriterionDetail() {
  const { criterionId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () => api.compliance.getCriteria(criterionId).then(setData);
  useEffect(() => { load().catch(err => setError(err.message)); }, [criterionId]);

  if (error) return <div className="page-content" role="alert" style={{color:'#b91c1c'}}>Could not load these points: {error}</div>;
  if (!data) return <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" style={{borderTopColor:'#1a52a8'}} /></div>;

  return (
    <div className="page-content">
      <Link to="/compliance" style={{color:'#1a52a8',fontSize:'0.875rem'}}>← All sections</Link>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:'1rem',margin:'0.75rem 0 1rem'}}>
        <h1 style={{fontSize:'1.375rem',fontWeight:700,margin:0}}>{data.criterion.criterion_number}. {data.criterion.criterion_name}</h1>
        <div style={{fontWeight:700}}>{data.indicators.filter(p => p.met).length} of {data.indicators.length} met</div>
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:'0.75rem'}}>
        {data.indicators.map(p => <Point key={p.id} point={p} onSaved={load} />)}
      </div>
    </div>
  );
}
