import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// Camera inside the app. Opening the phone's own camera app puts DOB Live in the
// background, and a phone short of memory then closes it and loses the photo ("Unable to
// complete previous operation due to low memory"). Taking the photo here avoids leaving the app.
export default function InAppCamera({ onShot, onClose, onUsePhoneCamera, fallbackLabel = 'Use phone camera instead' }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [state, setState] = useState('starting'); // starting | live | blocked | failed
  const [torchAvail, setTorchAvail] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const stop = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(stream => {
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) { v.srcObject = stream; v.play().catch(() => {}); }
        try { if (stream.getVideoTracks()[0]?.getCapabilities?.().torch) setTorchAvail(true); } catch {}
        setState('live');
      })
      .catch(err => { if (!cancelled) setState(err?.name === 'NotAllowedError' ? 'blocked' : 'failed'); });
    // The phone takes the camera away when the app is backgrounded or the screen locks
    const onHidden = () => { if (document.visibilityState !== 'visible') onClose(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onHidden); stop(); };
  }, []);

  function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    track.applyConstraints({ advanced: [{ torch: next }] }).then(() => setTorchOn(next)).catch(() => setTorchAvail(false));
  }

  function shoot() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const frame = document.createElement('canvas'); frame.width = v.videoWidth; frame.height = v.videoHeight;
    frame.getContext('2d').drawImage(v, 0, 0);
    onShot(frame);
  }

  const round = { width:52, height:52, borderRadius:'50%', border:'1px solid rgba(255,255,255,0.25)', background:'rgba(255,255,255,0.1)', color:'#fff', fontSize:'20px', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center' };
  return (
    <div style={{position:'fixed',inset:0,background:'#000',zIndex:10000,display:'flex',flexDirection:'column'}}>
      <div style={{flex:1,minHeight:0,position:'relative',display:'flex',alignItems:'center',justifyContent:'center'}}>
        <video ref={videoRef} autoPlay playsInline muted style={{width:'100%',height:'100%',objectFit:'contain',display:state==='live'?'block':'none'}} />
        {state === 'starting' && <div style={{color:'rgba(255,255,255,0.6)',fontSize:'14px'}}>Opening camera…</div>}
        {(state === 'blocked' || state === 'failed') && (
          <div style={{padding:'24px',textAlign:'center',maxWidth:'340px'}}>
            <div style={{color:'#fff',fontSize:'15px',fontWeight:700,marginBottom:'8px'}}>{state === 'blocked' ? 'Camera is blocked for this app' : 'Could not open the camera here'}</div>
            <div style={{color:'rgba(255,255,255,0.6)',fontSize:'13px',lineHeight:1.5,marginBottom:'18px'}}>
              {state === 'blocked' ? 'Allow Camera for DOB Live in your phone settings to take photos here. For now you can use the phone camera instead.' : 'You can use the phone camera instead.'}
            </div>
            <button onClick={onUsePhoneCamera} style={{width:'100%',padding:'14px',background:'#16a34a',border:'none',borderRadius:'10px',color:'#fff',fontSize:'15px',fontWeight:700,cursor:'pointer'}}>USE PHONE CAMERA</button>
          </div>
        )}
      </div>
      <div style={{flexShrink:0,padding:'14px 22px calc(18px + env(safe-area-inset-bottom))',background:'#000'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
          <button onClick={onClose} aria-label="Close camera" style={round}>×</button>
          <button onClick={shoot} disabled={state !== 'live'} aria-label="Take photo"
            style={{width:74,height:74,borderRadius:'50%',background:'#fff',border:'5px solid rgba(255,255,255,0.35)',backgroundClip:'padding-box',cursor:state==='live'?'pointer':'default',opacity:state==='live'?1:0.3}} />
          {torchAvail
            ? <button onClick={toggleTorch} aria-label="Torch" style={{...round, background:torchOn?'#fbbf24':round.background, color:torchOn?'#0b1222':'#fff'}}>🔦</button>
            : <div style={{width:52}} />}
        </div>
        {state === 'live' && (
          <button onClick={onUsePhoneCamera} style={{display:'block',margin:'12px auto 0',background:'none',border:'none',color:'rgba(255,255,255,0.45)',fontSize:'12px',textDecoration:'underline',cursor:'pointer'}}>
            {fallbackLabel}
          </button>
        )}
      </div>
    </div>
  );
}

// Turns a frame from the in-app camera into a JPEG file, ready for the normal upload.
export function frameToFile(frame) {
  const scale = Math.min(1, 1600 / Math.max(frame.width, frame.height));
  const out = document.createElement('canvas');
  out.width = Math.round(frame.width * scale); out.height = Math.round(frame.height * scale);
  out.getContext('2d').drawImage(frame, 0, 0, out.width, out.height);
  frame.width = 0; frame.height = 0;
  return new Promise((resolve, reject) => out.toBlob(b => {
    out.width = 0; out.height = 0;
    if (b) resolve(new File([b], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' })); else reject(new Error('Could not process photo'));
  }, 'image/jpeg', 0.85));
}

// For an "add photo" button that used to open the phone's camera through a file input.
// Returns [openCamera, cameraSheet]: call openCamera from the button and render cameraSheet.
// Photos taken here are passed to the same handler as the file input, so the upload is unchanged.
export function useInAppCamera(inputRef, onInputChange, fallbackLabel) {
  const [open, setOpen] = useState(false);
  const openCamera = () => { if (navigator.mediaDevices?.getUserMedia) setOpen(true); else inputRef.current?.click(); };
  const cameraSheet = open ? createPortal(
    <InAppCamera fallbackLabel={fallbackLabel}
      onShot={async frame => {
        setOpen(false);
        try { onInputChange({ target: { files: [await frameToFile(frame)], value: '' } }); }
        catch { alert('Could not read that photo. Please try again.'); }
      }}
      onClose={() => setOpen(false)}
      onUsePhoneCamera={() => { setOpen(false); inputRef.current?.click(); }} />, document.body) : null;
  return [openCamera, cameraSheet];
}
