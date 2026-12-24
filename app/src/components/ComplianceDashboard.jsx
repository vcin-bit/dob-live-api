import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

function Ring({ percentage, size = 100 }) {
  const stroke = 8, r = (size - stroke) / 2, length = 2 * Math.PI * r;
  return (
    <div style={{position:'relative',width:size,height:size,margin:'0 auto'}}>
      <svg width={size} height={size} style={{transform:'rotate(-90deg)',display:'block'}} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#e5e7eb" strokeWidth={stroke} fill="none" />
        {percentage > 0 && <circle cx={size / 2} cy={size / 2} r={r} stroke={percentage === 100 ? '#16a34a' : '#1a52a8'} strokeWidth={stroke} fill="none" strokeDasharray={length} strokeDashoffset={length * (1 - percentage / 100)} strokeLinecap="round" />}
      </svg>
      <div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'1.125rem',fontWeight:700}}>{percentage}%</div>
    </div>
  );
}

export default function ComplianceDashboard() {
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.compliance.dashboard().then(res => setDashboard(res.dashboard)).catch(err => setError(err.message));
  }, []);

  if (error) return <div className="page-content" role="alert" style={{color:'#b91c1c'}}>Could not load the compliance points: {error}</div>;
  if (!dashboard) return <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" style={{borderTopColor:'#1a52a8'}} /></div>;

  const { overall, criteria } = dashboard;
  return (
    <div className="page-content">
      <div style={{background:'#1a52a8',color:'#fff',borderRadius:'10px',padding:'1.25rem 1.5rem',marginBottom:'1.25rem',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'1rem',flexWrap:'wrap'}}>
        <div>
          <h1 style={{fontSize:'1.375rem',fontWeight:700,margin:0}}>ACS points checked</h1>
          <p style={{margin:'0.25rem 0 0',fontSize:'0.875rem'}}>A point counts only when someone has checked it and linked the proof.</p>
        </div>
        <div style={{fontSize:'1.5rem',fontWeight:700}}>{overall.met} of {overall.total}</div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill, minmax(170px, 1fr))',gap:'1rem'}}>
        {criteria.map(c => (
          <Link key={c.id} to={`/compliance/criteria/${c.id}`} style={{background:'#fff',border:'1px solid #e5e7eb',borderRadius:'10px',padding:'1.25rem 1rem',textAlign:'center',textDecoration:'none',color:'#111827'}}>
            <Ring percentage={c.percentage} />
            <div style={{fontWeight:600,fontSize:'0.875rem',marginTop:'0.75rem'}}>{c.id}. {c.name}</div>
            <div style={{fontSize:'0.8125rem',color:'#4b5563',marginTop:'0.25rem'}}>{c.met} of {c.total} met</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
