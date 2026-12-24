import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { SamFace, SamName, SamTodo, SamFeelings, SupportNumbers, AskDavid, SamNotice } from './Sam';

// Button for Sam, the AI assistant that answers Ask Control. On the home screen it shows only at sites where it is switched on.
// With offDuty it is shown before going on duty, and is not about any site.
function AskControlTile({ site, offDuty }) {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    setEnabled(false);
    if (!site?.id && !offDuty) return;
    let cancelled = false;
    api.control.status(offDuty ? null : site.id).then(res => { if (!cancelled) setEnabled(!!res.enabled); }).catch(() => {});
    return () => { cancelled = true; };
  }, [site?.id, offDuty]);

  if (!enabled) return null;
  return (
    <Link to="/control" style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'0.875rem',background:'rgba(59,130,246,0.1)',border:'1px solid rgba(59,130,246,0.3)',borderRadius:'10px',textDecoration:'none',textAlign:'left',marginBottom:'0.625rem'}}>
      <div style={{display:'flex',alignItems:'center',gap:'0.5rem'}}>
        <SamFace size={40} />
        <div>
          <SamName size="0.875rem">Ask Sam</SamName>
          <div style={{fontSize:'0.6875rem',color:'rgba(255,255,255,0.35)'}}>{offDuty ? 'Off duty? You can still ask here, 24 hours' : 'Not sure what to do? Ask here, 24 hours'}</div>
        </div>
      </div>
      <span style={{color:'rgba(255,255,255,0.2)',fontSize:'1rem'}}>›</span>
    </Link>
  );
}


// The officer's chat with the control room. Type a question or hold the microphone and speak.
function AskControlScreen({ user, site, offDuty }) {
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState(null);
  const [noticeRead, setNoticeRead] = useState(false);
  const recognitionRef = useRef(null);
  const bottomRef = useRef(null);
  const SpeechRecognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

  useEffect(() => {
    if (!site?.id && !offDuty) return;
    api.control.history(offDuty ? null : site.id).then(res => setMessages(res.data || [])).catch(() => {});
  }, [site?.id, offDuty]);

  // With no messages yet, stay at the top so the to-do list can be read from its start
  useEffect(() => { if (messages.length || sending) bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  useEffect(() => () => { try { recognitionRef.current?.stop(); } catch {} }, []);

  async function send(urgent) {
    const question = text.trim();
    if (!question || sending) return;
    setError(null);
    setSending(true);
    try {
      const res = await api.control.ask(offDuty ? undefined : site.id, question, urgent === true);
      setMessages(prev => [...prev, res.data]);
      setText('');
    } catch (e) { setError(e.details?.message || 'That did not go through, and nobody has been told. If anyone is in danger, call 999. If it cannot wait, ring the office on 0121 751 9038.'); }
    finally { setSending(false); }
  }

  function toggleMic() {
    if (!SpeechRecognition) return;
    if (listening) { try { recognitionRef.current?.stop(); } catch {} return; }
    const rec = new SpeechRecognition();
    rec.lang = 'en-GB';
    rec.interimResults = true;
    rec.continuous = false;
    const before = text ? text.trim() + ' ' : '';
    rec.onresult = e => setText(before + Array.from(e.results).map(r => r[0].transcript).join(' '));
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    try { rec.start(); setListening(true); } catch { setListening(false); }
  }

  if (!site && !offDuty) return <div style={{padding:'3rem 1.25rem',textAlign:'center',color:'rgba(255,255,255,0.3)',fontSize:'0.875rem'}}>Select a site first</div>;

  return (
    <div style={{display:'flex',flexDirection:'column',height:'calc(100dvh - 9.5rem - env(safe-area-inset-bottom, 0px))',padding:'0.75rem 1rem 0'}}>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'0.5rem'}}>
        <div style={{display:'flex',alignItems:'center',gap:'0.625rem'}}>
          <SamFace size={48} />
          <div>
            <SamName size="1.0625rem">Sam</SamName>
            <div style={{fontSize:'0.6875rem',color:'rgba(255,255,255,0.4)'}}>I'm an AI. If I can't sort it, I let David know.</div>
          </div>
        </div>
        <button onClick={() => navigate('/')} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'0.8125rem',cursor:'pointer'}}>Close</button>
      </div>

      <div style={{padding:'0.625rem 0.75rem',background:'rgba(239,68,68,0.12)',border:'1px solid rgba(239,68,68,0.35)',borderRadius:'8px',fontSize:'0.75rem',fontWeight:600,color:'#fca5a5',marginBottom:'0.625rem'}}>
        In danger, or a crime or fire in progress? Call 999 first.
        <div style={{fontWeight:400,marginTop:'0.25rem',color:'rgba(255,255,255,0.7)'}}>Need to talk to someone? Samaritans, free, any time: <a href="tel:116123" style={{color:'#fff',fontWeight:700}}>116 123</a>. Replies here are automatic. Nobody is watching this chat.</div>
      </div>

      <div style={{flex:1,overflowY:'auto',display:'flex',flexDirection:'column',gap:'0.625rem',paddingBottom:'0.5rem'}}>
        {!noticeRead && <SamNotice onRead={() => setNoticeRead(true)} />}
        {noticeRead && <SamTodo offDuty={!!offDuty} firstName={user.first_name} />}
        <SamFeelings firstName={user.first_name} />
        {noticeRead && messages.length === 0 && !sending && (
          <div style={{textAlign:'center',padding:'0.75rem 0.5rem',color:'rgba(255,255,255,0.6)',fontSize:'0.8125rem',lineHeight:1.6}}>
            {offDuty
              ? `Hi ${user.first_name}, I'm Sam. Ask about your shifts, uniform, holiday or the app. I answer day and night. If I don't know, I email it to David with your words. For questions about a site, ask once you are on duty.`
              : `Hi ${user.first_name}, I'm Sam. Ask anything about this site or the app, for example "what do I do if a contractor arrives?" I answer from the Assignment Instructions. If I don't know, I email it to David with your words.`}
            <div style={{marginTop:'0.625rem'}}>We try not to save anything you type about how you're feeling. An AI company's computer reads what you type so I can answer. I tell David if you ask me to, or if I think someone may be in danger.</div>
          </div>
        )}
        {messages.map((m, i) => (
          <React.Fragment key={m.id || i}>
            <div style={{alignSelf:'flex-end',maxWidth:'85%',padding:'0.625rem 0.75rem',background:'#1a52a8',borderRadius:'12px 12px 2px 12px',color:'#fff',fontSize:'0.875rem',lineHeight:1.5}}>{m.question}</div>
            <div style={{alignSelf:'flex-start',maxWidth:'90%',padding:'0.625rem 0.75rem',background: m.outcome === 'urgent' ? 'rgba(239,68,68,0.12)' : 'rgba(255,255,255,0.06)',border:`1px solid ${m.outcome === 'urgent' ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.1)'}`,borderRadius:'12px 12px 12px 2px',fontSize:'0.875rem',lineHeight:1.55}}>
              <div style={{color:'rgba(255,255,255,0.85)',whiteSpace:'pre-wrap'}}>{m.answer}</div>
              {m.source && m.outcome === 'answered' && <div style={{marginTop:'0.375rem',fontSize:'0.6875rem',color:'#60a5fa'}}>From: {m.source}</div>}
              {m.outcome === 'office' && m.told && <div style={{marginTop:'0.375rem',fontSize:'0.75rem',fontWeight:600,color:'#fbbf24'}}>Emailed to David. He will come back to you.</div>}
              {m.support && <div style={{color:'rgba(255,255,255,0.85)'}}><SupportNumbers /><AskDavid firstName={user.first_name} /></div>}
            </div>
            {(m.reminders || []).length > 0 && (
              <div style={{alignSelf:'flex-start',maxWidth:'90%',padding:'0.625rem 0.75rem',background:'rgba(245,158,11,0.08)',border:'1px solid rgba(245,158,11,0.25)',borderRadius:'12px 12px 12px 2px',fontSize:'0.8125rem',lineHeight:1.55,color:'rgba(255,255,255,0.75)'}}>
                <div style={{fontWeight:600,color:'#fbbf24',marginBottom:'0.25rem'}}>When you have a quiet minute, one small thing:</div>
                {m.reminders.map((r, j) => <div key={j} style={{marginTop:'0.25rem'}}>{r}</div>)}
                <div style={{marginTop:'0.375rem'}}>Thank you.</div>
              </div>
            )}
          </React.Fragment>
        ))}
        {sending && <div style={{alignSelf:'flex-start',padding:'0.625rem 0.75rem',color:'rgba(255,255,255,0.4)',fontSize:'0.8125rem'}}>Sam is checking the instructions…</div>}
        <div ref={bottomRef} />
      </div>

      {error && <div style={{background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',borderRadius:'8px',padding:'0.5rem 0.75rem',fontSize:'0.75rem',color:'#fca5a5',marginBottom:'0.5rem'}}>{error}</div>}

      <div style={{display:'flex',gap:'0.5rem',alignItems:'flex-end',padding:'0.5rem 0 0.75rem'}}>
        {SpeechRecognition && (
          <button onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak your question'}
            style={{width:'2.75rem',height:'2.75rem',flexShrink:0,borderRadius:'50%',border:`1.5px solid ${listening ? '#ef4444' : 'rgba(255,255,255,0.15)'}`,background: listening ? 'rgba(239,68,68,0.2)' : 'rgba(255,255,255,0.07)',color:'#fff',fontSize:'1.125rem',cursor:'pointer'}}>
            {listening ? '■' : '🎤'}
          </button>
        )}
        <textarea value={text} onChange={e => setText(e.target.value)} rows={2} maxLength={1000}
          placeholder={listening ? 'Listening…' : 'Type your question'}
          style={{flex:1,padding:'0.625rem',background:'rgba(255,255,255,0.07)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'10px',color:'#fff',fontSize:'1rem',resize:'none',boxSizing:'border-box',fontFamily:'inherit'}} />
        <div style={{display:'flex',flexDirection:'column',gap:'0.375rem',flexShrink:0}}>
          <button onClick={() => send(false)} disabled={sending || !text.trim() || !noticeRead}
            style={{padding:'0.5rem 0.875rem',background:'#1a52a8',border:'none',borderRadius:'8px',color:'#fff',fontSize:'0.8125rem',fontWeight:700,cursor:'pointer',opacity: sending || !text.trim() || !noticeRead ? 0.5 : 1}}>Send</button>
          <button onClick={() => { if (window.confirm('Send this as URGENT? I will text and ring David straight away. If anyone is in danger, call 999 first.')) send(true); }} disabled={sending || !text.trim()}
            style={{padding:'0.375rem 0.5rem',background:'rgba(239,68,68,0.15)',border:'1px solid rgba(239,68,68,0.4)',borderRadius:'8px',color:'#fca5a5',fontSize:'0.6875rem',fontWeight:700,cursor:'pointer',opacity: sending || !text.trim() ? 0.5 : 1}}>Urgent</button>
        </div>
      </div>
    </div>
  );
}

export { AskControlTile, AskControlScreen };
