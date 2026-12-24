import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

const OFFICE_PHONE = import.meta.env.VITE_OFFICE_PHONE || '0121 751 9038';

// Sam is an AI, and his face is computer-made. Always show the face with SamName, which carries the AI label.
function SamFace({ size = 44 }) {
  return <img src="/sam.jpg" alt="" width={size} height={size} style={{width:size,height:size,borderRadius:'50%',border:'2px solid #9cc3ff',objectFit:'cover',flexShrink:0,boxSizing:'border-box'}} />;
}

function SamName({ size = '1rem', children }) {
  return (
    <div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:'0.375rem',fontSize:size,fontWeight:700,color:'#fff'}}>
      {children}
      <span style={{fontSize:'0.6875rem',fontWeight:700,background:'#9cc3ff',color:'#14233F',borderRadius:'8px',padding:'0.125rem 0.4375rem'}}>AI assistant</span>
    </div>
  );
}

// ── Help on the sign-in page ─────────────────────────────────────────────────
// Fixed steps only. No AI is called and nothing the person does here is sent anywhere, so it is safe
// for anyone to open before they have an account.
const HELP = [
  { key: 'account', title: 'Create my account', steps: [
    'Under the sign-in box, tap Create one.',
    'Use the same email address your DOB Live invite was sent to. A different one will not work.',
    'Choose a password of at least 8 characters.',
    'We email you a 6-digit code. Type it in, and you are done. Check your junk folder if you cannot see it.',
  ] },
  { key: 'home', title: 'Put DOB Live on my phone', steps: [
    'iPhone: open app.doblive.co.uk in Safari. Tap Share, the square with an arrow pointing up. If you cannot see it, tap the three dots first.',
    'iPhone: scroll down, tap Add to Home Screen, then Add.',
    'Android: open app.doblive.co.uk in Chrome. Tap the three dots at the top.',
    'Android: tap Add to home screen, or Install app, and follow the steps.',
    'Open DOB Live from the new icon. When it asks for your location, tap Allow, so your patrols are recorded.',
  ] },
  { key: 'password', title: 'I have forgotten my password', steps: [
    'Type your email address in the sign-in box and tap Continue.',
    'Tap Forgot password, then Send reset code.',
    'Type in the code we email you and choose a new password.',
  ] },
  { key: 'setup', title: 'It says my account is not set up', steps: [
    'This usually means you signed up with a different email address from the one on your invite.',
    'Tap Sign Out, then create your account again with the email address your invite was sent to.',
    'No invite? Ask the office to send you one.',
  ] },
];

function SamHelp() {
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState(null);

  return (
    <div style={{marginTop:'1rem',background:'#1a2235',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'12px',padding:'0.875rem',boxSizing:'border-box'}}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={{display:'flex',alignItems:'center',gap:'0.75rem',width:'100%',padding:0,background:'none',border:'none',textAlign:'left',cursor:'pointer',fontFamily:'inherit'}}>
        <SamFace />
        <div style={{flex:1}}>
          <SamName>Need help? Ask Sam</SamName>
          <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.6)',marginTop:'0.125rem'}}>Help with signing in and setting up your phone</div>
        </div>
        <span style={{color:'rgba(255,255,255,0.5)',fontSize:'1.25rem'}}>{open ? '−' : '+'}</span>
      </button>

      {open && (
        <div style={{marginTop:'0.875rem'}}>
          {HELP.map(h => (
            <div key={h.key} style={{marginBottom:'0.5rem'}}>
              <button type="button" onClick={() => setTopic(t => t === h.key ? null : h.key)} aria-expanded={topic === h.key}
                style={{width:'100%',padding:'0.75rem',textAlign:'left',background: topic === h.key ? '#1a52a8' : 'transparent',border:'1.5px solid #34527f',borderRadius:'10px',color:'#fff',fontSize:'0.9375rem',fontWeight:600,cursor:'pointer',fontFamily:'inherit'}}>
                {h.title}
              </button>
              {topic === h.key && (
                <ol style={{margin:'0.625rem 0 0.75rem',paddingLeft:'1.5rem',listStyle:'decimal',color:'rgba(255,255,255,0.85)',fontSize:'0.9375rem',lineHeight:1.5}}>
                  {h.steps.map(s => <li key={s} style={{marginBottom:'0.375rem'}}>{s}</li>)}
                </ol>
              )}
            </div>
          ))}
          <div style={{fontSize:'0.875rem',color:'rgba(255,255,255,0.7)',textAlign:'center',marginTop:'0.75rem'}}>
            Still stuck? Call the office: <a href={`tel:${OFFICE_PHONE.replace(/\s/g, '')}`} style={{color:'#9cc3ff',fontWeight:600}}>{OFFICE_PHONE}</a>
          </div>
        </div>
      )}
    </div>
  );
}

// ── The officer's own to-do list ─────────────────────────────────────────────
// Open by default off duty. On duty it stays folded, so nobody is chased during a shift.
const STATE = {
  done:     { mark: '✓', text: 'Done', color: '#4ade80' },
  received: { mark: '✓', text: 'Received', color: '#fbbf24' },
  todo:     { mark: '', text: 'To do', color: '#9cc3ff' },
};

function SamTodo({ open: startOpen }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(startOpen);
  const [help, setHelp] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.control.todo().then(res => { if (!cancelled) setItems(res.data || []); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const left = items.filter(i => i.state === 'todo').length;
  if (!items.length) return null;
  if (!left) return !startOpen ? null : (
    <div style={{background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'12px',padding:'0.75rem',flexShrink:0,fontSize:'0.8125rem',lineHeight:1.5,color:'rgba(255,255,255,0.75)'}}>
      That's everything we need from you. The office will tell you when your checks are finished.
    </div>
  );

  return (
    <div style={{background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'12px',padding:'0.75rem',flexShrink:0}}>
      <button onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={{display:'flex',justifyContent:'space-between',width:'100%',padding:0,background:'none',border:'none',color:'#fff',fontSize:'0.9375rem',fontWeight:700,cursor:'pointer',fontFamily:'inherit'}}>
        <span>Your to-do list</span>
        <span style={{color:'rgba(255,255,255,0.6)',fontWeight:500,fontSize:'0.8125rem'}}>{open ? `${items.length - left} of ${items.length} sent or done` : 'Show'}</span>
      </button>
      {open && (
        <>
          <div style={{fontSize:'0.8125rem',color:'rgba(255,255,255,0.6)',margin:'0.375rem 0 0.625rem',lineHeight:1.45}}>Tap one for help. "Received" means someone at the office still has to check it.</div>
          {items.map(i => (
            <div key={i.key} style={{borderTop:'1px solid rgba(255,255,255,0.08)'}}>
              <button onClick={() => setHelp(h => h === i.key ? null : i.key)} aria-expanded={help === i.key}
                style={{display:'flex',alignItems:'center',gap:'0.625rem',width:'100%',padding:'0.6875rem 0',background:'none',border:'none',color:'#fff',fontSize:'0.875rem',textAlign:'left',cursor:'pointer',fontFamily:'inherit'}}>
                <span aria-hidden="true" style={{width:20,height:20,flexShrink:0,borderRadius:'50%',border:`2px solid ${STATE[i.state].color}`,color:STATE[i.state].color,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'0.6875rem',fontWeight:800,boxSizing:'border-box'}}>{STATE[i.state].mark}</span>
                <span style={{flex:1}}>{i.label}</span>
                <span style={{fontSize:'0.75rem',fontWeight:700,color:STATE[i.state].color}}>{STATE[i.state].text}</span>
              </button>
              {help === i.key && (
                <div style={{padding:'0 0 0.75rem 1.875rem',fontSize:'0.8125rem',lineHeight:1.5,color:'rgba(255,255,255,0.75)'}}>
                  {i.state === 'received' ? 'We have received this. Someone at the office still has to check it.' : i.how}
                  {i.note && <div style={{marginTop:'0.25rem',color:'#fbbf24'}}>{i.note}</div>}
                  {i.link && i.state === 'todo' && (
                    <div style={{marginTop:'0.5rem'}}>
                      {i.link === '/hr'
                        ? <a href="/hr" style={goStyle}>Open the HR section</a>
                        : <Link to={i.link} style={goStyle}>Take me there</Link>}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const goStyle = { display:'inline-block', padding:'0.5rem 0.875rem', background:'#1a52a8', color:'#fff', borderRadius:'8px', textDecoration:'none', fontWeight:700, fontSize:'0.8125rem' };

export { SamFace, SamName, SamHelp, SamTodo };
