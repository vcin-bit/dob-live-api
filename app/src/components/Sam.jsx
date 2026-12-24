import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';

const OFFICE_PHONE = import.meta.env.VITE_OFFICE_PHONE || '0121 751 9038';

// Sam is an AI, so his picture is a drawing, not a person. Always show it with SamName, which carries the AI label.
function SamFace({ size = 44 }) {
  return <img src="/sam.svg" alt="" width={size} height={size} style={{width:size,height:size,borderRadius:'50%',border:'2px solid #9cc3ff',objectFit:'cover',flexShrink:0,boxSizing:'border-box'}} />;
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

// ── Before first using Sam ───────────────────────────────────────────────────
// The privacy wording comes from the server, which remembers who has read it. Until then Send is off,
// but Urgent, the support numbers and asking David to get in touch all still work.
function SamNotice({ onRead }) {
  const [notice, setNotice] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | saving | failed

  function load() {
    setState('loading');
    api.control.notice().then(n => { if (n.seen) onRead(); else { setNotice(n); setState('ready'); } }).catch(() => setState('failed'));
  }
  useEffect(load, []);

  async function read() {
    setState('saving');
    try { await api.control.noticeRead(notice.version); onRead(); }
    catch { setState('failed'); }
  }

  if (state === 'loading') return null;
  if (state === 'failed') return (
    <div role="alert" style={cardStyle}>
      <div>I couldn't get started just now. If it can't wait, press Urgent below, or ring the office on <a href={`tel:${OFFICE_PHONE.replace(/\s/g, '')}`} style={linkStyle}>{OFFICE_PHONE}</a>.</div>
      <button type="button" onClick={load} style={{...goStyle,marginTop:'0.625rem'}}>Try again</button>
    </div>
  );
  return (
    <div style={cardStyle}>
      <div style={{fontWeight:700,color:'#fff',fontSize:'1rem'}}>Before we start, how I use what you tell me</div>
      <ul style={{listStyle:'disc',margin:'0.5rem 0 0.75rem',paddingLeft:'1.125rem',display:'flex',flexDirection:'column',gap:'0.5rem'}}>
        {notice.lines.map(l => <li key={l}>{l}</li>)}
      </ul>
      <button type="button" disabled={state === 'saving'} onClick={read} style={goStyle}>OK, I've read this</button>
    </div>
  );
}

// ── One small thing at a time ────────────────────────────────────────────────
// Off duty, Sam offers one thing, and the next only when the officer is ready. On duty the card stays folded,
// so nobody is chased during a shift. The full list is there for anyone who asks to see it.
const STATE = {
  done:     { mark: '✓', text: 'Done', color: '#4ade80' },
  received: { mark: '✓', text: 'Received', color: '#fbbf24' },
  todo:     { mark: '', text: 'When ready', color: '#9cc3ff' },
};
const cardStyle = {background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'12px',padding:'0.75rem',flexShrink:0,fontSize:'0.875rem',lineHeight:1.5,color:'rgba(255,255,255,0.8)'};
const goStyle = {display:'inline-block',padding:'0.625rem 0.875rem',background:'#1a52a8',border:'none',color:'#fff',borderRadius:'8px',textDecoration:'none',fontWeight:700,fontSize:'0.8125rem',cursor:'pointer',fontFamily:'inherit'};
const quietStyle = {...goStyle,background:'none',border:'1px solid rgba(255,255,255,0.2)',fontWeight:600};

function GoLink({ item }) {
  if (!item.link) return null;
  // The HR section is a separate page, not a screen inside the officer app
  return item.link === '/hr' ? <a href="/hr" style={goStyle}>Let's do it</a> : <Link to={item.link} style={goStyle}>Let's do it</Link>;
}

function SamTodo({ offDuty, firstName }) {
  const [items, setItems] = useState([]);
  const [view, setView] = useState(offDuty ? 'one' : 'later'); // one | later | all

  useEffect(() => {
    let cancelled = false;
    api.control.todo().then(res => { if (!cancelled) setItems(res.data || []); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const next = items.find(i => i.state === 'todo');
  if (!items.length || (!next && !offDuty)) return null;

  if (!next && view !== 'all') return (
    <div style={cardStyle}>That's everything on this list, thank you. The office will tell you when your checks are finished.</div>
  );

  if (view === 'later') return (
    <button type="button" onClick={() => setView('one')} style={{...cardStyle,display:'block',width:'100%',textAlign:'left',cursor:'pointer',fontFamily:'inherit'}}>
      {offDuty ? "No problem, there's no rush. Tap here when you're ready." : 'One small thing for after your shift. No rush.'}
    </button>
  );

  if (view === 'all') return (
    <div style={cardStyle}>
      <div style={{fontWeight:700,color:'#fff'}}>Your full list</div>
      <div style={{fontSize:'0.8125rem',marginBottom:'0.375rem'}}>"Received" means someone at the office still has to check it.</div>
      {items.map(i => (
        <div key={i.key} style={{display:'flex',alignItems:'center',gap:'0.625rem',padding:'0.5rem 0',borderTop:'1px solid rgba(255,255,255,0.08)',color:'#fff'}}>
          <span aria-hidden="true" style={{width:20,height:20,flexShrink:0,borderRadius:'50%',border:`2px solid ${STATE[i.state].color}`,color:STATE[i.state].color,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'0.6875rem',fontWeight:800,boxSizing:'border-box'}}>{STATE[i.state].mark}</span>
          <span style={{flex:1}}>{i.label}</span>
          <span style={{fontSize:'0.75rem',fontWeight:700,color:STATE[i.state].color}}>{STATE[i.state].text}</span>
        </div>
      ))}
      <button type="button" onClick={() => setView('one')} style={{...quietStyle,marginTop:'0.5rem'}}>Back</button>
    </div>
  );

  return (
    <div style={cardStyle}>
      <div>Hi {firstName}, nothing to worry about. When you have a minute, here's one small thing:</div>
      <div style={{fontWeight:700,color:'#fff',fontSize:'1rem',margin:'0.5rem 0 0.25rem'}}>{next.label}</div>
      <div>{next.how}</div>
      {next.note && <div style={{marginTop:'0.25rem',color:'#fbbf24'}}>{next.note}</div>}
      <div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem',marginTop:'0.75rem'}}>
        <GoLink item={next} />
        <button type="button" onClick={() => setView('later')} style={quietStyle}>Not now</button>
        <button type="button" onClick={() => setView('all')} style={{...quietStyle,border:'none',color:'#9cc3ff'}}>See my full list</button>
      </div>
    </div>
  );
}

// ── How are you doing? ───────────────────────────────────────────────────────
// Numbers checked on nhs.uk, 24 December 2026.
const linkStyle = {color:'#9cc3ff',fontWeight:700};
function SupportNumbers() {
  return (
    <ul style={{listStyle:'none',margin:'0.5rem 0 0',padding:0,display:'flex',flexDirection:'column',gap:'0.5rem'}}>
      <li>In danger now: call <a href="tel:999" style={linkStyle}>999</a></li>
      <li>Someone to talk to, any time, free: Samaritans, <a href="tel:116123" style={linkStyle}>116 123</a></li>
      <li>Prefer to text? Text SHOUT to <a href="sms:85258" style={linkStyle}>85258</a>, any time, free</li>
      <li>Urgent help from the NHS: call <a href="tel:111" style={linkStyle}>111</a> and choose the mental health option</li>
    </ul>
  );
}

// Asks David to get in touch. Says it went only when the server says the text was accepted.
function AskDavid({ firstName }) {
  const [step, setStep] = useState('start'); // start | choose | sending | sent | failed

  async function send(by) {
    setStep('sending');
    try { setStep((await api.control.contactMe(by)).told ? 'sent' : 'failed'); }
    catch { setStep('failed'); }
  }

  if (step === 'sent') return <p role="status" style={{margin:'0.75rem 0 0'}}>I've texted David to ask. I didn't say why. I can't tell when he'll see it, so if you need someone now, please use a number above.</p>;
  if (step === 'failed') return <p role="alert" style={{margin:'0.75rem 0 0'}}>That did not go through, so David has not been told. Please ring the office on <a href={`tel:${OFFICE_PHONE.replace(/\s/g, '')}`} style={linkStyle}>{OFFICE_PHONE}</a>.</p>;
  if (step === 'start') return <button type="button" onClick={() => setStep('choose')} style={{...goStyle,marginTop:'0.75rem'}}>Ask David to get in touch</button>;
  return (
    <div style={{marginTop:'0.75rem'}}>
      <div>I'll text David that {firstName} would like to hear from him. I won't say why. How would you like him to get in touch?</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem',marginTop:'0.5rem'}}>
        <button type="button" disabled={step === 'sending'} onClick={() => send('text')} style={goStyle}>By text</button>
        <button type="button" disabled={step === 'sending'} onClick={() => send('call')} style={goStyle}>By phone call</button>
        <button type="button" disabled={step === 'sending'} onClick={() => setStep('start')} style={quietStyle}>Leave it</button>
      </div>
    </div>
  );
}

// Fixed words, no AI. What is tapped here stays on the phone: it is not saved or sent.
const FEELINGS = [
  { key: 'good', label: 'Good', reply: 'Glad to hear it. Look after yourself, and get some proper rest after a long shift.' },
  { key: 'soso', label: 'So-so', reply: "Thanks for being straight with me. Long shifts and nights can take it out of anyone. A chat can help, even about something small." },
  { key: 'hard', label: 'Finding it hard', reply: "I'm sorry things are hard, and I'm glad you said so. I'm an AI, not a counsellor, but these people are good to talk to." },
];

function SamFeelings({ firstName }) {
  const [open, setOpen] = useState(false);
  const [feeling, setFeeling] = useState(null);
  const chosen = FEELINGS.find(f => f.key === feeling);

  return (
    <div style={cardStyle}>
      <button type="button" onClick={() => { setOpen(o => !o); setFeeling(null); }} aria-expanded={open}
        style={{display:'flex',justifyContent:'space-between',width:'100%',padding:0,background:'none',border:'none',color:'#fff',fontSize:'0.9375rem',fontWeight:700,cursor:'pointer',fontFamily:'inherit',textAlign:'left'}}>
        <span>How are you doing, {firstName}?</span><span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div style={{marginTop:'0.5rem'}}>
          <div>What you tap here is not saved, and nobody is told unless you ask me to.</div>
          <div style={{display:'flex',flexWrap:'wrap',gap:'0.5rem',margin:'0.625rem 0'}}>
            {FEELINGS.map(f => <button key={f.key} type="button" aria-pressed={feeling === f.key} onClick={() => setFeeling(f.key)} style={feeling === f.key ? goStyle : quietStyle}>{f.label}</button>)}
          </div>
          {chosen && <p role="status" style={{margin:'0 0 0.5rem',color:'#fff'}}>{chosen.reply}</p>}
          <SupportNumbers />
          <AskDavid firstName={firstName} />
        </div>
      )}
    </div>
  );
}

export { SamFace, SamName, SamHelp, SamNotice, SamTodo, SamFeelings, SupportNumbers, AskDavid };
