import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

const OUTCOME = {
  answered: { label: 'Answered', cls: 'badge-success' },
  followup: { label: 'Asked for details', cls: 'badge-neutral' },
  office: { label: 'Passed to office', cls: 'badge-warning' },
  failed: { label: 'Passed to office', cls: 'badge-warning' },
  urgent: { label: 'Urgent', cls: 'badge-danger' },
};

// Manager page for Ask Control: the questions and answers the control room can use,
// and a log of what officers have asked.
function ControlRoomScreen() {
  const [tab, setTab] = useState('qa');
  const [qa, setQa] = useState([]);
  const [log, setLog] = useState([]);
  const [sites, setSites] = useState([]);
  const [form, setForm] = useState({ question: '', answer: '', site_id: '' });
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function load() {
    try {
      const [q, m, s] = await Promise.all([api.control.qaList(), api.control.messages(), api.sites.list()]);
      setQa(q.data || []); setLog(m.data || []); setSites(s.data || []);
    } catch (e) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function save() {
    if (!form.question.trim() || !form.answer.trim()) return;
    setSaving(true); setError(null);
    try {
      const payload = { question: form.question, answer: form.answer, site_id: form.site_id || null };
      if (editing) await api.control.qaUpdate(editing, payload);
      else await api.control.qaCreate(payload);
      setForm({ question: '', answer: '', site_id: '' }); setEditing(null);
      await load();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  async function remove(id) {
    if (!window.confirm('Remove this question and answer?')) return;
    try { await api.control.qaDelete(id); setQa(prev => prev.filter(x => x.id !== id)); }
    catch (e) { setError(e.message); }
  }

  // Start a new Q&A from a question the control room could not answer
  function answerThis(question) {
    setTab('qa'); setEditing(null); setForm({ question, answer: '', site_id: '' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const unanswered = log.filter(m => m.outcome === 'office' || m.outcome === 'failed').length;

  return (
    <div>
      <div className="topbar"><div className="topbar-title">Control Room</div></div>
      <div className="page-content">
        <div style={{fontSize:'0.8125rem',color:'var(--text-3)',marginBottom:'1rem',maxWidth:'46rem'}}>
          Officers can ask the control room a question from the officer app. It answers only from the site's Assignment Instructions and the questions and answers below. Anything it cannot answer is emailed to the office; anything urgent calls and texts the duty number.
        </div>
        <div className="tabs" style={{marginBottom:'1rem'}}>
          <button className={`tab${tab==='qa'?' active':''}`} onClick={() => setTab('qa')}>Questions &amp; Answers ({qa.length})</button>
          <button className={`tab${tab==='log'?' active':''}`} onClick={() => setTab('log')}>What officers asked{unanswered ? ` (${unanswered} not answered)` : ''}</button>
        </div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}

        {tab === 'qa' && (
          <>
            <div className="card" style={{padding:'1rem',marginBottom:'1.25rem'}}>
              <div className="section-title" style={{marginBottom:'0.75rem'}}>{editing ? 'Edit question' : 'Add a question and answer'}</div>
              <div className="field"><label className="label">Question, as an officer would ask it</label>
                <input className="input" value={form.question} onChange={e => setForm(f => ({...f, question: e.target.value}))} placeholder="e.g. I need a new uniform" /></div>
              <div className="field"><label className="label">Answer the control room should give</label>
                <textarea className="input" rows={3} value={form.answer} onChange={e => setForm(f => ({...f, answer: e.target.value}))} placeholder="Write the answer in plain words, exactly as you would say it to the officer." /></div>
              <div className="field"><label className="label">Applies to</label>
                <select className="input" style={{maxWidth:'280px'}} value={form.site_id} onChange={e => setForm(f => ({...f, site_id: e.target.value}))}>
                  <option value="">All sites</option>
                  {sites.map(s => <option key={s.id} value={s.id}>{s.name} only</option>)}
                </select></div>
              <div style={{display:'flex',gap:'0.5rem'}}>
                <button className="btn btn-primary btn-sm" onClick={save} disabled={saving || !form.question.trim() || !form.answer.trim()}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Add'}</button>
                {editing && <button className="btn btn-ghost btn-sm" onClick={() => { setEditing(null); setForm({ question: '', answer: '', site_id: '' }); }}>Cancel</button>}
              </div>
            </div>
            {qa.length === 0 ? <div className="empty-state"><p>No questions and answers yet.</p></div> : (
              <div style={{display:'flex',flexDirection:'column',gap:'0.5rem'}}>
                {qa.map(x => (
                  <div key={x.id} className="card" style={{padding:'0.875rem'}}>
                    <div style={{display:'flex',justifyContent:'space-between',gap:'1rem',alignItems:'flex-start'}}>
                      <div style={{minWidth:0}}>
                        <div style={{fontWeight:600}}>{x.question} <span className="badge badge-neutral" style={{marginLeft:'0.375rem'}}>{x.site?.name || 'All sites'}</span></div>
                        <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.25rem',whiteSpace:'pre-wrap'}}>{x.answer}</div>
                      </div>
                      <div style={{display:'flex',gap:'0.375rem',flexShrink:0}}>
                        <button className="btn btn-ghost btn-sm" onClick={() => { setEditing(x.id); setForm({ question: x.question, answer: x.answer, site_id: x.site_id || '' }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>
                        <button className="btn btn-ghost btn-sm" style={{color:'var(--danger)'}} onClick={() => remove(x.id)}>Remove</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'log' && (
          log.length === 0 ? <div className="empty-state"><p>No officer has asked the control room anything yet.</p></div> : (
            <div style={{display:'flex',flexDirection:'column',gap:'0.5rem'}}>
              {log.map(m => {
                const o = OUTCOME[m.outcome] || OUTCOME.answered;
                return (
                  <div key={m.id} className="card" style={{padding:'0.875rem'}}>
                    <div style={{display:'flex',justifyContent:'space-between',gap:'1rem',flexWrap:'wrap',fontSize:'0.75rem',color:'var(--text-3)',marginBottom:'0.375rem'}}>
                      <span>{m.officer ? `${m.officer.first_name} ${m.officer.last_name}` : 'Officer'} · {m.site?.name || 'Off duty'} · {new Date(m.created_at).toLocaleString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})}</span>
                      <span className={`badge ${o.cls}`}>{o.label}</span>
                    </div>
                    <div style={{fontWeight:600}}>{m.question}</div>
                    <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.25rem',whiteSpace:'pre-wrap'}}>{m.answer}</div>
                    {m.source && <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginTop:'0.25rem'}}>From: {m.source}</div>}
                    {(m.outcome === 'office' || m.outcome === 'failed') && <button className="btn btn-ghost btn-sm" style={{marginTop:'0.5rem'}} onClick={() => answerThis(m.question)}>Write an answer for next time</button>}
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>
    </div>
  );
}

export { ControlRoomScreen };
