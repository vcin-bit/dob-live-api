import React, { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../lib/api';

const CHECK_EVERY = 60;  // minutes from the last check, the same as services/safetyChecks.js
const WARN_BEFORE = 5;
const RING_WARN_MS = 60 * 1000;
const RING_DUE_MS = 20 * 1000;
const QUIET_MS = 5 * 60 * 1000;
const TYPING_MS = 60 * 1000;    // an open PIN box only holds the sound off this long after the last key
const ASK_MS = 5 * 60 * 1000;   // how often the server is asked: a check on this phone moves the clock at once
const ASK_AGAIN_MS = 60 * 1000;
const SOS_KEY = 'dob_sos_quiet';

// Where the officer is, or nothing after 3 seconds. The phone's own time limit doesn't run while its
// "allow location?" question is unanswered, and an SOS or safety check must never wait on that.
export function quickPosition() {
  return Promise.race([
    new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 3000 })),
    new Promise((_, reject) => setTimeout(() => reject(new Error('No location in time')), 3000)),
  ]);
}

// Phones only let a page make a sound after a tap, so one player is kept and woken on each tap.
let audio = null;
function wakeAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch {}
}

// Stops anything sounding now, and drops the player so nothing is left to finish on the next tap.
function stopSound() {
  try { navigator.vibrate?.(0); window.speechSynthesis?.cancel(); } catch {}
  try { audio?.close().catch(() => {}); } catch {}
  audio = null;
}

// Kept on the phone so closing and opening the app can't bring the sound back after an SOS.
function savedSos(shiftId) {
  try { const s = JSON.parse(localStorage.getItem(SOS_KEY)); return s?.shiftId === shiftId ? s.time : 0; } catch { return 0; }
}
function saveSos(shiftId, time) {
  try { time ? localStorage.setItem(SOS_KEY, JSON.stringify({ shiftId, time })) : localStorage.removeItem(SOS_KEY); } catch {}
}

function ring() {
  try { navigator.vibrate?.([400, 200, 400, 200, 400]); } catch {}
  wakeAudio();
  if (audio?.state !== 'running') return; // not allowed yet: don't queue up beeps for later
  [0, 0.45, 0.9].forEach(wait => {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + wait;
    tone.type = 'square'; tone.frequency.value = 1000;
    volume.gain.setValueAtTime(0.6, at); volume.gain.setValueAtTime(0, at + 0.3);
    tone.connect(volume); volume.connect(audio.destination);
    tone.start(at); tone.stop(at + 0.35);
  });
}

// The safety check clock for the whole officer app, so every screen warns, not only Home.
export function useSafetyCheck(user, shift) {
  const [last, setLast] = useState(null);     // { shiftId, time }: the latest check, or the shift start
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [typedAt, setTypedAt] = useState(0);
  const [quietUntil, setQuietUntil] = useState(0);
  const [sos, setSos] = useState(null);       // { shiftId, time }: an SOS silences everything until the next check
  const needed = !!shift && shift.check_calls_required !== false;
  const shiftId = needed ? shift.id : null;
  const shiftStart = needed ? (shift.checked_in_at || shift.start_time) : null;

  const record = useCallback(time => setLast(prev =>
    (prev?.shiftId === shiftId && prev.time >= time ? prev : { shiftId, time })), [shiftId]);

  useEffect(() => {
    if (!shiftId || !shiftStart) return;
    let live = true, t;
    const load = async () => {
      let wait = ASK_MS;
      try {
        const res = await api.logs.list({ officer_id: user.id, log_type: 'WELFARE_CHECK', from: new Date(shiftStart).toISOString(), limit: 20 });
        const check = (res.data || []).find(l => l.type_data?.check_call === true && !l.type_data?.missed_check);
        if (live) record(new Date(check ? check.occurred_at : shiftStart).getTime());
      } catch { wait = ASK_AGAIN_MS; } // no signal: carry on from the last check we know about
      if (live) t = setTimeout(load, wait);
    };
    load();
    return () => { live = false; clearTimeout(t); };
  }, [shiftId, shiftStart, user?.id, record]);

  useEffect(() => {
    if (!shiftId) return;
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 5000);
    document.addEventListener('visibilitychange', tick);
    document.addEventListener('pointerdown', wakeAudio);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); document.removeEventListener('pointerdown', wakeAudio); };
  }, [shiftId]);

  const known = !!shiftId && last?.shiftId === shiftId;
  const left = known ? CHECK_EVERY - (now - last.time) / 60000 : null;
  const warning = known && left <= WARN_BEFORE;
  const due = known && left <= 0;
  const sosAt = sos?.shiftId === shiftId ? sos.time : savedSos(shiftId);
  const sosQuiet = !!sosAt && !(known && last.time > sosAt);
  const quiet = sosQuiet || now < quietUntil;
  const typing = open && now - typedAt < TYPING_MS;

  useEffect(() => {
    if (!warning || quiet || typing) return;
    ring();
    const t = setInterval(ring, due ? RING_DUE_MS : RING_WARN_MS);
    return () => clearInterval(t);
  }, [warning, due, quiet, typing]);

  return {
    minsLeft: known ? Math.max(0, Math.ceil(left)) : null,
    minsLate: due ? Math.floor(-left) : 0,
    warning, due, quiet, open, sosQuiet,
    start: () => { setNow(Date.now()); setTypedAt(Date.now()); setOpen(true); },
    typed: () => { setNow(Date.now()); setTypedAt(Date.now()); },
    close: () => setOpen(false),
    hush: () => { setNow(Date.now()); setQuietUntil(Date.now() + QUIET_MS); stopSound(); },
    // Before an SOS is sent: a beep could give away an officer who is hiding.
    silenceForSos: () => { stopSound(); const time = Date.now(); saveSos(shiftId, time); setSos({ shiftId, time }); },
    done: () => { setNow(Date.now()); setQuietUntil(0); saveSos(null, 0); setSos({ shiftId, time: 0 }); record(Date.now()); setOpen(false); },
  };
}

export function SafetyCheckNudge({ user, site, shift, safety }) {
  const [pin, setPin] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const hide = useRef(null);
  useEffect(() => { if (safety.open) setPin(''); }, [safety.open]);
  useEffect(() => () => clearTimeout(hide.current), []);

  async function confirm() {
    setSending(true);
    let lat, lng;
    try { const p = await quickPosition(); lat = p.coords.latitude; lng = p.coords.longitude; } catch {}
    try {
      await api.escalation.checkCall({ pin, site_id: site?.id, shift_id: shift?.id, lat, lng });
      safety.done();
      setConfirmed(true);
      hide.current = setTimeout(() => setConfirmed(false), 3000);
    } catch (e) {
      alert(e.message || 'Invalid PIN');
    } finally { setSending(false); }
  }

  const late = safety.minsLate > 0;
  return (
    <>
      {safety.warning && (
        <div role="alert" style={{flexShrink:0,padding:'0.75rem 1rem',background: safety.due ? '#b91c1c' : '#b45309',display:'flex',gap:'0.5rem',alignItems:'stretch'}}>
          <button onClick={safety.start} style={{flex:1,padding:'0.75rem',background:'#fff',border:'none',borderRadius:'10px',color: safety.due ? '#b91c1c' : '#92400e',cursor:'pointer',textAlign:'center'}}>
            <div style={{fontSize:'1.0625rem',fontWeight:800}}>Do your safety check</div>
            <div style={{fontSize:'0.8125rem',fontWeight:600}}>
              {late ? `${safety.minsLate} min${safety.minsLate !== 1 ? 's' : ''} late` : safety.due ? 'Due now' : `Due in ${safety.minsLeft} min${safety.minsLeft !== 1 ? 's' : ''}`}
            </div>
          </button>
          <button onClick={safety.hush} disabled={safety.quiet} style={{padding:'0 0.75rem',background:'transparent',border:'1.5px solid rgba(255,255,255,0.6)',borderRadius:'10px',color:'#fff',fontSize:'0.75rem',fontWeight:700,cursor:'pointer'}}>
            {safety.quiet ? <>Sound<br/>off</> : <>Quiet<br/>5 mins</>}
          </button>
        </div>
      )}

      {/* Check Call PIN Modal */}
      {safety.open && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.75)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center',padding:'1rem'}}>
          <div style={{background:'#0f1929',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'16px',padding:'1.5rem',width:'100%',maxWidth:'320px',textAlign:'center'}}>
            <div style={{fontSize:'16px',fontWeight:700,color:'#fff',marginBottom:'4px'}}>Safety Check</div>
            <div style={{fontSize:'13px',color:'rgba(255,255,255,0.4)',marginBottom:'20px'}}>Enter your PIN to confirm</div>
            <input type="text" inputMode="numeric" maxLength={4} value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g,'')); safety.typed(); }}
              autoFocus aria-label="Safety check PIN" placeholder="● ● ● ●"
              style={{width:'100%',background:'rgba(255,255,255,0.07)',border:'1.5px solid rgba(59,130,246,0.3)',borderRadius:'10px',padding:'16px',fontSize:'28px',color:'#fff',textAlign:'center',letterSpacing:'0.5em',boxSizing:'border-box',fontFamily:'monospace'}} />
            <div style={{display:'flex',gap:'8px',marginTop:'16px'}}>
              <button onClick={safety.close}
                style={{flex:1,padding:'13px',background:'rgba(255,255,255,0.07)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'10px',color:'rgba(255,255,255,0.6)',fontSize:'14px',fontWeight:600,cursor:'pointer'}}>Cancel</button>
              <button disabled={pin.length !== 4 || sending} onClick={confirm}
                style={{flex:2,padding:'13px',background:'rgba(74,222,128,0.15)',border:'1.5px solid rgba(74,222,128,0.4)',borderRadius:'10px',color:'#4ade80',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity: pin.length === 4 ? 1 : 0.5}}>
                {sending ? 'Verifying...' : 'Confirm'}
              </button>
            </div>
            {!user.safe_pin && (
              <div style={{marginTop:'12px',fontSize:'11px',color:'#f59e0b'}}>No PIN set — go to Profile to set your safe & duress PINs</div>
            )}
          </div>
        </div>
      )}

      {confirmed && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:'#0f1929',borderRadius:'16px',padding:'2rem 3rem',textAlign:'center'}}>
            <div style={{fontSize:'3rem',marginBottom:'0.5rem'}}>✓</div>
            <div style={{fontSize:'18px',fontWeight:700,color:'#4ade80',marginBottom:'4px'}}>Safety Check Confirmed</div>
            <div style={{fontSize:'13px',color:'rgba(255,255,255,0.4)'}}>Logged at {new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'})}</div>
          </div>
        </div>
      )}
    </>
  );
}
