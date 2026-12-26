import { NoLocationNote } from './NoLocationNote';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { compressImage, isImage } from '../lib/imageUtils';
import InAppCamera, { useInAppCamera } from './InAppCamera';

async function fetchW3W(lat, lng) {
  const key = import.meta.env.VITE_W3W_API_KEY;
  if (!key || !lat || !lng) return null;
  try {
    const res = await fetch(`https://api.what3words.com/v3/convert-to-3wa?coordinates=${lat}%2C${lng}&language=en&format=json&key=${key}`);
    const data = await res.json();
    return data.words || null;
  } catch { return null; }
}

// Stamps the date, time, site and GPS position onto a patrol photo, like a timestamp
// camera app, and shrinks it so it uploads quickly on a weak signal.
// `source` is a frame from the in-app camera (a canvas) or a file from the phone's camera.
async function stampPhoto(source, siteName, pos, takenAt) {
  const fromCamera = typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement;
  const url = fromCamera ? null : URL.createObjectURL(source);
  let img = null, canvas = null;
  try {
    if (!fromCamera) img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const sw = fromCamera ? source.width : img.naturalWidth, sh = fromCamera ? source.height : img.naturalHeight;
    const scale = Math.min(1, 1600 / Math.max(sw, sh));
    const w = Math.round(sw * scale), h = Math.round(sh * scale);
    canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(fromCamera ? source : img, 0, 0, w, h);
    const lines = [
      takenAt.toLocaleString('en-GB', { weekday:'short', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:'Europe/London' }),
      siteName || '',
      pos ? `${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}${pos.accuracy ? ` (±${Math.round(pos.accuracy)}m)` : ''}` : 'No GPS fix',
    ].filter(Boolean);
    const fs = Math.max(16, Math.round(w / 36));
    const pad = Math.round(fs * 0.6), lh = Math.round(fs * 1.3);
    const boxH = lines.length * lh + pad * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, h - boxH, w, boxH);
    ctx.font = `600 ${fs}px -apple-system, 'Segoe UI', Arial, sans-serif`;
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillStyle = '#fff';
    lines.forEach((t, i) => ctx.fillText(t, w - pad, h - pad - (lines.length - 1 - i) * lh));
    return await new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not process photo'))), 'image/jpeg', 0.82));
  } finally {
    if (url) URL.revokeObjectURL(url);
    // Hand the picture memory back straight away. Phones were running out of memory
    // after many photos in one patrol because the browser held on to every picture.
    if (img) img.src = '';
    if (fromCamera) { source.width = 0; source.height = 0; }
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

// Distance in metres between two GPS positions
function metresBetween(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat/2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng/2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(h)));
}

// ── Spoken patrol guidance ───────────────────────────────────────────────────
// The officer should be told where to go and when they have arrived, not have to work it
// out from the screen. Phones only allow sound after a tap, so it is switched on by the
// Start Patrol tap (or the first tap on the screen when a patrol is already running).
const SOUND_KEY = 'dob_patrol_sound';
let audioCtx = null;
function unlockPatrolSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !audioCtx) audioCtx = new AC();
    if (audioCtx?.state === 'suspended') audioCtx.resume();
    if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); }
  } catch {}
}
function playTones(tones) {
  try {
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    let t = audioCtx.currentTime + 0.02;
    tones.forEach(([freq, secs]) => {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.9, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + secs);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t); osc.stop(t + secs + 0.02);
      t += secs + 0.06;
    });
  } catch {}
}
function sayAloud(text, { delay = 0 } = {}) {
  try {
    if (!window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB'; u.rate = 0.95; u.volume = 1;
    setTimeout(() => { try { window.speechSynthesis.speak(u); } catch {} }, delay);
  } catch {}
}
const ARRIVED_TONES = [[660, 0.16], [880, 0.28]];
const CRITICAL_TONES = [[988, 0.22], [740, 0.22], [988, 0.22], [740, 0.22], [988, 0.4]];

export default function PatrolScreen({ user, site, shift, sosQuiet, onPatrolEnded }) {
  const navigate = useNavigate();
  const watchRef = useRef(null);

  // ── Patrol photos: snap, stamp, and upload without leaving the patrol ──
  const photoInputRef = useRef(null);
  const photoQueueRef = useRef([]);      // photos saved by the officer but not yet uploaded
  const photoWorkingRef = useRef(false);
  const [photoDraft, setPhotoDraft] = useState(null); // { blob, preview, takenAt, pos }
  const [photoNote, setPhotoNote] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoStats, setPhotoStats] = useState({ saved: 0, waiting: 0 });

  async function processPhotoQueue() {
    if (photoWorkingRef.current) return;
    photoWorkingRef.current = true;
    try {
      // One at a time, oldest first. A failure leaves the photo queued for the next retry.
      while (photoQueueRef.current.length) {
        const item = photoQueueRef.current[0];
        try {
          if (!item.url) {
            const API = import.meta.env.VITE_API_URL || 'https://dob-live-api.onrender.com';
            const token = await window.__clerkGetToken?.() || '';
            const fd = new FormData(); fd.append('file', item.blob, `patrol-${Date.now()}.jpg`);
            const r = await fetch(`${API}/api/patrols/media/upload`, { method: 'POST', body: fd, headers: { Authorization: `Bearer ${token}` } });
            if (!r.ok) throw new Error(`Upload failed: ${r.status}`);
            const d = await r.json();
            if (!d.url) throw new Error('Upload failed');
            item.url = d.url;
          }
          await api.patrols.addPhoto(item.sessionId, { url: item.url, taken_at: item.takenAt, lat: item.pos?.lat, lng: item.pos?.lng, note: item.note });
          photoQueueRef.current.shift();
          setPhotoStats(s => ({ saved: s.saved + 1, waiting: photoQueueRef.current.length }));
        } catch (err) { console.error('Patrol photo upload failed, will retry:', err.message); break; }
      }
    } finally { photoWorkingRef.current = false; }
  }

  // Retry anything still waiting (for example after a patch of no signal)
  useEffect(() => {
    const t = setInterval(() => { if (photoQueueRef.current.length) processPhotoQueue(); }, 15000);
    return () => clearInterval(t);
  }, []);

  const [camOpen, setCamOpen] = useState(false);

  async function preparePhoto(source) {
    setPhotoBusy(true);
    try {
      const takenAt = new Date();
      const pos = currentPos ? { ...currentPos } : null;
      const blob = await stampPhoto(source, site?.name, pos, takenAt);
      setPhotoNote('');
      setPhotoDraft({ blob, preview: URL.createObjectURL(blob), takenAt, pos });
    } catch (err) { alert('Could not read that photo. Please try again.'); }
    finally { setPhotoBusy(false); }
  }

  function onPhotoPicked(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) preparePhoto(file);
  }

  function onCameraShot(frame) {
    setCamOpen(false);
    preparePhoto(frame);
  }

  function openPhotoCamera() {
    if (navigator.mediaDevices?.getUserMedia) setCamOpen(true);
    else photoInputRef.current?.click();
  }

  function closePhotoDraft() {
    if (photoDraft?.preview) URL.revokeObjectURL(photoDraft.preview);
    setPhotoDraft(null); setPhotoNote('');
  }

  function savePhoto() {
    if (!photoDraft || !session?.id) return;
    photoQueueRef.current.push({ sessionId: session.id, blob: photoDraft.blob, takenAt: photoDraft.takenAt.toISOString(), pos: photoDraft.pos, note: photoNote.trim(), url: null });
    setPhotoStats(s => ({ ...s, waiting: photoQueueRef.current.length }));
    closePhotoDraft();
    processPhotoQueue();
  }

  const [allRoutes, setAllRoutes] = useState([]);
  const [route, setRoute] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(''); // '' = free roam
  const [showRouteSelector, setShowRouteSelector] = useState(false);
  const [session, setSession] = useState(null);
  const [completedCps, setCompletedCps] = useState([]);
  const [currentPos, setCurrentPos] = useState(null);
  const [gpsError, setGpsError] = useState(null);
  const [showReport, setShowReport] = useState(false);
  const [showOccurrence, setShowOccurrence] = useState(false);
  const [showCheckpointModal, setShowCheckpointModal] = useState(false);
  const [checkpointSaving, setCheckpointSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [patrolStarted, setPatrolStarted] = useState(false);
  const [isRoutePlanner, setIsRoutePlanner] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [plannerMode, setPlannerMode] = useState(false);
  const [mapType, setMapType] = useState('satellite');
  const [showNextCpGuide, setShowNextCpGuide] = useState(true);
  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerRef = useRef(null);
  const accuracyRef = useRef(null);
  const routeLayerRef = useRef(null);
  const guideLineRef = useRef(null);
  const followRef = useRef(true);
  const framedForRef = useRef(null);
  const [mapReady, setMapReady] = useState(0);
  const [following, setFollowing] = useState(true);
  const [mapBig, setMapBig] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState(null);
  const [soundOn, setSoundOn] = useState(() => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } });
  const soundOnRef = useRef(soundOn);
  const announcedRef = useRef({ arrived: null, next: null, finished: false });

  function toggleSound() {
    const on = !soundOn;
    setSoundOn(on); soundOnRef.current = on;
    try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch {}
    if (on && sosQuiet) unlockPatrolSound();
    else if (on) { unlockPatrolSound(); playTones(ARRIVED_TONES); sayAloud('Patrol guidance is on.', { delay: 500 }); }
    else { try { window.speechSynthesis?.cancel(); } catch {} }
  }

  // A patrol picked up part-way through has had no Start Patrol tap — switch sound on at the first touch
  useEffect(() => {
    const unlock = () => unlockPatrolSound();
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => { document.removeEventListener('pointerdown', unlock); try { window.speechSynthesis?.cancel(); } catch {} };
  }, []);

  // Load Leaflet + GPS
  useEffect(() => {
    if (!document.getElementById('patrol-map-css')) {
      const st = document.createElement('style');
      st.id = 'patrol-map-css';
      st.textContent = '@keyframes patrolPulse{0%{box-shadow:0 0 0 0 rgba(251,191,36,0.75)}100%{box-shadow:0 0 0 20px rgba(251,191,36,0)}}';
      document.head.appendChild(st);
    }
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css'; link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }
    if (!window.L) {
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = () => initMap();
      document.head.appendChild(script);
    } else {
      setTimeout(() => initMap(), 100);
    }
    return () => {
      if (mapInstanceRef.current) { mapInstanceRef.current.remove(); mapInstanceRef.current = null; }
    };
  }, []);

  function initMap() {
    if (!mapRef.current || mapInstanceRef.current) return;
    const L = window.L;
    const map = L.map(mapRef.current, { zoomControl: false, attributionControl: false });
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 }).addTo(map);
    map.setView([52.48, -1.89], 16);
    L.control.zoom({ position: 'topright' }).addTo(map);
    // Once the officer moves the map by hand, stop moving it for them until they tap Find me
    map.on('dragstart', () => { followRef.current = false; setFollowing(false); });
    mapInstanceRef.current = map;
    setMapReady(n => n + 1);
  }

  // The map is taken off the screen while the Route Planner is open — put it back afterwards
  useEffect(() => {
    if (plannerMode || !window.L || !mapRef.current) return;
    const old = mapInstanceRef.current;
    if (old && old.getContainer() === mapRef.current) return;
    if (old) old.remove();
    mapInstanceRef.current = null; markerRef.current = null; accuracyRef.current = null;
    routeLayerRef.current = null; guideLineRef.current = null; framedForRef.current = null;
    initMap();
  }, [plannerMode]);

  // Show the officer and the next checkpoint together, as close in as will fit both
  function frameMap() {
    const map = mapInstanceRef.current;
    if (!map || !window.L) return;
    const cps = route?.checkpoints ? [...route.checkpoints].sort((a,b) => a.order_index - b.order_index) : [];
    const next = patrolStarted ? cps.find(cp => !completedCps.includes(cp.id)) : null;
    const pts = [];
    if (currentPos) pts.push([currentPos.lat, currentPos.lng]);
    if (next?.lat && next?.lng) pts.push([next.lat, next.lng]);
    // extra room at the bottom so the checkpoint is not hidden behind the distance bar
    if (pts.length === 2) map.fitBounds(pts, { paddingTopLeft: [50,50], paddingBottomRight: [50,105], maxZoom: 20 });
    else if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 19));
    else {
      const all = cps.filter(cp => cp.lat && cp.lng).map(cp => [cp.lat, cp.lng]);
      if (all.length) map.fitBounds(all, { padding: [30,30] });
    }
  }

  function findMe() {
    followRef.current = true; setFollowing(true);
    frameMap();
  }

  function toggleMapSize() {
    setMapBig(b => !b);
    setTimeout(() => { mapInstanceRef.current?.invalidateSize(); if (followRef.current) frameMap(); }, 60);
  }

  function switchMapType(type) {
    setMapType(type);
    const map = mapInstanceRef.current;
    if (!map || !window.L) return;
    map.eachLayer(l => { if (l._url) map.removeLayer(l); });
    if (type === 'satellite') {
      window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 }).addTo(map);
    } else {
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19 }).addTo(map);
    }
  }

  // GPS watch
  useEffect(() => {
    if (!navigator.geolocation) { setGpsError('unsupported'); return; }
    function startWatch() {
      if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = navigator.geolocation.watchPosition(pos => {
        setGpsError(null);
        setCurrentPos({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
      }, err => {
        console.log('GPS error:', err.message);
        setGpsError(err.code === 1 ? 'denied' : 'unavailable');
      }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    }
    startWatch();
    // Phones stop the GPS watch when the screen locks or the app is backgrounded — restart it on return
    const onVisible = () => { if (document.visibilityState === 'visible') startWatch(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    };
  }, []);

  // Keep the screen awake during a patrol so the phone does not lock and stop GPS
  useEffect(() => {
    if (!patrolStarted || !navigator.wakeLock) return;
    let lock = null;
    let cancelled = false;
    const acquire = () => navigator.wakeLock.request('screen')
      .then(l => { if (cancelled) l.release().catch(() => {}); else lock = l; })
      .catch(() => {});
    acquire();
    const onVisible = () => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (lock) lock.release().catch(() => {});
    };
  }, [patrolStarted]);

  // Update map marker when GPS changes
  useEffect(() => {
    if (!currentPos || !mapInstanceRef.current || !window.L) return;
    const L = window.L;
    const map = mapInstanceRef.current;
    const here = [currentPos.lat, currentPos.lng];
    if (!markerRef.current) {
      const icon = L.divIcon({ className:'', html: '<div style="width:22px;height:22px;background:#2563eb;border:3px solid #fff;border-radius:50%;box-shadow:0 0 0 2px #2563eb,0 2px 6px rgba(0,0,0,0.6)"></div><div style="position:absolute;top:-17px;left:50%;transform:translateX(-50%);background:#2563eb;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;white-space:nowrap;border:1px solid #fff">YOU</div>', iconSize:[22,22], iconAnchor:[11,11] });
      // The shaded ring is how far out the phone's GPS could be — you are somewhere inside it
      accuracyRef.current = L.circle(here, { radius: currentPos.accuracy || 0, color:'#3b82f6', weight:1, opacity:0.7, fillColor:'#3b82f6', fillOpacity:0.15, interactive:false }).addTo(map);
      markerRef.current = L.marker(here, { icon, zIndexOffset: 2000, interactive:false }).addTo(map);
      map.setView(here, 19);
    } else {
      markerRef.current.setLatLng(here);
      accuracyRef.current?.setLatLng(here);
      accuracyRef.current?.setRadius(currentPos.accuracy || 0);
    }
  }, [currentPos, mapReady]);

  // GPS pings during patrol
  // Save the first fix straight away, then one point every 10 seconds
  const lastGpsPingRef = useRef({ sessionId: null, at: 0 });
  useEffect(() => {
    if (!session || !patrolStarted || !currentPos) return;
    const last = lastGpsPingRef.current;
    const now = Date.now();
    if (last.sessionId === session.id && now - last.at < 10000) return;
    lastGpsPingRef.current = { sessionId: session.id, at: now };
    api.patrols.gps(session.id, currentPos.lat, currentPos.lng).catch(() => {});
  }, [currentPos, session, patrolStarted]);

  // Load route + session
  useEffect(() => {
    if (!site?.id) return;
    async function load() {
      setLoading(true);
      try {
        const [routesRes, activeRes] = await Promise.allSettled([
          api.patrols.getRoutes(site.id),
          api.patrols.activeSession(site.id),
        ]);
        const routes = (routesRes.status === 'fulfilled' ? routesRes.value : null)?.data || [];
        setAllRoutes(routes);
        if (activeRes.status === 'fulfilled' && activeRes.value?.data) {
          const activeSession = activeRes.value.data;
          setSession(activeSession);
          setPatrolStarted(true);
          setPhotoStats(s => ({ ...s, saved: (activeSession.photos || []).length }));
          // Restore completed checkpoints from session
          const completed = (activeSession.checkpoints_completed || []).map(c => c.checkpoint_id).filter(Boolean);
          setCompletedCps(completed);
          // Restore route if session has one
          if (activeSession.route_id) {
            const matchedRoute = routes.find(r => r.id === activeSession.route_id);
            if (matchedRoute) setRoute(matchedRoute);
          }
        }
        // Don't auto-select a route — let officer choose
        setIsRoutePlanner(user.is_route_planner || ['COMPANY','OPS_MANAGER','SUPER_ADMIN'].includes(user.role));
      } catch (e) { console.error(e); }
      finally { setLoading(false); }
    }
    load();
  }, [site?.id]);

  async function reloadRoute() {
    try {
      const res = await api.patrols.getRoutes(site.id);
      const routes = res.data || [];
      setAllRoutes(routes);
      if (selectedRouteId) setRoute(routes.find(r => r.id === selectedRouteId) || null);
    } catch {}
  }

  function selectRoute(routeId) {
    setSelectedRouteId(routeId);
    setRoute(routeId ? allRoutes.find(r => r.id === routeId) || null : null);
    setShowRouteSelector(false);
  }

  async function startPatrol() {
    if (!site) return;
    if (!currentPos && !window.confirm('No GPS location yet — your patrol route will NOT be recorded.\n\nCheck Location is switched on for this app in your phone settings.\n\nStart the patrol anyway?')) return;
    unlockPatrolSound();
    announcedRef.current = { arrived: null, next: null, finished: false };
    try {
      const res = await api.patrols.startSession(site.id, route?.id);
      setSession(res.data);
      setPatrolStarted(true);
      setPhotoStats({ saved: 0, waiting: photoQueueRef.current.length });
      setCompletedCps([]);
      setShowNextCpGuide(true);
    } catch (e) { alert('Could not start patrol: ' + e.message); }
  }

  async function markCheckpoint(cp) {
    setCompletedCps(prev => prev.includes(cp.id) ? prev : [...prev, cp.id]);
    setShowNextCpGuide(true); // show guide for the next checkpoint
    if (session?.id) {
      try { await api.patrols.checkpoint(session.id, cp.id, cp.name, currentPos?.lat, currentPos?.lng); }
      catch (e) { console.error('Checkpoint sync failed:', e.message); }
    }
  }

  async function endPatrol() {
    // Photos still uploading would be lost when this screen closes — give them a chance first.
    if (photoQueueRef.current.length) {
      await processPhotoQueue();
      const left = photoQueueRef.current.length;
      if (left && !window.confirm(`${left} photo${left > 1 ? 's have' : ' has'} not uploaded yet, probably because of poor signal.\n\nIf you end the patrol now ${left > 1 ? 'they' : 'it'} will be lost.\n\nEnd the patrol anyway?`)) { setShowEndConfirm(false); return; }
      photoQueueRef.current = [];
    }
    try { if (session?.id) await api.patrols.endSession(session.id); }
    catch (e) { console.error('End patrol failed:', e.message); }
    setPatrolStarted(false); setSession(null); setShowEndConfirm(false); setCompletedCps([]);
    onPatrolEnded?.();
    navigate('/');
  }

  // Draw route on map when route loads
  useEffect(() => {
    if (!route?.checkpoints?.length || !mapInstanceRef.current || !window.L) return;
    const L = window.L;
    const map = mapInstanceRef.current;
    const sorted = [...route.checkpoints].sort((a,b) => a.order_index - b.order_index);
    const coords = sorted.filter(cp => cp.lat && cp.lng).map(cp => [cp.lat, cp.lng]);
    if (routeLayerRef.current) { routeLayerRef.current.remove(); routeLayerRef.current = null; }
    if (!coords.length) return;
    const layer = L.layerGroup().addTo(map);
    routeLayerRef.current = layer;
    L.polyline(coords, { color: '#a78bfa', weight: 2, dashArray: '6,3', opacity: 0.6 }).addTo(layer);
    const nextId = patrolStarted ? sorted.find(cp => !completedCps.includes(cp.id))?.id : null;
    sorted.forEach((cp, i) => {
      if (!cp.lat || !cp.lng) return;
      const done = patrolStarted && completedCps.includes(cp.id);
      const isNext = cp.id === nextId;
      // Next checkpoint: big and pulsing (red when it is a critical one). Done: small green tick. Still to come: faded.
      const icon = isNext
        ? L.divIcon({ className:'', html: `<div style="width:36px;height:36px;background:${cp.is_critical ? '#ef4444' : '#fbbf24'};border:3px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:800;color:#0b1222;animation:patrolPulse 1.6s infinite">${i+1}</div>`, iconSize:[36,36], iconAnchor:[18,18] })
        : done
          ? L.divIcon({ className:'', html: '<div style="width:18px;height:18px;background:#16a34a;border:2px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#fff">✓</div>', iconSize:[18,18], iconAnchor:[9,9] })
          : L.divIcon({ className:'', html: `<div style="width:22px;height:22px;background:#a78bfa;border:2px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#0b1222;opacity:${nextId ? 0.55 : 1}${cp.is_critical ? ';box-shadow:0 0 0 3px #ef4444' : ''}">${i+1}</div>`, iconSize:[22,22], iconAnchor:[11,11] });
      L.marker([cp.lat, cp.lng], { icon, zIndexOffset: isNext ? 1000 : done ? -100 : 0 }).addTo(layer).bindPopup(cp.name || `Checkpoint ${i+1}`);
    });
    if (!currentPos && !nextId) map.fitBounds(coords, { padding: [30,30] });
  }, [route, completedCps, patrolStarted, mapReady]);

  const checkpoints = route?.checkpoints ? [...route.checkpoints].sort((a,b) => a.order_index - b.order_index) : [];
  const nextCp = checkpoints.find(cp => !completedCps.includes(cp.id));
  // On a named route, only allow marking the next checkpoint in sequence
  const isNamedRoute = !!route?.id;
  const nextCpDist = patrolStarted && nextCp?.lat && nextCp?.lng ? metresBetween(currentPos, nextCp) : null;
  // Close enough to call it "here": within 12 metres, or within the phone's own GPS error
  const atNextCp = nextCpDist != null && nextCpDist <= Math.max(12, Math.min(currentPos?.accuracy || 0, 30));
  const gpsWeak = !!currentPos && currentPos.accuracy > 25;
  const nextCpCritical = !!nextCp?.is_critical;

  // Tell the officer out loud: where to go next, when they have arrived, and when they have finished
  useEffect(() => {
    if (!patrolStarted || !isNamedRoute || !checkpoints.length) return;
    const said = announcedRef.current;
    const speak = soundOnRef.current && !sosQuiet; // silent after an SOS until the next safety check
    if (!nextCp) {
      if (!said.finished) {
        said.finished = true;
        if (speak) { playTones(ARRIVED_TONES); sayAloud('All checkpoints complete. End your patrol when you are back at the office.', { delay: 600 }); }
      }
      return;
    }
    const num = checkpoints.indexOf(nextCp) + 1;
    if (atNextCp && said.arrived !== nextCp.id) {
      said.arrived = nextCp.id; said.next = nextCp.id;
      if (!speak) return;
      playTones(nextCpCritical ? CRITICAL_TONES : ARRIVED_TONES);
      try { navigator.vibrate?.(nextCpCritical ? [400, 150, 400, 150, 400] : [250]); } catch {}
      sayAloud(`${nextCpCritical ? 'Critical checkpoint. ' : ''}You are at checkpoint ${num}, ${nextCp.name}. ${nextCp.what_to_look_for || ''}`, { delay: nextCpCritical ? 1700 : 650 });
    } else if (!atNextCp && said.next !== nextCp.id) {
      said.next = nextCp.id;
      if (!speak) return;
      sayAloud(`Next, checkpoint ${num}, ${nextCp.name}${nextCpCritical ? ', a critical checkpoint' : ''}${nextCpDist != null ? `, ${nextCpDist} metres` : ''}.`, { delay: 300 });
    }
  }, [patrolStarted, isNamedRoute, nextCp?.id, atNextCp, checkpoints.length]);

  // Line from the officer to the next checkpoint, and keep both on screen
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !window.L) return;
    if (guideLineRef.current) { guideLineRef.current.remove(); guideLineRef.current = null; }
    const target = patrolStarted && nextCp?.lat && nextCp?.lng ? nextCp : null;
    if (target && currentPos) {
      guideLineRef.current = window.L.polyline([[currentPos.lat, currentPos.lng], [target.lat, target.lng]], { color:'#fbbf24', weight:4, opacity:0.95, dashArray:'2,9', lineCap:'round', interactive:false }).addTo(map);
    }
    if (!followRef.current) return;
    const key = `${target?.id || 'none'}|${currentPos ? 'gps' : 'nogps'}`;
    const offScreen = currentPos && !map.getBounds().pad(-0.12).contains([currentPos.lat, currentPos.lng]);
    if (framedForRef.current !== key || offScreen) { framedForRef.current = key; frameMap(); }
  }, [currentPos, nextCp?.id, patrolStarted, mapReady]);

  // ── ROUTE PLANNER MODE ──────────────────────────────────────────────
  if (plannerMode) {
    return <RoutePlannerScreen site={site} existingRoute={route} currentPos={currentPos}
      onClose={() => { setPlannerMode(false); reloadRoute(); }} />;
  }

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100vh',background:'#0b1222',overflow:'hidden',position:'relative'}}>
      {/* Header */}
      <div style={{background:'#0f1929',padding:'10px 14px',display:'flex',alignItems:'center',justifyContent:'space-between',borderBottom:'1px solid rgba(255,255,255,0.06)',flexShrink:0}}>
        <div>
          <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{site?.name || 'Patrol'}</div>
          <div style={{fontSize:'10px',color:'rgba(255,255,255,0.35)',marginTop:'1px'}}>
            {route ? route.name : 'Free patrol — no fixed route'}
            {patrolStarted && <span style={{color:'#4ade80'}}> · ACTIVE</span>}
          </div>
        </div>
        <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
          {currentPos && <div style={{background:'rgba(0,0,0,0.4)',borderRadius:'999px',padding:'3px 8px',fontSize:'10px',color:'rgba(255,255,255,0.5)'}}>GPS ±{Math.round(currentPos.accuracy)}m</div>}
          {patrolStarted && <div style={{background:'rgba(74,222,128,0.15)',border:'1px solid rgba(74,222,128,0.3)',borderRadius:'999px',padding:'3px 8px',fontSize:'10px',color:'#4ade80',fontWeight:700}}>● LIVE</div>}
        </div>
      </div>

      {/* No-GPS warning */}
      {gpsError && (
        <div style={{background:'rgba(239,68,68,0.15)',borderBottom:'1px solid rgba(239,68,68,0.4)',padding:'10px 14px',flexShrink:0}}>
          <div style={{fontSize:'13px',fontWeight:700,color:'#f87171'}}>⚠ NO GPS — patrol route is not being recorded</div>
          <div style={{fontSize:'11px',color:'rgba(255,255,255,0.65)',marginTop:'3px',lineHeight:1.4}}>
            {gpsError === 'denied'
              ? 'Location is blocked for this app. Turn Location on for it in your phone settings, then come back to this screen.'
              : gpsError === 'unsupported'
                ? 'This phone or browser cannot share its location.'
                : 'Cannot get a location fix. Check Location is switched on and move outside or near a window.'}
          </div>
        </div>
      )}

      {/* Pre-patrol UI */}
      {!patrolStarted && (
        <div style={{padding:'10px 14px',flexShrink:0,display:'flex',flexDirection:'column',gap:'8px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
          {/* Route selector */}
          {allRoutes.length > 0 && (
            <div style={{background:'rgba(255,255,255,0.03)',border:'1px solid rgba(255,255,255,0.08)',borderRadius:'10px',padding:'10px 12px'}}>
              <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.35)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Select Patrol Route</div>
              <div style={{display:'flex',flexDirection:'column',gap:'6px'}}>
                <button onClick={() => selectRoute('')}
                  style={{padding:'10px 12px',background:!selectedRouteId?'rgba(59,130,246,0.15)':'rgba(255,255,255,0.04)',border:`1.5px solid ${!selectedRouteId?'rgba(59,130,246,0.5)':'rgba(255,255,255,0.08)'}`,borderRadius:'8px',color:!selectedRouteId?'#60a5fa':'rgba(255,255,255,0.5)',fontSize:'13px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>
                  🔓 Free Roam — no fixed route
                </button>
                {allRoutes.map(r => (
                  <button key={r.id} onClick={() => selectRoute(r.id)}
                    style={{padding:'10px 12px',background:selectedRouteId===r.id?'rgba(167,139,250,0.15)':'rgba(255,255,255,0.04)',border:`1.5px solid ${selectedRouteId===r.id?'rgba(167,139,250,0.5)':'rgba(255,255,255,0.08)'}`,borderRadius:'8px',color:selectedRouteId===r.id?'#c4b5fd':'rgba(255,255,255,0.6)',fontSize:'13px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>
                    <div>🗺 {r.name}</div>
                    {r.instructions && <div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'2px'}}>{r.instructions}</div>}
                    <div style={{fontSize:'11px',color:'rgba(255,255,255,0.3)',marginTop:'2px'}}>{(r.checkpoints||[]).length} checkpoints</div>
                  </button>
                ))}
              </div>
            </div>
          )}
          <button onClick={startPatrol}
            style={{width:'100%',padding:'15px',background:'rgba(74,222,128,0.15)',border:'2px solid rgba(74,222,128,0.4)',borderRadius:'10px',color:'#4ade80',fontSize:'16px',fontWeight:700,cursor:'pointer'}}>
            ▶ START PATROL{route ? ` — ${route.name}` : allRoutes.length > 0 ? ' — Free Roam' : ''}
          </button>
          {isRoutePlanner && (
            <button onClick={() => setPlannerMode(true)}
              style={{width:'100%',padding:'12px',background:'rgba(167,139,250,0.12)',border:'1.5px solid rgba(167,139,250,0.4)',borderRadius:'10px',color:'#c4b5fd',fontSize:'13px',fontWeight:700,cursor:'pointer'}}>
              🗺 Create / Edit Patrol Route
            </button>
          )}
          <button onClick={() => navigate('/patrol-history')}
            style={{width:'100%',padding:'12px',background:'rgba(255,255,255,0.03)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'10px',color:'rgba(255,255,255,0.5)',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>
            Patrol History
          </button>
        </div>
      )}

      {/* Map */}
      <div style={{position:'relative',height:mapBig?'62vh':'35vh',flexShrink:0}}>
        <div ref={mapRef} style={{width:'100%',height:'100%'}} />
        <div style={{position:'absolute',top:'8px',left:'8px',zIndex:1000,display:'flex',background:'rgba(0,0,0,0.7)',borderRadius:'6px',overflow:'hidden',border:'1px solid rgba(255,255,255,0.1)'}}>
          {['satellite','map'].map(t => (
            <button key={t} onClick={() => switchMapType(t)}
              style={{padding:'5px 12px',fontSize:'11px',color:mapType===t?'#fff':'rgba(255,255,255,0.4)',background:mapType===t?'rgba(59,130,246,0.6)':'transparent',border:'none',cursor:'pointer',fontWeight:700,textTransform:'uppercase'}}>
              {t==='satellite'?'SAT':'MAP'}
            </button>
          ))}
        </div>
        <div style={{position:'absolute',top:'84px',right:'10px',zIndex:1000,display:'flex',flexDirection:'column',gap:'6px'}}>
          <button onClick={findMe} aria-label="Find me on the map"
            style={{padding:'8px 10px',fontSize:'11px',fontWeight:700,color:'#fff',background:following?'rgba(0,0,0,0.7)':'#2563eb',border:'1px solid rgba(255,255,255,0.3)',borderRadius:'6px',cursor:'pointer'}}>
            ◎ FIND ME
          </button>
          <button onClick={toggleSound} aria-label={soundOn ? 'Turn spoken guidance off' : 'Turn spoken guidance on'}
            style={{padding:'8px 10px',fontSize:'11px',fontWeight:700,color:'#fff',background:soundOn?'rgba(0,0,0,0.7)':'#b91c1c',border:'1px solid rgba(255,255,255,0.3)',borderRadius:'6px',cursor:'pointer'}}>
            {soundOn ? '🔊 VOICE ON' : '🔇 VOICE OFF'}
          </button>
          <button onClick={toggleMapSize} aria-label={mapBig ? 'Make the map smaller' : 'Make the map bigger'}
            style={{padding:'8px 10px',fontSize:'11px',fontWeight:700,color:'#fff',background:'rgba(0,0,0,0.7)',border:'1px solid rgba(255,255,255,0.3)',borderRadius:'6px',cursor:'pointer'}}>
            {mapBig ? '▲ SMALLER' : '▼ BIGGER MAP'}
          </button>
        </div>
        {patrolStarted && isNamedRoute && nextCp ? (
          <div style={{position:'absolute',bottom:0,left:0,right:0,zIndex:1000,background:atNextCp?(nextCpCritical?'rgba(153,27,27,0.96)':'rgba(22,101,52,0.94)'):'rgba(11,18,34,0.9)',borderTop:`2px solid ${atNextCp?(nextCpCritical?'#f87171':'#4ade80'):nextCpCritical?'#ef4444':'#fbbf24'}`,padding:'7px 12px'}}>
            <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
              <div style={{width:26,height:26,borderRadius:'50%',background:'#fbbf24',border:'2px solid #fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'12px',fontWeight:800,color:'#0b1222',flexShrink:0}}>{checkpoints.indexOf(nextCp)+1}</div>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:'13px',fontWeight:700,color:'#fff',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{nextCp.name}</div>
                <div style={{fontSize:'11px',color:atNextCp?'#bbf7d0':'rgba(255,255,255,0.65)'}}>
                  {nextCpDist == null
                    ? (currentPos ? 'This checkpoint has no map position — go by the photo' : 'Waiting for GPS…')
                    : atNextCp ? (nextCpCritical ? '⚠ CRITICAL CHECKPOINT — you are here' : '✓ You are at this checkpoint') : (nextCpCritical ? 'Critical checkpoint — follow the yellow dots' : 'Follow the yellow dots')}
                  {gpsWeak && ` · GPS weak (±${Math.round(currentPos.accuracy)}m) — go by the photo`}
                </div>
              </div>
              {nextCpDist != null && <div style={{fontSize:'20px',fontWeight:800,color:atNextCp?'#4ade80':'#fbbf24',flexShrink:0}}>{nextCpDist} m</div>}
            </div>
          </div>
        ) : currentPos && (
          <div style={{position:'absolute',bottom:'8px',left:'8px',zIndex:1000,background:'rgba(0,0,0,0.6)',borderRadius:'5px',padding:'3px 7px',fontSize:'10px',color:'rgba(255,255,255,0.6)'}}>
            GPS ±{Math.round(currentPos.accuracy)}m
          </div>
        )}
      </div>

      {/* Main scrollable content */}
      <div style={{flex:1,overflowY:'auto',display:'flex',flexDirection:'column',minHeight:0}}>
        {/* Progress bar */}
        {patrolStarted && checkpoints.length > 0 && (
          <div style={{padding:'10px 14px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
            <div style={{display:'flex',justifyContent:'space-between',marginBottom:'5px'}}>
              <span style={{fontSize:'11px',color:'rgba(255,255,255,0.4)'}}>Progress</span>
              <span style={{fontSize:'11px',color:'#fff',fontWeight:500}}>{completedCps.length} / {checkpoints.length}</span>
            </div>
            <div style={{height:'3px',background:'rgba(255,255,255,0.07)',borderRadius:'999px'}}>
              <div style={{height:'100%',width:`${checkpoints.length?completedCps.length/checkpoints.length*100:0}%`,background:'#3b82f6',borderRadius:'999px',transition:'width 0.4s'}} />
            </div>
          </div>
        )}

        {/* Guided next checkpoint banner — shown for named routes */}
        {patrolStarted && isNamedRoute && nextCp && showNextCpGuide && (
          <div style={{margin:'10px 14px 0',background:'rgba(251,191,36,0.08)',border:'2px solid rgba(251,191,36,0.4)',borderRadius:'12px',padding:'12px 14px',flexShrink:0}}>
            <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:'8px'}}>
              <div style={{flex:1}}>
                <div style={{fontSize:'10px',fontWeight:700,color:'#fbbf24',textTransform:'uppercase',letterSpacing:'0.1em',marginBottom:'4px'}}>Next Checkpoint ({checkpoints.indexOf(nextCp)+1} of {checkpoints.length})</div>
                <div style={{fontSize:'16px',fontWeight:700,color:'#fff',marginBottom:'4px'}}>{nextCp.name}</div>
                {nextCpCritical && <div style={{display:'inline-block',background:'#b91c1c',color:'#fff',fontSize:'11px',fontWeight:800,letterSpacing:'0.06em',padding:'3px 9px',borderRadius:'5px',marginBottom:'6px'}}>⚠ CRITICAL CHECKPOINT</div>}
                {nextCp.instructions && <div style={{fontSize:'12px',color:'rgba(255,255,255,0.55)',lineHeight:1.4,marginBottom:'4px'}}>{nextCp.instructions}</div>}
                {nextCp.what_to_look_for && (
                  <div style={{background:'rgba(0,0,0,0.3)',borderRadius:'6px',padding:'6px 8px',marginBottom:'6px'}}>
                    <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.4)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'2px'}}>What to check</div>
                    <div style={{fontSize:'12px',color:'rgba(255,255,255,0.75)',lineHeight:1.5}}>{nextCp.what_to_look_for}</div>
                  </div>
                )}
                {nextCp.image_url && (
                  <div onClick={() => setZoomPhoto(nextCp.image_url)} style={{position:'relative',marginBottom:'6px',cursor:'pointer'}}>
                    <img src={nextCp.image_url} alt={`What ${nextCp.name} looks like`} style={{display:'block',width:'100%',maxHeight:'230px',objectFit:'cover',borderRadius:'8px'}} />
                    <div style={{position:'absolute',right:'6px',bottom:'6px',background:'rgba(0,0,0,0.65)',color:'#fff',fontSize:'10px',fontWeight:700,padding:'3px 7px',borderRadius:'5px'}}>Tap to enlarge</div>
                  </div>
                )}
                <button onClick={() => { markCheckpoint(nextCp); }}
                  style={{width:'100%',padding:'12px',background:'rgba(74,222,128,0.15)',border:'1.5px solid rgba(74,222,128,0.4)',borderRadius:'8px',color:'#4ade80',fontSize:'14px',fontWeight:700,cursor:'pointer'}}>
                  ✓ All Clear — Mark Reached
                </button>
              </div>
              {nextCp.image_url ? null : (
                <button onClick={() => setShowNextCpGuide(false)} style={{background:'none',border:'none',color:'rgba(255,255,255,0.3)',fontSize:'18px',cursor:'pointer',padding:'0',lineHeight:1,flexShrink:0}}>×</button>
              )}
            </div>
          </div>
        )}

        {/* Re-show guide button if dismissed */}
        {patrolStarted && isNamedRoute && nextCp && !showNextCpGuide && (
          <button onClick={() => setShowNextCpGuide(true)}
            style={{margin:'8px 14px 0',width:'calc(100% - 28px)',padding:'10px',background:'rgba(251,191,36,0.1)',border:'1.5px solid rgba(251,191,36,0.3)',borderRadius:'8px',color:'#fbbf24',fontSize:'12px',fontWeight:700,cursor:'pointer'}}>
            📍 Show Next Checkpoint Guide
          </button>
        )}

        {/* Action buttons */}
        {patrolStarted && (
          <div style={{padding:'10px 14px',borderBottom:'1px solid rgba(255,255,255,0.08)',background:'#0b1222'}}>
            {nextCp && !isNamedRoute && (
              <button onClick={() => markCheckpoint(nextCp)}
                style={{width:'100%',padding:'14px',background:'rgba(251,191,36,0.15)',border:'2px solid rgba(251,191,36,0.5)',borderRadius:'10px',color:'#fbbf24',fontSize:'15px',fontWeight:700,cursor:'pointer',marginBottom:'8px',display:'flex',alignItems:'center',justifyContent:'center',gap:'8px'}}>
                ✓ REACHED: {nextCp.name}
              </button>
            )}
            <button disabled={photoBusy} onClick={openPhotoCamera}
              style={{width:'100%',padding:'15px',background:'rgba(255,255,255,0.08)',border:'1.5px solid rgba(255,255,255,0.35)',borderRadius:'10px',color:'#fff',fontSize:'14px',fontWeight:700,cursor:photoBusy?'default':'pointer',marginBottom:'8px'}}>
              {photoBusy ? 'PREPARING PHOTO…' : `📷 PHOTO${photoStats.saved ? ` · ${photoStats.saved} saved` : ''}`}
            </button>
            {photoStats.waiting > 0 && (
              <div style={{fontSize:'11px',color:'#fbbf24',textAlign:'center',marginBottom:'8px'}}>
                {photoStats.waiting} photo{photoStats.waiting > 1 ? 's' : ''} uploading — keep this screen open
              </div>
            )}
            <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
              <button disabled={checkpointSaving} onClick={() => setShowCheckpointModal(true)}
                style={{flex:1,padding:'13px',background:checkpointSaving?'rgba(74,222,128,0.12)':'rgba(59,130,246,0.12)',border:`1.5px solid ${checkpointSaving?'rgba(74,222,128,0.35)':'rgba(59,130,246,0.35)'}`,borderRadius:'10px',color:checkpointSaving?'#4ade80':'#60a5fa',fontSize:'12px',fontWeight:700,cursor:checkpointSaving?'default':'pointer'}}>
                {checkpointSaving ? '✓ Saved' : '📍 CHECKPOINT'}
              </button>
              <button onClick={() => setShowReport(true)}
                style={{flex:1,padding:'13px',background:'rgba(239,68,68,0.12)',border:'1.5px solid rgba(239,68,68,0.4)',borderRadius:'10px',color:'#ef4444',fontSize:'12px',fontWeight:700,cursor:'pointer'}}>
                ⚠ INCIDENT
              </button>
            </div>
            <button onClick={() => setShowOccurrence(true)}
              style={{width:'100%',padding:'13px',background:'rgba(74,222,128,0.1)',border:'1.5px solid rgba(74,222,128,0.3)',borderRadius:'10px',color:'#4ade80',fontSize:'12px',fontWeight:700,cursor:'pointer',marginBottom:'8px'}}>
              📋 LOG OCCURRENCE
            </button>
            <button onClick={() => setShowEndConfirm(true)}
              style={{width:'100%',padding:'12px',background:'rgba(255,255,255,0.05)',border:'1.5px solid rgba(255,255,255,0.12)',borderRadius:'10px',color:'rgba(255,255,255,0.6)',fontSize:'12px',fontWeight:700,cursor:'pointer'}}>
              END PATROL
            </button>
          </div>
        )}

        {/* Checkpoints */}
        <div style={{padding:'12px 14px',flex:1}}>
          {checkpoints.length > 0 ? (
            <>
              <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Checkpoints</div>
              <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
                {checkpoints.map((cp, i) => {
                  const done = completedCps.includes(cp.id);
                  const isNext = nextCp?.id === cp.id;
                  // On named routes, can only mark the NEXT checkpoint in sequence
                  const canMark = patrolStarted && !done && (isNamedRoute ? isNext : true);
                  const isLocked = patrolStarted && !done && isNamedRoute && !isNext;
                  return (
                    <div key={cp.id} style={{
                      padding:'12px',
                      background:done?'rgba(74,222,128,0.06)':isNext&&patrolStarted?'rgba(251,191,36,0.05)':'rgba(255,255,255,0.02)',
                      border:`1px solid ${done?'rgba(74,222,128,0.15)':isNext&&patrolStarted?'rgba(251,191,36,0.2)':'rgba(255,255,255,0.06)'}`,
                      borderRadius:'10px',
                      opacity: isLocked ? 0.45 : 1,
                    }}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'10px'}}>
                        <div style={{width:24,height:24,borderRadius:'50%',background:done?'rgba(74,222,128,0.2)':isNext&&patrolStarted?'#fbbf24':'rgba(255,255,255,0.1)',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,fontSize:'11px',fontWeight:700,color:done?'#4ade80':isNext&&patrolStarted?'#0b1222':'rgba(255,255,255,0.3)'}}>
                          {done ? '✓' : isLocked ? '🔒' : i+1}
                        </div>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:'13px',fontWeight:600,color:done?'rgba(255,255,255,0.45)':'#fff'}}>{cp.name}</div>
                          {cp.instructions && !done && <div style={{fontSize:'11px',color:'rgba(255,255,255,0.4)',marginTop:'2px',lineHeight:1.4}}>{cp.instructions}</div>}
                          {cp.what_to_look_for && !done && (
                            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'3px',lineHeight:1.4,fontStyle:'italic'}}>Check: {cp.what_to_look_for}</div>
                          )}
                          {isLocked && <div style={{fontSize:'10px',color:'rgba(255,255,255,0.25)',marginTop:'3px'}}>Complete previous checkpoints first</div>}
                        </div>
                        {cp.image_url && (
                          <img src={cp.image_url} onClick={() => setZoomPhoto(cp.image_url)} style={{width:48,height:48,borderRadius:'6px',objectFit:'cover',flexShrink:0,border:'1px solid rgba(255,255,255,0.1)',opacity:isLocked?0.4:1,cursor:'pointer'}} />
                        )}
                      </div>
                      {/* Action buttons — only for the current checkpoint */}
                      {canMark && (
                        <div style={{display:'flex',gap:'6px',marginTop:'8px'}}>
                          <button onClick={() => markCheckpoint(cp)}
                            style={{flex:1,padding:'9px',background:'rgba(74,222,128,0.12)',border:'1px solid rgba(74,222,128,0.3)',borderRadius:'8px',color:'#4ade80',fontSize:'11px',fontWeight:700,cursor:'pointer'}}>
                            ✓ All Clear
                          </button>
                          <button onClick={() => { setShowOccurrence(true); }}
                            style={{flex:1,padding:'9px',background:'rgba(251,191,36,0.1)',border:'1px solid rgba(251,191,36,0.3)',borderRadius:'8px',color:'#fbbf24',fontSize:'11px',fontWeight:700,cursor:'pointer'}}>
                            ⚠ Observation
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          ) : !loading && (
            <div style={{textAlign:'center',padding:'2rem',color:'rgba(255,255,255,0.25)',fontSize:'13px'}}>
              No fixed route — use the Checkpoint button above to log locations as you patrol
            </div>
          )}
        </div>
      </div>

      {/* Patrol photo: camera input and the confirm sheet */}
      {createPortal(<input ref={photoInputRef} type="file" accept="image/*" capture="environment" style={{position:'absolute',top:0,left:0,width:'1px',height:'1px',opacity:0,pointerEvents:'none'}} onChange={onPhotoPicked} />, document.body)}
      {camOpen && <InAppCamera onShot={onCameraShot} onClose={() => setCamOpen(false)} onUsePhoneCamera={() => { setCamOpen(false); photoInputRef.current?.click(); }} />}
      {photoDraft && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.85)',zIndex:9999,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
          <div style={{background:'#0f1929',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'16px 16px 0 0',padding:'1rem',width:'100%',maxWidth:'480px',maxHeight:'92vh',overflowY:'auto'}}>
            <img src={photoDraft.preview} alt="Photo just taken" style={{width:'100%',maxHeight:'52vh',objectFit:'contain',borderRadius:'10px',background:'#000',marginBottom:'10px'}} />
            <input value={photoNote} onChange={e => setPhotoNote(e.target.value)} maxLength={300} placeholder="Note (optional) — e.g. rear fire door secure"
              style={{width:'100%',boxSizing:'border-box',background:'rgba(255,255,255,0.05)',border:'1.5px solid rgba(255,255,255,0.12)',borderRadius:'8px',padding:'12px',fontSize:'14px',color:'#fff',marginBottom:'10px',fontFamily:'inherit'}} />
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={closePhotoDraft} style={{flex:1,padding:'14px',background:'rgba(255,255,255,0.07)',border:'1px solid rgba(255,255,255,0.12)',borderRadius:'10px',color:'rgba(255,255,255,0.7)',fontSize:'14px',fontWeight:600,cursor:'pointer'}}>Discard</button>
              <button onClick={savePhoto} style={{flex:2,padding:'14px',background:'#16a34a',border:'none',borderRadius:'10px',color:'#fff',fontSize:'15px',fontWeight:700,cursor:'pointer'}}>SAVE PHOTO</button>
            </div>
          </div>
        </div>
      )}

      {/* Checkpoint photo, full screen */}
      {zoomPhoto && (
        <div onClick={() => setZoomPhoto(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.95)',zIndex:10001,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:'10px'}}>
          <img src={zoomPhoto} alt="Checkpoint photo" style={{maxWidth:'100%',maxHeight:'86vh',objectFit:'contain',borderRadius:'8px'}} />
          <div style={{color:'rgba(255,255,255,0.6)',fontSize:'13px',marginTop:'12px'}}>Tap anywhere to close</div>
        </div>
      )}

      {/* Modals */}
      {showEndConfirm && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.75)',zIndex:9999,display:'flex',alignItems:'flex-end',justifyContent:'center',padding:'1rem'}}>
          <div style={{background:'#0f1929',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'16px',padding:'1.5rem',width:'100%',maxWidth:'360px',textAlign:'center'}}>
            <div style={{fontSize:'15px',fontWeight:700,color:'#fff',marginBottom:'8px'}}>End Patrol?</div>
            <div style={{fontSize:'13px',color:'rgba(255,255,255,0.45)',marginBottom:'20px',lineHeight:1.5}}>This will end your current patrol session.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={() => setShowEndConfirm(false)} style={{flex:1,padding:'13px',background:'rgba(255,255,255,0.07)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'10px',color:'rgba(255,255,255,0.6)',fontSize:'14px',fontWeight:600,cursor:'pointer'}}>Cancel</button>
              <button onClick={endPatrol} style={{flex:1,padding:'13px',background:'rgba(239,68,68,0.15)',border:'1.5px solid rgba(239,68,68,0.4)',borderRadius:'10px',color:'#ef4444',fontSize:'14px',fontWeight:700,cursor:'pointer'}}>End Patrol</button>
            </div>
          </div>
        </div>
      )}
      {showCheckpointModal && <CheckpointModal site={site} session={session} currentPos={currentPos} route={route} isRoutePlanner={isRoutePlanner} onClose={() => setShowCheckpointModal(false)} onSaved={() => { setShowCheckpointModal(false); setCheckpointSaving(true); setTimeout(() => setCheckpointSaving(false), 3000); }} />}
      {showReport && <ReportModal user={user} site={site} session={session} onClose={() => setShowReport(false)} />}
      {showOccurrence && <OccurrenceModal site={site} shift={shift} currentPos={currentPos} onClose={() => setShowOccurrence(false)} />}
    </div>
  );
}

// ── ROUTE PLANNER SCREEN ─────────────────────────────────────────────────────
function RoutePlannerScreen({ site, existingRoute, currentPos, onClose }) {
  const [routeName, setRouteName] = useState(existingRoute?.name || '');
  const [checkpoints, setCheckpoints] = useState(
    existingRoute?.checkpoints
      ? [...existingRoute.checkpoints].sort((a,b) => a.order_index - b.order_index).map(cp => ({ name: cp.name || '', what_to_look_for: cp.what_to_look_for || '', image_url: cp.image_url || '', lat: cp.lat, lng: cp.lng, is_critical: !!cp.is_critical }))
      : []
  );
  const [addingCp, setAddingCp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function saveRoute() {
    if (!routeName.trim()) { setError('Route name is required'); return; }
    if (checkpoints.length < 1) { setError('Add at least one checkpoint'); return; }
    setSaving(true); setError('');
    try {
      const cps = checkpoints.map((cp, i) => ({ ...cp, order_index: i }));
      if (existingRoute?.id) {
        await api.patrols.updateRoute(existingRoute.id, routeName, '', cps);
      } else {
        await api.patrols.createRoute(site.id, routeName, '', cps);
      }
      onClose();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  }

  function moveCheckpoint(idx, dir) {
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= checkpoints.length) return;
    const arr = [...checkpoints];
    [arr[idx], arr[newIdx]] = [arr[newIdx], arr[idx]];
    setCheckpoints(arr);
  }

  return (
    <div style={{display:'flex',flexDirection:'column',height:'100vh',background:'#0b1222',overflow:'hidden'}}>
      {/* Header */}
      <div style={{background:'rgba(167,139,250,0.08)',padding:'10px 14px',display:'flex',alignItems:'center',justifyContent:'space-between',borderBottom:'1px solid rgba(167,139,250,0.2)',flexShrink:0}}>
        <div>
          <div style={{fontSize:'13px',fontWeight:700,color:'#c4b5fd'}}>Route Planner</div>
          <div style={{fontSize:'10px',color:'rgba(167,139,250,0.5)',marginTop:'1px'}}>{site?.name}</div>
        </div>
        <button onClick={onClose} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'1.25rem',cursor:'pointer'}}>×</button>
      </div>

      <div style={{flex:1,overflowY:'auto',padding:'14px'}}>
        {/* Guidance */}
        <div style={{padding:'12px',background:'rgba(167,139,250,0.08)',border:'1px solid rgba(167,139,250,0.2)',borderRadius:'10px',marginBottom:'14px',fontSize:'12px',color:'rgba(167,139,250,0.8)',lineHeight:1.5}}>
          Plan this route as if you're training a new officer. Walk the site and mark every vulnerable point as a checkpoint. For each one: name it clearly, describe what to check, and take a photo so the next officer knows exactly what they're looking at.
        </div>

        {error && <div style={{background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',borderRadius:'8px',padding:'10px',fontSize:'13px',color:'#ef4444',marginBottom:'12px'}}>{error}</div>}

        {/* Route name */}
        <div style={{marginBottom:'14px'}}>
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Route Name *</div>
          <input value={routeName} onChange={e => setRouteName(e.target.value)} placeholder="e.g. Main Perimeter Check"
            style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'10px 11px',fontSize:'13px',color:'#fff',boxSizing:'border-box',fontFamily:'inherit'}} />
        </div>

        {/* GPS */}
        {currentPos && (
          <div style={{fontSize:'10px',color:'rgba(255,255,255,0.3)',marginBottom:'10px'}}>
            GPS: {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)} (±{Math.round(currentPos.accuracy)}m)
          </div>
        )}

        {/* Add checkpoint button */}
        <button onClick={() => setAddingCp(true)}
          style={{width:'100%',padding:'12px',background:'rgba(167,139,250,0.12)',border:'1.5px solid rgba(167,139,250,0.4)',borderRadius:'10px',color:'#c4b5fd',fontSize:'13px',fontWeight:700,cursor:'pointer',marginBottom:'14px'}}>
          📍 Add Checkpoint Here
        </button>

        {/* Checkpoint list */}
        {checkpoints.length > 0 && (
          <>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Checkpoints ({checkpoints.length})</div>
            <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'14px'}}>
              {checkpoints.map((cp, i) => (
                <div key={i} style={{padding:'10px',background:'rgba(255,255,255,0.03)',border:'1px solid rgba(255,255,255,0.08)',borderRadius:'8px'}}>
                  <div style={{display:'flex',alignItems:'flex-start',gap:'8px'}}>
                    <div style={{width:24,height:24,borderRadius:'50%',background:'#a78bfa',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',fontWeight:700,color:'#0b1222',flexShrink:0}}>{i+1}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{cp.name}{cp.is_critical && <span style={{marginLeft:'6px',background:'#b91c1c',color:'#fff',fontSize:'9px',fontWeight:800,padding:'2px 6px',borderRadius:'4px',verticalAlign:'middle'}}>CRITICAL</span>}</div>
                      {cp.what_to_look_for && <div style={{fontSize:'11px',color:'rgba(255,255,255,0.4)',marginTop:'2px',lineHeight:1.4}}>{cp.what_to_look_for}</div>}
                    </div>
                    {cp.image_url && <img src={cp.image_url} style={{width:40,height:40,borderRadius:'5px',objectFit:'cover',flexShrink:0}} />}
                  </div>
                  <div style={{display:'flex',gap:'6px',marginTop:'8px',justifyContent:'flex-end'}}>
                    <button onClick={() => setCheckpoints(prev => prev.map((c, j) => j === i ? { ...c, is_critical: !c.is_critical } : c))} style={{marginRight:'auto',background:cp.is_critical?'rgba(239,68,68,0.15)':'none',border:`1px solid ${cp.is_critical?'rgba(239,68,68,0.6)':'rgba(255,255,255,0.15)'}`,borderRadius:'4px',color:cp.is_critical?'#f87171':'rgba(255,255,255,0.5)',cursor:'pointer',padding:'2px 8px',fontSize:'11px',fontWeight:700}}>{cp.is_critical ? '⚠ Critical — tap to undo' : 'Mark as critical'}</button>
                    {i > 0 && <button onClick={() => moveCheckpoint(i, -1)} style={{background:'none',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'4px',color:'rgba(255,255,255,0.4)',cursor:'pointer',padding:'2px 8px',fontSize:'11px'}}>↑</button>}
                    {i < checkpoints.length - 1 && <button onClick={() => moveCheckpoint(i, 1)} style={{background:'none',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'4px',color:'rgba(255,255,255,0.4)',cursor:'pointer',padding:'2px 8px',fontSize:'11px'}}>↓</button>}
                    <button onClick={() => setCheckpoints(prev => prev.filter((_, j) => j !== i))} style={{background:'none',border:'1px solid rgba(220,38,38,0.2)',borderRadius:'4px',color:'rgba(220,38,38,0.6)',cursor:'pointer',padding:'2px 8px',fontSize:'11px'}}>Delete</button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Save */}
        <button onClick={saveRoute} disabled={saving}
          style={{width:'100%',padding:'14px',background:'#a78bfa',border:'none',borderRadius:'10px',color:'#0b1222',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity:saving?0.7:1}}>
          {saving ? 'Saving...' : existingRoute?.id ? 'Update Route' : 'Save Route'}
        </button>
      </div>

      {/* Add checkpoint modal */}
      {addingCp && (
        <AddCheckpointModal currentPos={currentPos}
          onSave={(cp) => { setCheckpoints(prev => [...prev, cp]); setAddingCp(false); }}
          onClose={() => setAddingCp(false)} />
      )}
    </div>
  );
}

// ── Add Checkpoint Modal ─────────────────────────────────────────────────────
function AddCheckpointModal({ currentPos, onSave, onClose }) {
  const [name, setName] = useState('');
  const [whatToLookFor, setWhatToLookFor] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [isCritical, setIsCritical] = useState(false);
  const photoInputRef = useRef(null);
  const [openCamera, cameraSheet] = useInAppCamera(photoInputRef, e => handlePhoto(e));

  async function handlePhoto(e) {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    setUploading(true); setPhotoError('');
    setImageUrl(URL.createObjectURL(rawFile));
    try {
      const file = isImage(rawFile) ? await compressImage(rawFile) : rawFile;
      const res = await api.patrols.uploadCheckpointImage(file);
      setImageUrl(res.url);
    } catch (err) { console.error('Image upload failed:', err.message); setImageUrl(''); setPhotoError('The photo did not upload — check your signal and take it again.'); }
    finally { setUploading(false); }
  }

  function save() {
    // While the photo is still uploading there is only a preview that exists on this phone.
    // Saving then stored a picture nobody else could open.
    if (!name.trim() || uploading) return;
    onSave({
      name: name.trim(),
      what_to_look_for: whatToLookFor.trim(),
      is_critical: isCritical,
      image_url: imageUrl && !imageUrl.startsWith('blob:') ? imageUrl : null,
      lat: currentPos?.lat || null,
      lng: currentPos?.lng || null,
    });
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'flex-end'}}>
      <div style={{background:'#0f1929',borderRadius:'16px 16px 0 0',padding:'0 0 20px',width:'100%',border:'1px solid rgba(255,255,255,0.08)'}}>
        <div style={{width:'40px',height:'4px',background:'rgba(255,255,255,0.15)',borderRadius:'2px',margin:'10px auto 0'}} />
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 16px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
          <div style={{fontSize:'14px',fontWeight:700,color:'#c4b5fd'}}>Add Checkpoint</div>
          <button onClick={onClose} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'20px',cursor:'pointer'}}>×</button>
        </div>
        <div style={{padding:'14px 16px'}}>
          {currentPos && <div style={{fontSize:'10px',color:'rgba(255,255,255,0.3)',marginBottom:'10px'}}>GPS: {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)} (±{Math.round(currentPos.accuracy)}m)</div>}
          {(!currentPos || currentPos.accuracy > 20) && (
            <div style={{background:'rgba(251,191,36,0.1)',border:'1px solid rgba(251,191,36,0.4)',borderRadius:'8px',padding:'9px 11px',fontSize:'12px',color:'#fbbf24',lineHeight:1.45,marginBottom:'10px'}}>
              {currentPos
                ? `GPS is weak here (±${Math.round(currentPos.accuracy)}m), so this checkpoint's pin on the map could be that far out. Wait a few seconds for it to settle, or make sure the photo shows clearly where this is.`
                : 'No GPS yet — this checkpoint will have no pin on the map. Wait for GPS, or make sure the photo shows clearly where this is.'}
            </div>
          )}

          <div style={{marginBottom:'10px'}}>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'5px'}}>Name *</div>
            <input value={name} onChange={e => setName(e.target.value)} placeholder='e.g. "Rear Gate Unit 48-50"'
              style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'10px 11px',fontSize:'13px',color:'#fff',boxSizing:'border-box',fontFamily:'inherit'}} />
          </div>

          <div style={{marginBottom:'10px'}}>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'5px'}}>What to look for</div>
            <textarea value={whatToLookFor} onChange={e => setWhatToLookFor(e.target.value)} rows={3}
              placeholder='e.g. "Check gate is padlocked, no signs of forced entry, no vehicles parked against fence"'
              style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'9px 11px',fontSize:'13px',color:'#fff',resize:'none',boxSizing:'border-box',fontFamily:'inherit'}} />
          </div>

          <label style={{display:'flex',alignItems:'flex-start',gap:'10px',padding:'10px 11px',background:isCritical?'rgba(239,68,68,0.1)':'rgba(255,255,255,0.03)',border:`1px solid ${isCritical?'rgba(239,68,68,0.5)':'rgba(255,255,255,0.1)'}`,borderRadius:'8px',marginBottom:'10px',cursor:'pointer'}}>
            <input type="checkbox" checked={isCritical} onChange={e => setIsCritical(e.target.checked)} style={{width:'18px',height:'18px',marginTop:'1px',accentColor:'#ef4444',flexShrink:0}} />
            <div>
              <div style={{fontSize:'13px',fontWeight:700,color:isCritical?'#f87171':'#fff'}}>Critical checkpoint</div>
              <div style={{fontSize:'11px',color:'rgba(255,255,255,0.45)',lineHeight:1.4,marginTop:'2px'}}>The officer's phone sounds a louder alarm, vibrates and says "critical checkpoint" when they arrive. Use for the most vulnerable points.</div>
            </div>
          </label>

          <div style={{marginBottom:'14px'}}>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'5px'}}>Photo (optional)</div>
            <div style={{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap'}}>
              {imageUrl && (
                <div style={{position:'relative'}}>
                  <img src={imageUrl} style={{width:56,height:56,borderRadius:'8px',objectFit:'cover',border:'1px solid rgba(255,255,255,0.1)'}} />
                  <button onClick={() => setImageUrl('')} style={{position:'absolute',top:-6,right:-6,width:18,height:18,background:'rgba(239,68,68,0.9)',borderRadius:'50%',border:'none',color:'#fff',fontSize:'11px',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>x</button>
                </div>
              )}
              {cameraSheet}
              {createPortal(<input ref={photoInputRef} type="file" accept="image/*" style={{position:'absolute',top:0,left:0,width:'1px',height:'1px',opacity:0,pointerEvents:'none'}} onChange={handlePhoto} />, document.body)}
              {!uploading && (
                <button type="button" onClick={openCamera} style={{padding:'8px 14px',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',cursor:'pointer',fontSize:'12px',color:'rgba(255,255,255,0.5)'}}>
                  {imageUrl ? 'Change photo' : 'Take / upload photo'}
                </button>
              )}
              {uploading && <span style={{fontSize:'11px',color:'rgba(255,255,255,0.4)'}}>Uploading...</span>}
            </div>
            {photoError && <div style={{fontSize:'12px',color:'#f87171',marginTop:'6px'}}>{photoError}</div>}
          </div>

          <button onClick={save} disabled={!name.trim() || uploading}
            style={{width:'100%',padding:'14px',background:'#a78bfa',border:'none',borderRadius:'10px',color:'#0b1222',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity:(!name.trim() || uploading)?0.5:1}}>
            {uploading ? 'Uploading photo — please wait…' : 'Save Checkpoint'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Checkpoint Log Modal ─────────────────────────────────────────────────────
function CheckpointModal({ site, session, currentPos, route, isRoutePlanner, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [savePermanent, setSavePermanent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [w3w, setW3w] = useState(null);

  useEffect(() => {
    if (currentPos?.lat) fetchW3W(currentPos.lat, currentPos.lng).then(setW3w);
  }, [currentPos?.lat, currentPos?.lng]);

  const [uploadError, setUploadError] = useState('');
  const photoInputRef = useRef(null);
  const [openCamera, cameraSheet] = useInAppCamera(photoInputRef, e => uploadPhoto(e));
  async function uploadPhoto(e) {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;
    setUploadError('');
    setUploading(true);
    setPhotoUrl(URL.createObjectURL(rawFile));
    try {
      const file = isImage(rawFile) ? await compressImage(rawFile) : rawFile;
      const fd = new FormData(); fd.append('file', file);
      const API = import.meta.env.VITE_API_URL || 'https://dob-live-api.onrender.com';
      const token = await window.__clerkGetToken?.() || '';
      const res = await fetch(`${API}/api/patrols/media/upload`, { method: 'POST', body: fd, headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (data.url) setPhotoUrl(data.url);
    } catch (err) { console.error('Photo upload failed:', err); setUploadError('Upload failed'); setPhotoUrl(''); setTimeout(() => setUploadError(''), 3000); }
    finally { setUploading(false); }
  }

  async function save() {
    if (!name.trim()) return;
    setSaving(true);
    try {
      // Don't save a blob URL — if still uploading, photo_url will be a local blob, skip it
      const savedPhotoUrl = photoUrl && !photoUrl.startsWith('blob:') ? photoUrl : null;
      await api.logs.create({ site_id: site?.id, log_type: 'PATROL', title: name.trim(), description: description.trim() || `Checkpoint: ${name.trim()}`, occurred_at: new Date().toISOString(), latitude: currentPos?.lat, longitude: currentPos?.lng, type_data: { checkpoint: true, patrol_session_id: session?.id, ...(savedPhotoUrl ? { photo_url: savedPhotoUrl } : {}), ...(w3w ? { what3words: w3w } : {}) } });
      // Also update patrol session checkpoints_completed array
      if (session?.id) {
        try { await api.patrols.checkpoint(session.id, null, name.trim(), currentPos?.lat, currentPos?.lng); }
        catch (e) { console.error('Session checkpoint sync failed:', e.message); }
      }
      if (savePermanent && route?.id && currentPos) {
        try {
          const existing = route.checkpoints || [];
          await api.patrols.updateRoute(route.id, route.name, route.instructions || '', [...existing, { lat: currentPos.lat, lng: currentPos.lng, name: name.trim(), order_index: existing.length }]);
        } catch (e) { console.error('Failed to save permanent checkpoint:', e.message); }
      }
      onSaved();
    } catch (e) { alert('Error: ' + e.message); }
    finally { setSaving(false); }
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'flex-end'}}>
      <div style={{background:'#0f1929',borderRadius:'16px 16px 0 0',padding:'0 0 20px',width:'100%',border:'1px solid rgba(255,255,255,0.08)'}}>
        <div style={{width:'40px',height:'4px',background:'rgba(255,255,255,0.15)',borderRadius:'2px',margin:'10px auto 0'}} />
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 16px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
          <div style={{fontSize:'14px',fontWeight:700,color:'#fff'}}>Log Checkpoint</div>
          <button onClick={onClose} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'20px',cursor:'pointer'}}>×</button>
        </div>
        <div style={{padding:'14px 16px'}}>
          {currentPos && <div style={{fontSize:'10px',color:'rgba(255,255,255,0.3)',marginBottom:'4px'}}>GPS: {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)} (±{Math.round(currentPos.accuracy)}m)</div>}
          {w3w && <div style={{fontSize:'11px',color:'#4ade80',marginBottom:'10px',fontWeight:600}}>///{w3w}</div>}
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Checkpoint Name *</div>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Rear Gate, Car Park North" style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'10px 11px',fontSize:'13px',color:'#fff',boxSizing:'border-box',fontFamily:'inherit'}} />
          </div>
          <div style={{marginBottom:'14px'}}>
            <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Description (optional)</div>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} placeholder="What was checked or found..." style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'9px 11px',fontSize:'13px',color:'#fff',resize:'none',boxSizing:'border-box',fontFamily:'inherit'}} />
          </div>
          <div style={{marginBottom:'14px'}}>
            <div style={{display:'flex',gap:'8px',alignItems:'center',flexWrap:'wrap'}}>
              {photoUrl && (
                <div style={{position:'relative'}}>
                  <img src={photoUrl} style={{width:56,height:56,borderRadius:'8px',objectFit:'cover',border:'1px solid rgba(255,255,255,0.1)'}} />
                  <button onClick={() => setPhotoUrl('')} style={{position:'absolute',top:-6,right:-6,width:18,height:18,background:'rgba(239,68,68,0.9)',borderRadius:'50%',border:'none',color:'#fff',fontSize:'11px',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>x</button>
                </div>
              )}
              {cameraSheet}
              {createPortal(<input ref={photoInputRef} type="file" accept="image/*" style={{position:'absolute',top:0,left:0,width:'1px',height:'1px',opacity:0,pointerEvents:'none'}} onChange={uploadPhoto} />, document.body)}
              {!uploading && (
                <button type="button" onClick={openCamera} style={{padding:'8px 14px',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',cursor:'pointer',fontSize:'12px',color:'rgba(255,255,255,0.5)'}}>
                  {photoUrl ? 'Change photo' : 'Take / upload photo'}
                </button>
              )}
              {uploading && <span style={{fontSize:'11px',color:'rgba(255,255,255,0.4)'}}>Uploading...</span>}
              {uploadError && <span style={{fontSize:'11px',color:'#ef4444'}}>{uploadError}</span>}
            </div>
          </div>
          {isRoutePlanner && route?.id && currentPos && (
            <div onClick={() => setSavePermanent(p => !p)} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'11px 13px',background:savePermanent?'rgba(167,139,250,0.08)':'rgba(255,255,255,0.03)',border:`1px solid ${savePermanent?'rgba(167,139,250,0.3)':'rgba(255,255,255,0.07)'}`,borderRadius:'10px',marginBottom:'14px',cursor:'pointer'}}>
              <div><div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>Save as permanent checkpoint</div><div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'1px'}}>Add to {route.name} for future patrols</div></div>
              <div style={{width:'38px',height:'22px',background:savePermanent?'#a78bfa':'rgba(255,255,255,0.1)',borderRadius:'999px',position:'relative',transition:'background 0.2s',flexShrink:0}}><div style={{position:'absolute',top:3,left:savePermanent?'auto':'3px',right:savePermanent?'3px':'auto',width:16,height:16,background:'#fff',borderRadius:'50%',transition:'all 0.2s'}} /></div>
            </div>
          )}
          <button onClick={save} disabled={saving || !name.trim()} style={{width:'100%',padding:'14px',background:'#1a52a8',border:'none',borderRadius:'10px',color:'#fff',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity:saving||!name.trim()?0.5:1}}>
            {saving ? 'Saving...' : 'Save Checkpoint'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Report Modal ─────────────────────────────────────────────────────────────
function ReportModal({ user, site, session, onClose }) {
  const [type, setType] = useState('INCIDENT');
  const [notes, setNotes] = useState('');
  const [clientReportable, setClientReportable] = useState(false);
  const [media, setMedia] = useState([]);
  const [saving, setSaving] = useState(false);
  const mediaInputRef = useRef(null);
  const [openCamera, cameraSheet] = useInAppCamera(mediaInputRef, e => handleMedia(e), 'Video or gallery instead');
  const types = [
    { key:'INCIDENT', label:'Security Incident', color:'#ef4444' },
    { key:'ALARM', label:'Alarm Activation', color:'#f97316' },
    { key:'ACCESS_CONTROL', label:'Access / Entry', color:'#3b82f6' },
    { key:'GENERAL', label:'Safety / Hazard', color:'#fbbf24' },
    { key:'VEHICLE_CHECK', label:'Suspicious Vehicle', color:'#a78bfa' },
    { key:'MAINTENANCE', label:'Maintenance', color:'rgba(255,255,255,0.5)' },
    { key:'GENERAL', label:'Other', color:'rgba(255,255,255,0.35)' },
  ];
  async function handleMedia(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const previews = files.map(rawFile => ({ url: URL.createObjectURL(rawFile), name: rawFile.name, type: rawFile.type, uploading: true }));
    setMedia(prev => [...prev, ...previews]);
    const token = await window.__clerkGetToken?.() || '';
    const uploads = await Promise.all(files.map(async rawFile => {
      try {
        const file = isImage(rawFile) ? await compressImage(rawFile) : rawFile;
        const form = new FormData(); form.append('file', file);
        const API = import.meta.env.VITE_API_URL || 'https://dob-live-api.onrender.com';
        const res = await fetch(`${API}/api/patrols/media/upload`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
        const data = await res.json(); return { url: data.url, name: rawFile.name, type: rawFile.type };
      } catch (err) { console.error('Media upload error:', err); return null; }
    }));
    setMedia(prev => {
      const withoutPreviews = prev.filter(m => !m.uploading);
      return [...withoutPreviews, ...uploads.filter(Boolean)];
    });
  }
  async function submit() {
    if (!notes.trim()) { alert('Please add a description'); return; }
    setSaving(true);
    try {
      await api.logs.create({ site_id: site?.id, log_type: type, title: `Patrol Report: ${types.find(t=>t.key===type)?.label}`, description: notes, client_reportable: clientReportable, type_data: { media, patrol_session_id: session?.id } });
      onClose();
    } catch (e) { alert('Error: ' + e.message); }
    finally { setSaving(false); }
  }
  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'flex-end'}}>
      <div style={{background:'#0f1929',borderRadius:'16px 16px 0 0',padding:'0 0 20px',width:'100%',maxHeight:'90vh',overflowY:'auto',border:'1px solid rgba(255,255,255,0.08)'}}>
        <div style={{width:'40px',height:'4px',background:'rgba(255,255,255,0.15)',borderRadius:'2px',margin:'10px auto 0'}} />
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 16px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
          <div><div style={{fontSize:'14px',fontWeight:700,color:'#fff'}}>Log Occurrence</div><div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'1px'}}>{site?.name}</div></div>
          <button onClick={onClose} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'20px',cursor:'pointer'}}>×</button>
        </div>
        <div style={{padding:'14px 16px'}}>
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Type</div>
          <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'14px'}}>
            {types.map(t => (<button key={t.key} onClick={() => setType(t.key)} style={{padding:'6px 12px',background:type===t.key?`rgba(${hexToRgb(t.color)},0.15)`:'rgba(255,255,255,0.04)',border:`${type===t.key?'1.5':'1'}px solid ${type===t.key?t.color:'rgba(255,255,255,0.08)'}`,borderRadius:'8px',fontSize:'12px',color:type===t.key?t.color:'rgba(255,255,255,0.5)',fontWeight:type===t.key?600:400,cursor:'pointer'}}>{t.label}</button>))}
          </div>
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Description</div>
          <textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={3} placeholder="Describe what you found..." style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'9px 11px',fontSize:'13px',color:'#fff',resize:'none',boxSizing:'border-box',marginBottom:'14px'}} />
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Photos / Video</div>
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'8px'}}>
            {media.map((m, i) => (<div key={i} style={{width:56,height:56,borderRadius:'8px',background:'#1a2535',border:'1px solid rgba(255,255,255,0.1)',overflow:'hidden',position:'relative'}}>{m.type?.startsWith('image') ? <img src={m.url} style={{width:'100%',height:'100%',objectFit:'cover'}} /> : <div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'rgba(255,255,255,0.4)'}}>video</div>}<button onClick={() => setMedia(p => p.filter((_,j)=>j!==i))} style={{position:'absolute',top:1,right:1,width:16,height:16,background:'rgba(239,68,68,0.9)',borderRadius:'50%',border:'none',color:'#fff',fontSize:10,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>x</button></div>))}
          </div>
          {cameraSheet}
          {createPortal(<input ref={mediaInputRef} type="file" accept="image/*,video/*" multiple style={{position:'absolute',top:0,left:0,width:'1px',height:'1px',opacity:0,pointerEvents:'none'}} onChange={handleMedia} />, document.body)}
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'14px'}}>
            <button type="button" onClick={openCamera} style={{width:64,height:64,borderRadius:'8px',background:'rgba(255,255,255,0.03)',border:'1.5px dashed rgba(59,130,246,0.35)',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',cursor:'pointer',gap:'2px'}}>
              <div style={{fontSize:'18px',color:'rgba(59,130,246,0.5)',lineHeight:1}}>+</div>
              <div style={{fontSize:'9px',color:'rgba(255,255,255,0.3)'}}>Photo/Video</div>
            </button>
          </div>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'11px 13px',background:clientReportable?'rgba(59,130,246,0.07)':'rgba(255,255,255,0.03)',border:`1px solid ${clientReportable?'rgba(59,130,246,0.25)':'rgba(255,255,255,0.07)'}`,borderRadius:'10px',marginBottom:'14px',cursor:'pointer'}} onClick={() => setClientReportable(p => !p)}>
            <div><div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>Report to client</div><div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'1px'}}>{clientReportable ? 'Visible in client portal + ops' : 'Ops only'}</div></div>
            <div style={{width:'38px',height:'22px',background:clientReportable?'#3b82f6':'rgba(255,255,255,0.1)',borderRadius:'999px',position:'relative',transition:'background 0.2s',flexShrink:0}}><div style={{position:'absolute',top:3,left:clientReportable?'auto':'3px',right:clientReportable?'3px':'auto',width:16,height:16,background:'#fff',borderRadius:'50%',transition:'all 0.2s'}} /></div>
          </div>
          <button onClick={submit} disabled={saving} style={{width:'100%',padding:'14px',background:'#1a52a8',border:'none',borderRadius:'10px',color:'#fff',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity:saving?0.7:1}}>{saving ? 'Submitting...' : 'Submit Report'}</button>
        </div>
      </div>
    </div>
  );
}

// ── Occurrence Modal ─────────────────────────────────────────────────────────
const SERIOUS_CATEGORIES = [
  { key:'INCIDENT', label:'INCIDENT', sub:'Crime · Disturbance · Threat', color:'#ef4444', bg:'rgba(239,68,68,0.12)', border:'rgba(239,68,68,0.4)' },
  { key:'FIRE_ALARM', label:'FIRE / EVACUATION', sub:'Fire alarm · Evacuation', color:'#ef4444', bg:'rgba(239,68,68,0.08)', border:'rgba(239,68,68,0.3)' },
  { key:'ALARM', label:'ALARM ACTIVATION', sub:'Intruder · Technical', color:'#f59e0b', bg:'rgba(245,158,11,0.1)', border:'rgba(245,158,11,0.35)' },
  { key:'INCIDENT', label:'SUSPICIOUS PERSON', sub:'Person of interest', color:'#f59e0b', bg:'rgba(245,158,11,0.08)', border:'rgba(245,158,11,0.3)' },
];
const STANDARD_CATEGORIES = ['Abandoned Vehicle','Fly Tipping','H&S Hazard','Unsecured Building/Door','Criminal Damage','Trespass','Theft','Other'];

function OccurrenceModal({ site, shift, currentPos, onClose }) {
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [media, setMedia] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const mediaInputRef = useRef(null);
  const [openCamera, cameraSheet] = useInAppCamera(mediaInputRef, e => handleMedia(e), 'Video or gallery instead');

  async function handleMedia(e) {
    if (media.length >= 5) return;
    const files = Array.from(e.target.files || []);
    const rawFiles = files.slice(0, 5 - media.length);
    if (!rawFiles.length) return;
    const previews = rawFiles.map(rawFile => ({ url: URL.createObjectURL(rawFile), name: rawFile.name, type: rawFile.type, uploading: true }));
    setMedia(prev => [...prev, ...previews].slice(0, 5));
    const token = await window.__clerkGetToken?.() || '';
    const uploads = await Promise.all(rawFiles.map(async rawFile => {
      try {
        const file = isImage(rawFile) ? await compressImage(rawFile) : rawFile;
        const form = new FormData(); form.append('file', file);
        const API = import.meta.env.VITE_API_URL || 'https://dob-live-api.onrender.com';
        const res = await fetch(`${API}/api/patrols/media/upload`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
        const data = await res.json(); return { url: data.url, name: rawFile.name, type: rawFile.type };
      } catch (err) { console.error('Media upload error:', err); return null; }
    }));
    setMedia(prev => {
      const withoutPreviews = prev.filter(m => !m.uploading);
      return [...withoutPreviews, ...uploads.filter(Boolean)].slice(0, 5);
    });
  }


  async function submit() {
    if (!description.trim()) return;
    setSaving(true);
    try {
      await api.logs.create({
        log_type: SERIOUS_CATEGORIES.find(c => c.key === category) ? category : 'GENERAL',
        title: category || 'Other',
        description,
        client_reportable: false,
        site_id: site?.id,
        shift_id: shift?.id || null,
        occurred_at: new Date().toISOString(),
        latitude: currentPos?.lat,
        longitude: currentPos?.lng,
        type_data: {
          category,
          ...(media.length ? { media } : {}),
        },
      });
      setSaved(true); setTimeout(() => onClose(), 1500);
    } catch (e) { alert('Error: ' + e.message); }
    finally { setSaving(false); }
  }

  if (saved) return (<div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center'}}><div style={{background:'#0f1929',borderRadius:'16px',padding:'2rem 3rem',textAlign:'center'}}><div style={{fontSize:'2rem',marginBottom:'0.5rem'}}>✓</div><div style={{fontSize:'15px',fontWeight:700,color:'#4ade80'}}>Logged</div></div></div>);

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.7)',zIndex:9999,display:'flex',alignItems:'flex-end'}}>
      <div style={{background:'#0f1929',borderRadius:'16px 16px 0 0',padding:'0 0 20px',width:'100%',maxHeight:'90vh',overflowY:'auto',border:'1px solid rgba(255,255,255,0.08)'}}>
        <div style={{width:'40px',height:'4px',background:'rgba(255,255,255,0.15)',borderRadius:'2px',margin:'10px auto 0'}} />
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'12px 16px',borderBottom:'1px solid rgba(255,255,255,0.06)'}}>
          <div><div style={{fontSize:'14px',fontWeight:700,color:'#fff'}}>Log Occurrence</div><div style={{fontSize:'11px',color:'rgba(255,255,255,0.35)',marginTop:'1px'}}>{site?.name}</div></div>
          <button onClick={onClose} style={{background:'none',border:'none',color:'rgba(255,255,255,0.4)',fontSize:'20px',cursor:'pointer'}}>×</button>
        </div>
        <div style={{padding:'14px 16px'}}>

          {/* Category — serious at top */}
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Category</div>
          <div style={{display:'flex',flexDirection:'column',gap:'6px',marginBottom:'10px'}}>
            {SERIOUS_CATEGORIES.map(c => (
              <button key={c.key} onClick={() => setCategory(c.key)}
                style={{width:'100%',padding:'10px 12px',background:category===c.key?c.bg:'transparent',border:`1.5px solid ${category===c.key?c.border:'rgba(255,255,255,0.08)'}`,borderRadius:'8px',cursor:'pointer',textAlign:'left',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <div>
                  <div style={{fontSize:'13px',fontWeight:700,color:category===c.key?c.color:'rgba(255,255,255,0.6)'}}>{c.label}</div>
                  <div style={{fontSize:'10px',color:category===c.key?c.color:'rgba(255,255,255,0.3)',opacity:0.7,marginTop:'1px'}}>{c.sub}</div>
                </div>
                {category===c.key && <span style={{color:c.color,fontSize:'14px'}}>✓</span>}
              </button>
            ))}
          </div>
          <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'14px'}}>
            {STANDARD_CATEGORIES.map(c => (
              <button key={c} onClick={() => setCategory(c)}
                style={{padding:'7px 12px',background:category===c?'rgba(59,130,246,0.15)':'rgba(255,255,255,0.04)',border:`1px solid ${category===c?'rgba(59,130,246,0.4)':'rgba(255,255,255,0.08)'}`,borderRadius:'6px',fontSize:'12px',color:category===c?'#60a5fa':'rgba(255,255,255,0.5)',fontWeight:category===c?600:400,cursor:'pointer'}}>
                {c}
              </button>
            ))}
          </div>

          {/* Description */}
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'6px'}}>Description *</div>
          <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder="Describe what you found..."
            style={{width:'100%',background:'rgba(255,255,255,0.05)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'8px',padding:'9px 11px',fontSize:'13px',color:'#fff',resize:'none',boxSizing:'border-box',marginBottom:'14px',fontFamily:'inherit'}} />

          {/* Location */}
          {currentPos && (
            <div style={{marginBottom:'14px',padding:'8px 10px',background:'rgba(255,255,255,0.03)',borderRadius:'6px',border:'1px solid rgba(255,255,255,0.06)'}}>
              <div style={{fontSize:'10px',color:'rgba(255,255,255,0.3)'}}>GPS: {currentPos.lat.toFixed(5)}, {currentPos.lng.toFixed(5)}</div>
              <div style={{fontSize:'10px',color:'rgba(255,255,255,0.2)',marginTop:'2px'}}>///what3words</div>
            </div>
          )}

          {/* Photos / Video */}
          <div style={{fontSize:'10px',fontWeight:700,color:'rgba(255,255,255,0.3)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'8px'}}>Photos / Video (optional) — max 5</div>
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'8px'}}>
            {media.map((m, i) => (
              <div key={i} style={{width:56,height:56,borderRadius:'8px',background:'#1a2535',border:'1px solid rgba(255,255,255,0.1)',overflow:'hidden',position:'relative'}}>
                {m.type?.startsWith('image') ? <img src={m.url} style={{width:'100%',height:'100%',objectFit:'cover'}} /> : <div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'rgba(255,255,255,0.4)'}}>video</div>}
                <button onClick={() => setMedia(p => p.filter((_,j)=>j!==i))} style={{position:'absolute',top:1,right:1,width:16,height:16,background:'rgba(239,68,68,0.9)',borderRadius:'50%',border:'none',color:'#fff',fontSize:10,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>x</button>
              </div>
            ))}
          </div>
          {cameraSheet}
          {createPortal(<input ref={mediaInputRef} type="file" accept="image/*,video/*" multiple style={{position:'absolute',top:0,left:0,width:'1px',height:'1px',opacity:0,pointerEvents:'none'}} onChange={handleMedia} />, document.body)}
          {media.length < 5 && (
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'14px'}}>
              <button type="button" onClick={openCamera} style={{width:64,height:64,borderRadius:'8px',background:'rgba(255,255,255,0.03)',border:'1.5px dashed rgba(59,130,246,0.35)',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',cursor:'pointer',gap:'2px'}}>
                <div style={{fontSize:'18px',color:'rgba(59,130,246,0.5)',lineHeight:1}}>+</div>
                <div style={{fontSize:'9px',color:'rgba(255,255,255,0.3)'}}>Photo/Video</div>
              </button>
            </div>
          )}

          {/* Submit */}
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={onClose} style={{flex:1,padding:'14px',background:'rgba(255,255,255,0.07)',border:'1px solid rgba(255,255,255,0.1)',borderRadius:'10px',color:'rgba(255,255,255,0.6)',fontSize:'14px',fontWeight:600,cursor:'pointer'}}>Cancel</button>
            <button onClick={submit} disabled={saving || !description.trim()}
              style={{flex:2,padding:'14px',background:'#1a52a8',border:'none',borderRadius:'10px',color:'#fff',fontSize:'14px',fontWeight:700,cursor:'pointer',opacity:saving||!description.trim()?0.5:1}}>
              {saving ? 'LOGGING...' : 'LOG OCCURRENCE'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function hexToRgb(hex) {
  if (!hex.startsWith('#')) return '255,255,255';
  const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
  return `${r},${g},${b}`;
}

// ── Officer Patrol History Screen ─────────────────────────────────────────────
export function PatrolHistoryOfficerScreen({ user, site }) {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const S = {
    container: { padding:'1.25rem', paddingBottom:'5rem' },
    heading: { fontSize:'16px', fontWeight:700, color:'#fff', marginBottom:'4px' },
    sub: { fontSize:'13px', color:'rgba(255,255,255,0.4)', marginBottom:'1.25rem' },
    card: { background:'#1a2235', border:'1px solid rgba(255,255,255,0.08)', borderRadius:'10px', padding:'0.875rem', marginBottom:'0.625rem', cursor:'pointer' },
    row: { display:'flex', alignItems:'center', justifyContent:'space-between', gap:'0.5rem' },
    badge: { fontSize:'10px', fontWeight:700, padding:'2px 7px', borderRadius:'999px', background:'rgba(74,222,128,0.15)', color:'#4ade80', border:'1px solid rgba(74,222,128,0.25)' },
    meta: { fontSize:'12px', color:'rgba(255,255,255,0.4)', marginTop:'4px' },
    stat: { fontSize:'11px', color:'rgba(255,255,255,0.35)', textAlign:'center' },
    statVal: { fontSize:'15px', fontWeight:700, color:'#fff', textAlign:'center' },
  };

  useEffect(() => {
    async function load() {
      try {
        const res = await api.patrols.listSessions({ limit: 50, ...(site?.id ? { site_id: site.id } : {}) });
        setSessions(res.data || []);
      } catch (err) { console.error(err); }
      finally { setLoading(false); }
    }
    load();
  }, [site]);

  async function open(s) {
    if (s.gps_trail != null) { setSelected(s); return; }
    setLoadingDetail(true);
    try {
      const res = await api.patrols.getSession(s.id);
      setSelected(res.data);
    } catch (err) { alert('Failed to load patrol'); }
    finally { setLoadingDetail(false); }
  }

  const fmtDate = t => t ? new Date(t).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'Europe/London' }) : '—';
  const fmtTime = t => t ? new Date(t).toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', timeZone:'Europe/London' }) : '—';
  const duration = s => s.started_at && s.ended_at ? Math.round((new Date(s.ended_at) - new Date(s.started_at)) / 60000) : null;
  const fmtDur = d => d == null ? '—' : d >= 60 ? `${Math.floor(d/60)}h ${d%60}m` : `${d}m`;

  return (
    <div style={S.container}>
      <div style={S.heading}>Patrol History</div>
      <div style={S.sub}>{site?.name || 'All sites'} — tap to view route</div>

      {loading ? (
        <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}>
          <div className="spinner" style={{borderTopColor:'#3b82f6',borderColor:'rgba(255,255,255,0.1)',width:'2rem',height:'2rem'}} />
        </div>
      ) : sessions.length === 0 ? (
        <div style={{textAlign:'center',padding:'3rem',color:'rgba(255,255,255,0.3)',fontSize:'14px'}}>No patrols recorded yet</div>
      ) : (
        sessions.map(s => {
          const d = duration(s);
          const cps = s.checkpoints_completed?.length || 0;
          return (
            <div key={s.id} style={S.card} onClick={() => open(s)}>
              <div style={S.row}>
                <div>
                  <div style={{fontSize:'14px',fontWeight:600,color:'#fff'}}>{fmtDate(s.started_at)}</div>
                  <div style={S.meta}>{fmtTime(s.started_at)}{s.ended_at ? ` → ${fmtTime(s.ended_at)}` : ' (active)'}</div>
                </div>
                <span style={S.badge}>{s.status === 'completed' ? 'Complete' : s.status}</span>
              </div>
              <div style={{display:'flex',gap:'1rem',marginTop:'0.625rem'}}>
                <div><div style={S.statVal}>{fmtDur(d)}</div><div style={S.stat}>Duration</div></div>
                <div><div style={S.statVal}>{cps}</div><div style={S.stat}>Checkpoints</div></div>
                <div><div style={S.statVal}>{s.gps_trail?.length || '—'}</div><div style={S.stat}>GPS pts</div></div>
              </div>
              <div style={{fontSize:'11px',color:'rgba(59,130,246,0.7)',marginTop:'6px'}}>Tap to view map →</div>
            </div>
          );
        })
      )}

      {loadingDetail && (
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.6)',zIndex:9999,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div className="spinner" style={{borderTopColor:'#3b82f6',borderColor:'rgba(255,255,255,0.1)',width:'2.5rem',height:'2.5rem'}} />
        </div>
      )}

      {selected && <OfficerPatrolModal session={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

// Lightweight map modal for officer UI (dark themed, mobile-first)
function OfficerPatrolModal({ session, onClose }) {
  const mapRef = useRef(null);
  const mapInst = useRef(null);
  const fmtTime = t => t ? new Date(t).toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', timeZone:'Europe/London' }) : '—';
  const checkpoints = session.checkpoints_completed || [];

  useEffect(() => {
    if (!mapRef.current || mapInst.current) return;
    function renderMap() {
      if (!window.L || !mapRef.current) return;
      const L = window.L;
      const map = L.map(mapRef.current, { zoomControl: false, attributionControl: false });
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }).addTo(map);
      const pts = [];
      if (session.gps_trail?.length) {
        const trail = session.gps_trail.filter(p => p.lat && p.lng).map(p => [p.lat, p.lng]);
        if (trail.length) {
          L.polyline(trail, { color:'#3b82f6', weight:3, opacity:0.9 }).addTo(map);
          L.circleMarker(trail[0], { radius:7, fillColor:'#22c55e', fillOpacity:1, color:'#fff', weight:2 }).addTo(map);
          L.circleMarker(trail[trail.length-1], { radius:7, fillColor:'#ef4444', fillOpacity:1, color:'#fff', weight:2 }).addTo(map);
          pts.push(...trail);
        }
      }
      checkpoints.forEach((cp, i) => {
        if (!cp.lat || !cp.lng) return;
        const icon = L.divIcon({ html:`<div style="width:20px;height:20px;background:#a78bfa;border:2px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;color:#0b1222">${i+1}</div>`, iconSize:[20,20], iconAnchor:[10,10] });
        L.marker([cp.lat, cp.lng], { icon }).addTo(map);
        pts.push([cp.lat, cp.lng]);
      });
      if (pts.length) map.fitBounds(pts, { padding:[24,24] });
      else map.setView([52.48,-1.89], 14);
      mapInst.current = map;
    }
    if (window.L) renderMap();
    else {
      if (!document.getElementById('leaflet-css')) { const l=document.createElement('link'); l.id='leaflet-css'; l.rel='stylesheet'; l.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l); }
      if (!document.getElementById('leaflet-js')) { const s=document.createElement('script'); s.id='leaflet-js'; s.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; s.onload=renderMap; document.head.appendChild(s); }
      else setTimeout(renderMap, 200);
    }
    return () => { if (mapInst.current) { mapInst.current.remove(); mapInst.current = null; } };
  }, [session]);

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.85)',zIndex:9999,display:'flex',flexDirection:'column'}} onClick={onClose}>
      <div style={{background:'#0f1929',borderRadius:'16px 16px 0 0',marginTop:'auto',maxHeight:'90vh',display:'flex',flexDirection:'column'}} onClick={e => e.stopPropagation()}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'1rem 1.25rem 0.75rem',borderBottom:'1px solid rgba(255,255,255,0.08)'}}>
          <div style={{fontSize:'15px',fontWeight:700,color:'#fff'}}>Patrol Route</div>
          <button onClick={onClose} style={{background:'rgba(255,255,255,0.1)',border:'none',color:'#fff',width:32,height:32,borderRadius:'50%',fontSize:'1.25rem',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center'}}>×</button>
        </div>
        <NoLocationNote own session={session} style={{ color:'#fff', margin:'0.75rem 1.25rem' }} />
        <div ref={mapRef} style={{width:'100%',height:'300px',flexShrink:0}} />
        {checkpoints.length > 0 && (
          <div style={{overflowY:'auto',padding:'0.75rem 1.25rem 1.5rem'}}>
            <div style={{fontSize:'11px',fontWeight:600,color:'rgba(255,255,255,0.4)',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:'0.5rem'}}>Checkpoints</div>
            {checkpoints.map((cp, i) => (
              <div key={i} style={{display:'flex',alignItems:'center',gap:'0.5rem',padding:'0.5rem 0',borderBottom:'1px solid rgba(255,255,255,0.05)'}}>
                <div style={{width:20,height:20,borderRadius:'50%',background:'#a78bfa',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'9px',fontWeight:700,color:'#0b1222',flexShrink:0}}>{i+1}</div>
                <div style={{flex:1,fontSize:'13px',color:'#fff'}}>{typeof cp === 'object' ? cp.name || `Checkpoint ${i+1}` : cp}</div>
                {cp.timestamp && <div style={{fontSize:'11px',color:'rgba(255,255,255,0.4)'}}>{fmtTime(cp.timestamp)}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
