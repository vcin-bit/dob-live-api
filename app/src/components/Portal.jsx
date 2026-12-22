import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation, useParams, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { api, ApiError } from '../lib/api';
import { LOG_TYPES, LOG_TYPE_CONFIG, formatDateTime, getRelativeTime } from '../lib/constants';
import {
  HomeIcon, ClipboardDocumentListIcon, MapPinIcon, ClockIcon,
  UserGroupIcon, Cog6ToothIcon, PlusIcon, ArrowRightOnRectangleIcon,
  BuildingOfficeIcon, ChartBarIcon, DocumentTextIcon, BellAlertIcon,
  UsersIcon, EyeIcon, FunnelIcon, ArrowDownTrayIcon
} from '@heroicons/react/24/outline';

function PortalApp() {
  // Each client has their own link, /portal/<site id>, so nobody sees a list of sites.
  const location = useLocation();
  const linkSiteId = (location.pathname.match(/\/portal\/([0-9a-f-]{36})/i) || [])[1] || null;

  const [session, setSession] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('portal_session')); } catch { return null; }
  });

  function login(token, site, company) {
    const s = { token, site, company };
    sessionStorage.setItem('portal_session', JSON.stringify(s));
    // Remember which site this device uses, so signing out returns to its own PIN screen.
    try { localStorage.setItem('portal_site', site.id); } catch {}
    setSession(s);
  }

  function logout() {
    sessionStorage.removeItem('portal_session');
    setSession(null);
  }

  // A link for a different site than the one signed in to asks for that site's PIN.
  const active = session && (!linkSiteId || session.site?.id === linkSiteId) ? session : null;
  let rememberedSite = null;
  try { rememberedSite = localStorage.getItem('portal_site'); } catch {}
  if (!active) return <PortalLogin onLogin={login} siteId={linkSiteId || session?.site?.id || rememberedSite || null} />;
  return <PortalDashboard session={active} onLogout={logout} />;
}

// ── Portal look and feel ─────────────────────────────────────────────────────
const RSP = { ink:'#14171C', red:'#C8102E', text:'#1B1F24', muted:'#5B6470', line:'#E3E6EA', ground:'#F4F5F7' };
const RSP_HEAD = "Oswald, 'Arial Narrow', Arial, sans-serif";

const RSP_CSS = `
.rsp{--blue:#C8102E;--blue-light:#FCE8EB;--navy:#14171C;--bg:#F4F5F7;--border:#E3E6EA;--border-strong:#C9CED6;--text:#1B1F24;--text-1:#1B1F24;--text-2:#5B6470;--text-3:#6B7480;--font:Inter,-apple-system,'Segoe UI',Arial,sans-serif;font-family:var(--font);color:#1B1F24;background:#F4F5F7;min-height:100vh}
.rsp .btn-primary:hover:not(:disabled){background:#A50D26;border-color:#A50D26}
.rsp .section-title{font-size:1rem}
.rsp-shell{display:flex;min-height:100vh;align-items:stretch}
.rsp-side{width:248px;flex-shrink:0;background:#14171C;color:#C9CED6;padding:28px 20px;display:flex;flex-direction:column;gap:28px}
.rsp-navgroups{display:flex;flex-direction:column;gap:24px;flex:1}
.rsp-navlabel{font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#9AA3AF;padding:0 12px 6px}
.rsp-navbtn{display:flex;align-items:center;justify-content:space-between;width:100%;text-align:left;padding:11px 12px;border-radius:6px;border:none;background:none;color:#C9CED6;font:500 14px Inter,-apple-system,'Segoe UI',Arial,sans-serif;cursor:pointer}
.rsp-navbtn:hover{color:#fff;background:#1F242B}
.rsp-navbtn.active{background:#C8102E;color:#fff;font-weight:600}
.rsp-menubtn{display:none;min-height:44px;padding:0 14px;background:none;border:1px solid #3A424D;border-radius:6px;color:#fff;font:600 14px Inter,Arial,sans-serif;cursor:pointer}
.rsp-main{flex:1;min-width:0;padding:32px 40px 48px;display:flex;flex-direction:column;gap:24px}
.rsp-panel{background:#fff;border:1px solid #E3E6EA;border-radius:8px}
.rsp-panelhead{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;padding:18px 24px;border-bottom:1px solid #E3E6EA}
.rsp-panelhead h2{font-size:16px;font-weight:600}
.rsp-link{background:none;border:none;color:#C8102E;font:600 14px Inter,Arial,sans-serif;cursor:pointer;padding:0}
.rsp-link:hover{text-decoration:underline}
.rsp-table{width:100%;border-collapse:collapse;font-size:14px}
.rsp-table th{text-align:left;padding:12px 16px;font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#5B6470;white-space:nowrap}
.rsp-table td{padding:14px 16px;border-top:1px solid #EEF0F2;vertical-align:top}
.rsp-table tr.rsp-click{cursor:pointer}
.rsp-table tr.rsp-click:hover td{background:#FAFAFB}
.rsp-table tr.rsp-selected td{background:#FDF3F4}
.rsp-chip{min-height:40px;padding:0 16px;background:#fff;color:#1B1F24;border:1px solid #C9CED6;border-radius:6px;font:500 14px Inter,Arial,sans-serif;cursor:pointer}
.rsp-chip.active{background:#14171C;border-color:#14171C;color:#fff;font-weight:600}
.rsp-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}
.rsp-tile{background:#fff;border:1px solid #E3E6EA;border-radius:8px;padding:20px 24px}
.rsp-tile-n{font-family:Oswald,'Arial Narrow',Arial,sans-serif;font-weight:600;font-size:40px;line-height:1}
.rsp-tile-l{font-size:14px;color:#5B6470;margin-top:8px}
.rsp-cols{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}
@media (max-width:860px){
  .rsp-shell{flex-direction:column}
  .rsp-side{width:100%;padding:16px;gap:12px}
  .rsp-brandrow{display:flex;align-items:center;justify-content:space-between}
  .rsp-menubtn{display:inline-flex;align-items:center}
  .rsp-navgroups{display:none}
  .rsp-navgroups.open{display:flex}
  .rsp-sidefoot{display:none}
  .rsp-main{padding:20px 16px 40px}
}
`;

function usePortalAssets() {
  useEffect(() => {
    if (!document.getElementById('rsp-fonts')) {
      const link = document.createElement('link'); link.id = 'rsp-fonts'; link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Oswald:wght@500;600;700&display=swap';
      document.head.appendChild(link);
    }
    if (!document.getElementById('rsp-css')) {
      const style = document.createElement('style'); style.id = 'rsp-css'; style.textContent = RSP_CSS;
      document.head.appendChild(style);
    }
  }, []);
}

// The security provider's name as a wordmark: first word in red, the rest in white.
function PortalWordmark({ name, size = 24, onDark = true }) {
  const clean = (name || '').replace(/\b(ltd|limited|plc|llp)\.?$/i, '').trim();
  if (!clean) {
    return <div style={{fontFamily:RSP_HEAD,fontWeight:700,fontSize:size,letterSpacing:'0.04em',color:onDark?'#fff':RSP.ink,textTransform:'uppercase'}}>Client Portal</div>;
  }
  const [first, ...rest] = clean.split(/\s+/);
  return (
    <div style={{fontFamily:RSP_HEAD,fontWeight:700,fontSize:size,letterSpacing:'0.04em',color:onDark?'#fff':RSP.ink,textTransform:'uppercase',lineHeight:1.1}}>
      <span style={{color:onDark?'#E8384F':RSP.red}}>{first}</span>{rest.length ? ' ' + rest.join(' ') : ''}
    </div>
  );
}

const PORTAL_LOG_LABELS = { INCIDENT:'Incident', ALARM:'Alarm', FIRE_ALARM:'Fire alarm', EMERGENCY:'Emergency', GENERAL:'Occurrence', VISITOR:'Visitor', VEHICLE_CHECK:'Vehicle', HEALTH_SAFETY:'Health & safety', MAINTENANCE:'Maintenance', ACCESS_CONTROL:'Access', CCTV_CHECK:'CCTV check', CCTV_PATROL:'CCTV check', MEDICAL:'Medical' };
const PORTAL_LOG_URGENT = ['INCIDENT','ALARM','FIRE_ALARM','EMERGENCY','MEDICAL'];

function PortalLogBadge({ type }) {
  const urgent = PORTAL_LOG_URGENT.includes(type);
  return (
    <span style={{display:'inline-block',padding:'3px 10px',borderRadius:'4px',background:urgent?'#FCE8EB':'#EEF0F2',color:urgent?'#9B0C23':'#3A424D',fontSize:'12px',fontWeight:600,whiteSpace:'nowrap'}}>
      {PORTAL_LOG_LABELS[type] || String(type || '').replace(/_/g,' ').toLowerCase().replace(/^./, c => c.toUpperCase())}
    </span>
  );
}

// The short heading a client sees for an entry: what kind of thing happened.
// The officer's full report sits behind it and opens when the entry is selected.
function portalHeadline(l) {
  let t = (l.title || '').trim().replace(/^incident\s*[—–-]\s*/i, '');
  if (!t || /^(other|incident)$/i.test(t)) {
    const d = (l.description || '').trim();
    t = d.length > 90 ? d.slice(0, 90).replace(/\s+\S*$/, '') + '…' : d;
  }
  if (t && t === t.toUpperCase()) t = t.charAt(0) + t.slice(1).toLowerCase();
  return t || '—';
}
function portalHasReport(l) {
  const d = (l.description || '').trim();
  if ((l.media || []).length > 0) return true;
  return !!d && d.replace(/[.\s]+$/, '').toLowerCase() !== portalHeadline(l).replace(/[.…\s]+$/, '').toLowerCase();
}

function portalDay(iso) {
  const tz = { timeZone:'Europe/London' };
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-CA', tz);
  const today = new Date().toLocaleDateString('en-CA', tz);
  const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', tz);
  if (day === today) return 'Today';
  if (day === yesterday) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short', ...tz });
}
function portalTime(iso) {
  return iso ? new Date(iso).toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit', timeZone:'Europe/London' }) : '—';
}
function londonDate(d) { return d.toLocaleDateString('en-CA', { timeZone:'Europe/London' }); }

function PortalLogin({ onLogin, siteId }) {
  usePortalAssets();
  const [site, setSite] = useState(null);
  const [lookup, setLookup] = useState(siteId ? 'loading' : 'none'); // loading | ready | none
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!siteId) { setLookup('none'); return; }
    let stale = false;
    setLookup('loading');
    api.portal.site(siteId)
      .then(r => { if (!stale) { setSite(r.data); setLookup('ready'); } })
      .catch(() => { if (!stale) setLookup('none'); });
    return () => { stale = true; };
  }, [siteId]);

  async function submit(e) {
    e.preventDefault();
    if (!pin) { setError('Enter your PIN'); return; }
    setLoading(true); setError(null);
    try {
      const r = await api.portal.auth(site.id, pin);
      onLogin(r.token, r.site, r.company || null);
    } catch (err) {
      setError(err.status === 429 ? 'Too many incorrect attempts. Please wait 15 minutes and try again.' : 'Incorrect PIN. Please check it and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rsp" style={{display:'flex',alignItems:'center',justifyContent:'center',padding:'1rem'}}>
      <div style={{width:'100%',maxWidth:'420px'}}>
        <div style={{background:RSP.ink,borderRadius:'8px 8px 0 0',padding:'28px 32px'}}>
          <PortalWordmark name={site?.provider} size={28} />
          <div style={{fontSize:'12px',letterSpacing:'0.14em',textTransform:'uppercase',color:'#9AA3AF',marginTop:'6px'}}>Client Portal</div>
        </div>
        <div style={{background:'#fff',border:`1px solid ${RSP.line}`,borderTop:'none',borderRadius:'0 0 8px 8px',padding:'28px 32px 32px'}}>
          {lookup === 'loading' && <div style={{display:'flex',justifyContent:'center',padding:'2rem'}}><div className="spinner" /></div>}
          {lookup === 'none' && (
            <>
              <h1 style={{fontSize:'18px',fontWeight:600,marginBottom:'8px'}}>Use your personal portal link</h1>
              <p style={{fontSize:'14px',color:RSP.muted,lineHeight:1.6}}>Your security team sent you a link to this portal for your site. Please open that link to sign in. If you cannot find it, contact your security team and they will send it again.</p>
            </>
          )}
          {lookup === 'ready' && site && (
            <>
              <div style={{fontSize:'12px',letterSpacing:'0.12em',textTransform:'uppercase',color:RSP.muted}}>{site.client_name || 'Your site'}</div>
              <h1 style={{fontFamily:RSP_HEAD,fontSize:'26px',fontWeight:600,textTransform:'uppercase',lineHeight:1.2,margin:'2px 0 6px'}}>{site.name}</h1>
              <p style={{fontSize:'14px',color:RSP.muted,marginBottom:'20px'}}>Enter the PIN provided by your security team.</p>
              {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
              <form onSubmit={submit}>
                <div className="field">
                  <label className="label" htmlFor="portal-pin">PIN</label>
                  <input id="portal-pin" type="password" inputMode="numeric" autoComplete="off" autoFocus className="input" value={pin} onChange={e => setPin(e.target.value)} placeholder="Enter site PIN" required maxLength={10} style={{letterSpacing:'0.2em',fontSize:'1.25rem',minHeight:'44px'}} />
                </div>
                <button type="submit" className="btn btn-primary" style={{width:'100%',marginTop:'0.5rem',minHeight:'46px',fontSize:'15px'}} disabled={loading}>
                  {loading ? 'Signing in...' : 'Sign in'}
                </button>
              </form>
            </>
          )}
        </div>
        <div style={{textAlign:'center',marginTop:'16px',fontSize:'13px',color:RSP.muted}}>
          Need help signing in? Contact your security team.<br />Powered by DOB Live
        </div>
      </div>
    </div>
  );
}

const PORTAL_NAV = [
  { label: null, items: [['dashboard','Overview'],['incidents','Occurrence book'],['patrols','Patrols'],['tasks','Tasks']] },
  { label: 'Your site', items: [['expected','Expected visitors'],['tenants','Tenant directory'],['distribution','Distribution list'],['codes','Site codes']] },
  { label: 'Documents', items: [['ai','Assignment instructions'],['risks','Risk assessments'],['vendor-docs','Supplier documents'],['docs','Site documents']] },
];
const PORTAL_TITLES = Object.fromEntries(PORTAL_NAV.flatMap(g => g.items));

function PortalDashboard({ session, onLogout }) {
  usePortalAssets();
  const { token, site } = session;
  const [tab, setTab] = useState('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [logs, setLogs] = useState([]);
  const [patrols, setPatrols] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [folders, setFolders] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showRaiseAlert, setShowRaiseAlert] = useState(false);
  const [editTask, setEditTask] = useState(null);
  const [taskStatusFilter, setTaskStatusFilter] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState('');
  const [openLog, setOpenLog] = useState(null);
  const [dateFrom, setDateFrom] = useState(() => londonDate(new Date(Date.now() - 6 * 86400000)));
  const [dateTo, setDateTo] = useState(() => londonDate(new Date()));

  useEffect(() => {
    async function load() {
      try {
        const [sumRes, logsRes, alertsRes, docsRes, patrolsRes] = await Promise.all([
          api.portal.summary(token),
          api.portal.logs(token, { limit: 500 }),
          api.portal.alerts(token),
          api.portal.documents(token),
          api.portal.patrols(token).catch(() => ({ data: [] })),
        ]);
        setSummary(sumRes.data);
        setLogs(logsRes.data || []);
        setAlerts(alertsRes.data || []);
        setFolders(docsRes.folders || []);
        setDocuments(docsRes.documents || []);
        setPatrols(patrolsRes.data || []);
      } catch (err) {
        if (err.status === 401) onLogout();
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [token]);

  const openAlerts = alerts.filter(a => a.status === 'open');
  const company = summary?.company || session.company || null;
  const onDuty = summary?.on_duty || [];
  function go(val) { setTab(val); setMenuOpen(false); setOpenLog(null); window.scrollTo(0, 0); }

  return (
    <div className="rsp">
      <div className="rsp-shell">
        <nav className="rsp-side" aria-label="Portal sections">
          <div className="rsp-brandrow">
            <div>
              <PortalWordmark name={company?.name} />
              <div style={{fontSize:'12px',letterSpacing:'0.14em',textTransform:'uppercase',color:'#9AA3AF',marginTop:'4px'}}>Client Portal</div>
            </div>
            <button type="button" className="rsp-menubtn" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)}>{menuOpen ? 'Close' : 'Menu'}</button>
          </div>
          <div className={`rsp-navgroups${menuOpen ? ' open' : ''}`}>
            {PORTAL_NAV.map((group, gi) => (
              <div key={gi} style={{display:'flex',flexDirection:'column',gap:'2px'}}>
                {group.label && <div className="rsp-navlabel">{group.label}</div>}
                {group.items.filter(([val]) => val !== 'ai' || site?.show_ai).map(([val, label]) => (
                  <button key={val} type="button" className={`rsp-navbtn${tab === val ? ' active' : ''}`} aria-current={tab === val ? 'page' : undefined} onClick={() => go(val)}>
                    <span>{label}</span>
                    {val === 'tasks' && openAlerts.length > 0 && <span style={{background:tab === val ? '#fff' : RSP.red,color:tab === val ? RSP.red : '#fff',borderRadius:'999px',fontSize:'11px',padding:'1px 7px',fontWeight:700}}>{openAlerts.length}</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="rsp-sidefoot" style={{fontSize:'12px',lineHeight:1.6,color:'#9AA3AF',borderTop:'1px solid #2A2F37',paddingTop:'16px'}}>
            {company?.name && <div>{company.name}</div>}
            {company?.phone && <div>{company.phone}</div>}
            <div>Powered by DOB Live</div>
          </div>
        </nav>

        <main className="rsp-main">
          <header style={{display:'flex',flexWrap:'wrap',gap:'16px',alignItems:'flex-end',justifyContent:'space-between'}}>
            <div>
              <div style={{fontSize:'12px',letterSpacing:'0.14em',textTransform:'uppercase',color:RSP.muted}}>
                {tab === 'dashboard' ? (site.client_name || 'Your site') : [site.client_name, site.name].filter(Boolean).join(' · ')}
              </div>
              <h1 style={{marginTop:'4px',fontFamily:RSP_HEAD,fontWeight:600,fontSize:'36px',lineHeight:1.15,letterSpacing:'0.01em',textTransform:'uppercase'}}>
                {tab === 'dashboard' ? site.name : PORTAL_TITLES[tab]}
              </h1>
            </div>
            <div style={{display:'flex',flexWrap:'wrap',gap:'12px',alignItems:'center'}}>
              <span style={{fontSize:'14px',color:RSP.muted}}>{new Date().toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London'})}</span>
              <button type="button" className="btn btn-primary" style={{minHeight:'44px',padding:'0 18px'}} onClick={() => setShowRaiseAlert(true)}>Raise a task</button>
              <button type="button" className="btn btn-secondary" style={{minHeight:'44px',padding:'0 16px'}} onClick={onLogout}>Sign out</button>
            </div>
          </header>

        {loading ? (
          <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div>
        ) : tab === 'dashboard' ? (
          <>
            {/* Officer on duty */}
            <section className="rsp-panel" aria-label="Officer on duty" style={{padding:'20px 24px',display:'flex',flexDirection:'column',gap:'16px'}}>
              {onDuty.length > 0 ? onDuty.map((o, i) => (
                <div key={i} style={{display:'flex',flexWrap:'wrap',gap:'20px',alignItems:'center',justifyContent:'space-between'}}>
                  <div style={{display:'flex',gap:'16px',alignItems:'center'}}>
                    <div aria-hidden="true" style={{width:48,height:48,borderRadius:'50%',background:RSP.ink,color:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontWeight:600,fontSize:'16px',flexShrink:0}}>
                      {o.name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                    </div>
                    <div>
                      <div style={{fontSize:'12px',letterSpacing:'0.12em',textTransform:'uppercase',color:RSP.muted}}>Officer on duty</div>
                      <div style={{fontSize:'20px',fontWeight:600,marginTop:'2px'}}>{o.name}</div>
                      <div style={{fontSize:'14px',color:RSP.muted,marginTop:'2px'}}>
                        {[o.sia_type ? `SIA ${o.sia_type} licence` : null, o.sia_last4 ? `ending ${o.sia_last4.replace(/[^0-9]/g,'')}` : null, o.since ? `On duty since ${portalTime(o.since)}` : null].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:'8px',padding:'8px 14px',borderRadius:'999px',background:'#E6F4EC',color:'#12603A',fontWeight:600,fontSize:'14px'}}>
                    <span aria-hidden="true" style={{width:8,height:8,borderRadius:'50%',background:'#17794A'}} />Site covered
                  </div>
                </div>
              )) : (
                <div>
                  <div style={{fontSize:'12px',letterSpacing:'0.12em',textTransform:'uppercase',color:RSP.muted}}>Officer on duty</div>
                  <div style={{fontSize:'16px',fontWeight:600,marginTop:'4px'}}>No officer is signed on at this site at the moment</div>
                </div>
              )}
            </section>

            {/* Last 7 days */}
            <section aria-label="Last 7 days">
              <h2 style={{marginBottom:'12px',fontSize:'13px',fontWeight:600,letterSpacing:'0.12em',textTransform:'uppercase',color:RSP.muted}}>Last 7 days</h2>
              <div className="rsp-tiles">
                <div className="rsp-tile"><div className="rsp-tile-n">{summary?.foot_patrols_7d || 0}</div><div className="rsp-tile-l">Patrols completed</div></div>
                <div className="rsp-tile"><div className="rsp-tile-n">{summary?.hours_delivered_7d ?? 0}</div><div className="rsp-tile-l">Hours on site{summary?.contracted_weekly > 0 ? ` of ${summary.contracted_weekly} contracted` : ''}</div></div>
                <div className="rsp-tile"><div className="rsp-tile-n" style={{color:(summary?.incidents_7d || 0) > 0 ? RSP.red : undefined}}>{summary?.incidents_7d || 0}</div><div className="rsp-tile-l">Incidents</div></div>
                <div className="rsp-tile"><div className="rsp-tile-n">{summary?.occurrences_7d ?? 0}</div><div className="rsp-tile-l">Occurrences</div></div>
              </div>
            </section>

            <div className="rsp-cols">
              <section className="rsp-panel" aria-label="Occurrence book" style={{flex:'3 1 460px',minWidth:0}}>
                <div className="rsp-panelhead"><h2>Occurrence book</h2><button type="button" className="rsp-link" onClick={() => { setLogTypeFilter(''); go('incidents'); }}>View full book</button></div>
                {logs.length === 0 ? <div style={{padding:'24px',fontSize:'14px',color:RSP.muted}}>No entries yet.</div> : (
                  <div style={{overflowX:'auto'}}>
                    <table className="rsp-table" style={{minWidth:'460px'}}>
                      <thead><tr><th scope="col" style={{paddingLeft:'24px'}}>Time</th><th scope="col">Category</th><th scope="col">Entry</th></tr></thead>
                      <tbody>
                        {logs.slice(0, 6).map(l => (
                          <tr key={l.id}>
                            <td style={{paddingLeft:'24px',whiteSpace:'nowrap',color:RSP.muted}}>{portalDay(l.occurred_at)} {portalTime(l.occurred_at)}</td>
                            <td><PortalLogBadge type={l.log_type} /></td>
                            <td style={{paddingRight:'24px',fontWeight:500}}>{portalHeadline(l)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rsp-panel" aria-label="Recent patrols" style={{flex:'2 1 320px',minWidth:0}}>
                <div className="rsp-panelhead"><h2>Recent patrols</h2><button type="button" className="rsp-link" onClick={() => go('patrols')}>Routes and map</button></div>
                {patrols.length === 0 ? <div style={{padding:'24px',fontSize:'14px',color:RSP.muted}}>No patrols in the last 7 days.</div> : (
                  <div style={{display:'flex',flexDirection:'column',fontSize:'14px'}}>
                    {patrols.slice(0, 6).map((p, i) => (
                      <div key={p.id} style={{display:'flex',justifyContent:'space-between',gap:'12px',padding:'14px 24px',borderTop:i ? '1px solid #EEF0F2' : 'none'}}>
                        <span>{portalDay(p.started_at)} {portalTime(p.started_at)}</span>
                        <span style={{color:RSP.muted,textAlign:'right'}}>{p.duration_min != null ? `${p.duration_min} min` : ''}{p.route.length ? ' · Route recorded' : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {openAlerts.length > 0 && (
              <section className="rsp-panel" aria-label="Open tasks">
                <div className="rsp-panelhead"><h2>Open tasks</h2><button type="button" className="rsp-link" onClick={() => go('tasks')}>View all</button></div>
                {openAlerts.slice(0, 3).map((a, i) => (
                  <div key={a.id} style={{display:'flex',justifyContent:'space-between',gap:'12px',padding:'14px 24px',borderTop:i ? '1px solid #EEF0F2' : 'none',fontSize:'14px'}}>
                    <span style={{fontWeight:500}}>{a.title}</span>
                    <span style={{color:RSP.muted,whiteSpace:'nowrap'}}>Raised {new Date(a.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short'})}</span>
                  </div>
                ))}
              </section>
            )}
          </>
        ) : tab === 'tasks' ? (
          <div>
            {/* Status indicators */}
            {alerts.length > 0 && (
              <div style={{display:'flex',gap:'0.5rem',marginBottom:'1rem',flexWrap:'wrap'}}>
                {[
                  { label:'All', value:'', count: alerts.length },
                  { label:'Open', value:'open', count: alerts.filter(a=>a.status==='open').length, color:'#14171C' },
                  { label:'Complete', value:'resolved', count: alerts.filter(a=>a.status==='resolved').length, color:'#10b981' },
                  { label:'Unsuccessful', value:'unsuccessful', count: alerts.filter(a=>a.status==='unsuccessful').length, color:'#dc2626' },
                ].map(f => (
                  <button key={f.value} onClick={() => setTaskStatusFilter(f.value)}
                    style={{padding:'0.25rem 0.75rem',borderRadius:'999px',border:`1px solid ${taskStatusFilter===f.value ? (f.color||'#374151') : '#d1d5db'}`,
                      background:taskStatusFilter===f.value ? (f.color||'#374151') : '#fff',
                      color:taskStatusFilter===f.value ? '#fff' : '#6b7280',fontSize:'0.75rem',fontWeight:600,cursor:'pointer'}}>
                    {f.label} {f.count > 0 && <span style={{marginLeft:'0.25rem',opacity:0.7}}>({f.count})</span>}
                  </button>
                ))}
              </div>
            )}
            {alerts.length === 0 ? (
              <div className="empty-state"><p>No tasks raised yet. Use the button above to request an action from the security team.</p></div>
            ) : (
              <div style={{display:'flex',flexDirection:'column',gap:'0.625rem'}}>
                {alerts.filter(a => !taskStatusFilter || a.status === taskStatusFilter).map(a => {
                  let responses = [];
                  try { const parsed = JSON.parse(a.description); if (Array.isArray(parsed)) responses = parsed; } catch {}
                  const descText = responses.length > 0 ? null : a.description;
                  return (
                    <div key={a.id} className="card" style={{borderLeft:`3px solid ${a.status==='resolved'?'#10b981':a.status==='unsuccessful'?'#dc2626':'#14171C'}`}}>
                      <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between'}}>
                        <div style={{flex:1}}>
                          <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{a.title}</div>
                          {descText && <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>{descText}</div>}
                          <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginTop:'0.25rem'}}>{new Date(a.created_at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})}</div>
                        </div>
                        <span className={`badge ${a.status==='resolved'?'badge-success':a.status==='unsuccessful'?'badge-danger':'badge-blue'}`}>{a.status === 'resolved' ? 'Complete' : a.status === 'unsuccessful' ? 'Unsuccessful' : 'Open'}</span>
                      </div>
                      {responses.length > 0 && (
                        <div style={{marginTop:'0.75rem',paddingTop:'0.75rem',borderTop:'1px solid var(--border)'}}>
                          <div style={{fontSize:'0.6875rem',fontWeight:600,color:'var(--text-3)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'0.375rem'}}>Updates</div>
                          {responses.map((r, i) => (
                            <div key={i} style={{padding:'0.375rem 0',fontSize:'0.8125rem',color:'var(--text-2)'}}>
                              <span style={{fontWeight:600,color:'var(--text-1)'}}>{r.name || r.from}</span>
                              <span style={{color:'var(--text-3)',marginLeft:'0.5rem',fontSize:'0.75rem'}}>{r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}) : ''}</span>
                              <div style={{marginTop:'0.125rem'}}>{r.text}</div>
                            </div>
                          ))}
                        </div>
                      )}
                      {/* Actions */}
                      {(a.status === 'open' || a.status === 'unsuccessful') && (
                        <div style={{display:'flex',gap:'0.5rem',marginTop:'0.75rem',paddingTop:'0.75rem',borderTop:'1px solid var(--border)'}}>
                          {a.status === 'open' && (
                            <>
                              <button onClick={() => setEditTask(a)} style={{fontSize:'0.75rem',color:'#14171C',background:'none',border:'1px solid #E3E6EA',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Edit</button>
                              <button onClick={async () => {
                                if (!window.confirm('Delete this task?')) return;
                                try { await api.portal.deleteAlert(token, a.id); setAlerts(prev => prev.filter(x => x.id !== a.id)); } catch {}
                              }} style={{fontSize:'0.75rem',color:'#dc2626',background:'none',border:'1px solid #fecaca',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Delete</button>
                            </>
                          )}
                          {a.status === 'unsuccessful' && (
                            <button onClick={async () => {
                              try {
                                await api.portal.updateAlert(token, a.id, { status: 'open' });
                                const r = await api.portal.alerts(token);
                                setAlerts(r.data || []);
                              } catch {}
                            }} style={{fontSize:'0.75rem',color:'#14171C',background:'#F4F5F7',border:'1px solid #C9CED6',borderRadius:'6px',padding:'0.375rem 0.75rem',cursor:'pointer',fontWeight:700}}>
                              Re-issue Task
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : tab === 'incidents' ? (
          (() => {
            const groups = { INCIDENT:['INCIDENT'], ALARM:['ALARM','FIRE_ALARM','EMERGENCY'], GENERAL:['GENERAL'], VISITOR:['VISITOR','ACCESS_CONTROL'], VEHICLE_CHECK:['VEHICLE_CHECK'], HEALTH_SAFETY:['HEALTH_SAFETY','MEDICAL'] };
            const fromDate = dateFrom ? new Date(dateFrom + 'T00:00:00') : null;
            const toDate = dateTo ? new Date(dateTo + 'T23:59:59') : null;
            const filtered = logs.filter(l => {
              if (logTypeFilter && !(groups[logTypeFilter] || [logTypeFilter]).includes(l.log_type)) return false;
              const d = new Date(l.occurred_at);
              if (fromDate && d < fromDate) return false;
              if (toDate && d > toDate) return false;
              return true;
            });
            const setRange = days => { setDateFrom(londonDate(new Date(Date.now() - (days - 1) * 86400000))); setDateTo(londonDate(new Date())); };
            return (
              <>
                <div style={{display:'flex',flexWrap:'wrap',gap:'12px',alignItems:'flex-end'}}>
                  <div><label className="label" htmlFor="ob-from">From</label><input id="ob-from" type="date" className="input" style={{minHeight:'40px',width:'160px'}} value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
                  <div><label className="label" htmlFor="ob-to">To</label><input id="ob-to" type="date" className="input" style={{minHeight:'40px',width:'160px'}} value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
                  <button type="button" className="rsp-chip" onClick={() => setRange(7)}>Last 7 days</button>
                  <button type="button" className="rsp-chip" onClick={() => setRange(30)}>Last 30 days</button>
                  <div><label className="label" htmlFor="ob-cat">Category</label>
                    <select id="ob-cat" className="input" style={{minHeight:'40px',width:'190px'}} value={logTypeFilter} onChange={e => setLogTypeFilter(e.target.value)}>
                      <option value="">All categories</option>
                      <option value="INCIDENT">Incidents</option>
                      <option value="ALARM">Alarms and emergencies</option>
                      <option value="GENERAL">Occurrences</option>
                      <option value="VISITOR">Visitors and access</option>
                      <option value="VEHICLE_CHECK">Vehicles</option>
                      <option value="HEALTH_SAFETY">Health &amp; safety</option>
                    </select>
                  </div>
                </div>
                <section className="rsp-panel" aria-label="Occurrence book entries">
                  <div className="rsp-panelhead"><h2>{filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}</h2><span style={{fontSize:'13px',color:RSP.muted}}>Select an entry to read the officer's full report</span></div>
                  {filtered.length === 0 ? <div style={{padding:'24px',fontSize:'14px',color:RSP.muted}}>No entries for this period.</div> : (
                    <div style={{overflowX:'auto'}}>
                      <table className="rsp-table" style={{minWidth:'620px'}}>
                        <thead><tr><th scope="col" style={{paddingLeft:'24px'}}>Date</th><th scope="col">Time</th><th scope="col">Category</th><th scope="col">Entry</th><th scope="col" style={{paddingRight:'24px'}}>Officer</th></tr></thead>
                        <tbody>
                          {filtered.map(l => {
                            const open = openLog === l.id;
                            return (
                              <tr key={l.id} className={`rsp-click${open ? ' rsp-selected' : ''}`} onClick={() => setOpenLog(open ? null : l.id)}>
                                <td style={{paddingLeft:'24px',whiteSpace:'nowrap',color:RSP.muted}}>{portalDay(l.occurred_at)}</td>
                                <td style={{whiteSpace:'nowrap',color:RSP.muted}}>{portalTime(l.occurred_at)}</td>
                                <td><PortalLogBadge type={l.log_type} /></td>
                                <td>
                                  <button type="button" aria-expanded={open} onClick={e => { e.stopPropagation(); setOpenLog(open ? null : l.id); }} style={{background:'none',border:'none',padding:0,font:'inherit',color:'inherit',textAlign:'left',cursor:'pointer',width:'100%'}}>
                                    <div style={{fontWeight:600}}>{portalHeadline(l)}</div>
                                    {portalHasReport(l) && (open
                                      ? <div style={{whiteSpace:'pre-wrap',lineHeight:1.6,marginTop:'8px',color:'#3A424D'}}>{l.description}</div>
                                      : <div style={{fontSize:'13px',color:RSP.red,fontWeight:600,marginTop:'2px'}}>View report{(l.media || []).length > 0 ? ` · ${l.media.length} photo${l.media.length > 1 ? 's' : ''}` : ''}</div>)}
                                  </button>
                                  {open && (l.media || []).length > 0 && (
                                    <div style={{display:'flex',flexWrap:'wrap',gap:'8px',marginTop:'12px'}}>
                                      {l.media.map((m, i) => {
                                        const isImg = !m.type || m.type.startsWith('image') || /\.(jpe?g|png|gif|webp)$/i.test(m.url);
                                        return (
                                          <a key={i} href={m.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} aria-label={`Open ${isImg ? 'photo' : 'video'} ${i + 1}`}
                                            style={{width:112,height:112,borderRadius:'6px',overflow:'hidden',border:`1px solid ${RSP.line}`,display:'flex',alignItems:'center',justifyContent:'center',background:'#EEF0F2',color:RSP.muted,fontSize:'13px',textDecoration:'none'}}>
                                            {isImg ? <img src={m.url} alt="" loading="lazy" style={{width:'100%',height:'100%',objectFit:'cover'}} /> : 'Video'}
                                          </a>
                                        );
                                      })}
                                    </div>
                                  )}
                                </td>
                                <td style={{paddingRight:'24px',whiteSpace:'nowrap',color:RSP.muted}}>{l.officer ? `${l.officer.first_name} ${l.officer.last_name}` : '—'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            );
          })()
        ) : tab === 'patrols' ? (
          <PortalPatrols token={token} />
        ) : tab === 'ai' ? (
          <PortalAssignmentInstructions token={token} site={site} />
        ) : tab === 'risks' ? (
          <PortalRiskAssessments token={token} />
        ) : tab === 'codes' ? (
          <PortalSiteCodes token={token} />
        ) : tab === 'vendor-docs' ? (
          <PortalSubcontractorDocs token={token} />
        ) : tab === 'docs' ? (
          <div>
            {folders.length === 0 && documents.length === 0 ? (
              <div className="empty-state"><p>No documents available</p></div>
            ) : (
              <>
                {folders.map(folder => {
                  const folderDocs = documents.filter(d => d.folder_id === folder.id);
                  return (
                    <div key={folder.id} className="card" style={{marginBottom:'0.875rem'}}>
                      <div style={{fontWeight:600,marginBottom:'0.75rem'}}>{folder.name}</div>
                      {folderDocs.length === 0 ? <div style={{fontSize:'0.875rem',color:'var(--text-3)'}}>No documents in this folder</div> : (
                        folderDocs.map(d => (
                          <div key={d.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'0.5rem 0',borderBottom:'1px solid var(--border)'}}>
                            <div>
                              <div style={{fontSize:'0.875rem',fontWeight:500}}>{d.name}</div>
                              <div style={{fontSize:'0.75rem',color:'var(--text-3)'}}>{d.file_size ? `${(d.file_size/1024).toFixed(0)} KB` : ''}</div>
                            </div>
                            <a href={d.storage_path?.startsWith("http") ? d.storage_path : `https://bxesqjzkuredqzvepomn.supabase.co/storage/v1/object/public/documents/${d.storage_path}`} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">View</a>
                          </div>
                        ))
                      )}
                    </div>
                  );
                })}
                {documents.filter(d => !d.folder_id).length > 0 && (
                  <div className="card">
                    <div style={{fontWeight:600,marginBottom:'0.75rem'}}>Other Documents</div>
                    {documents.filter(d => !d.folder_id).map(d => (
                      <div key={d.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'0.5rem 0',borderBottom:'1px solid var(--border)'}}>
                        <div style={{fontSize:'0.875rem',fontWeight:500}}>{d.name}</div>
                        <a href={d.storage_path?.startsWith("http") ? d.storage_path : `https://bxesqjzkuredqzvepomn.supabase.co/storage/v1/object/public/documents/${d.storage_path}`} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">View</a>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : tab === 'expected' ? (
          <PortalExpectedVisitors token={token} />
        ) : tab === 'distribution' ? (
          <PortalDistributionList token={token} />
        ) : tab === 'tenants' ? (
          <PortalTenantDirectory token={token} />
        ) : null}
        </main>
      </div>

      {showRaiseAlert && (
        <PortalRaiseAlertModal
          token={token}
          onClose={() => setShowRaiseAlert(false)}
          onSaved={() => {
            setShowRaiseAlert(false);
            api.portal.alerts(token).then(r => setAlerts(r.data||[]));
          }}
        />
      )}

      {editTask && (
        <PortalEditTaskModal
          token={token}
          task={editTask}
          onClose={() => setEditTask(null)}
          onSaved={() => {
            setEditTask(null);
            api.portal.alerts(token).then(r => setAlerts(r.data||[]));
          }}
        />
      )}
    </div>
  );
}

// ── Patrols: list of patrols carried out plus a coverage map of their GPS routes ──
function PortalPatrols({ token }) {
  const [days, setDays] = useState(7);
  const [patrols, setPatrols] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [mapReady, setMapReady] = useState(!!window.L);
  const mapRef = React.useRef(null);
  const mapInstance = React.useRef(null);
  const layerRef = React.useRef(null);

  useEffect(() => {
    let stale = false;
    setPatrols(null); setError(null); setSelected(null);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86400000);
    api.portal.patrols(token, { from: from.toISOString(), to: to.toISOString() })
      .then(r => { if (!stale) setPatrols(r.data || []); })
      .catch(e => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [token, days]);

  // Load the map library once.
  useEffect(() => {
    if (window.L) { setMapReady(true); return; }
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link'); link.id = 'leaflet-css'; link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(link);
    }
    let script = document.getElementById('leaflet-js');
    if (!script) {
      script = document.createElement('script'); script.id = 'leaflet-js';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; document.head.appendChild(script);
    }
    const onLoad = () => setMapReady(true);
    script.addEventListener('load', onLoad);
    return () => script.removeEventListener('load', onLoad);
  }, []);

  const withRoute = (patrols || []).filter(p => p.route.length > 0);

  // Draw every route in grey, with the selected patrol on top in red.
  useEffect(() => {
    if (!mapReady || !mapRef.current || !patrols) return;
    const L = window.L;
    if (!mapInstance.current) {
      mapInstance.current = L.map(mapRef.current, { zoomControl: true, attributionControl: false, scrollWheelZoom: false });
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }).addTo(mapInstance.current);
    }
    const map = mapInstance.current;
    if (layerRef.current) layerRef.current.remove();
    const layer = L.layerGroup().addTo(map);
    layerRef.current = layer;
    const all = [];
    withRoute.forEach(p => {
      if (p.id === selected) return;
      L.polyline(p.route, { color: '#ffffff', weight: 2.5, opacity: 0.7 }).addTo(layer);
      all.push(...p.route);
    });
    const sel = withRoute.find(p => p.id === selected);
    if (sel) {
      L.polyline(sel.route, { color: '#C8102E', weight: 5, opacity: 1 }).addTo(layer);
      L.circleMarker(sel.route[0], { radius: 7, fillColor: '#14171C', fillOpacity: 1, color: '#fff', weight: 2 }).addTo(layer).bindPopup('Start');
      L.circleMarker(sel.route[sel.route.length - 1], { radius: 7, fillColor: '#C8102E', fillOpacity: 1, color: '#fff', weight: 2 }).addTo(layer).bindPopup('End');
      sel.checkpoints.forEach(c => L.circleMarker([c.lat, c.lng], { radius: 5, fillColor: '#fff', fillOpacity: 1, color: '#14171C', weight: 2 }).addTo(layer).bindPopup(c.name || 'Checkpoint'));
      all.push(...sel.route);
    }
    if (sel) map.fitBounds(sel.route, { padding: [30, 30], maxZoom: 19 });
    else if (all.length) map.fitBounds(all, { padding: [30, 30], maxZoom: 19 });
  }, [mapReady, patrols, selected]);

  useEffect(() => () => { if (mapInstance.current) { mapInstance.current.remove(); mapInstance.current = null; } }, []);

  const timed = (patrols || []).filter(p => p.duration_min != null);
  const avg = timed.length ? Math.round(timed.reduce((t, p) => t + p.duration_min, 0) / timed.length) : null;

  return (
    <>
      <div style={{display:'flex',flexWrap:'wrap',gap:'8px'}}>
        {[[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 90 days']].map(([d, label]) => (
          <button key={d} type="button" className={`rsp-chip${days === d ? ' active' : ''}`} aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>
        ))}
      </div>

      {error ? <div className="rsp-panel" style={{padding:'24px',fontSize:'14px',color:'#9B0C23'}}>Patrols could not be loaded. Please try again shortly.</div>
        : !patrols ? <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div> : (
        <>
          <div className="rsp-tiles">
            <div className="rsp-tile"><div className="rsp-tile-n">{patrols.length}</div><div className="rsp-tile-l">Patrols completed</div></div>
            <div className="rsp-tile"><div className="rsp-tile-n">{withRoute.length}</div><div className="rsp-tile-l">With a recorded route</div></div>
            <div className="rsp-tile"><div className="rsp-tile-n">{avg != null ? `${avg} min` : '—'}</div><div className="rsp-tile-l">Average patrol time</div></div>
          </div>

          <div className="rsp-cols">
            <section className="rsp-panel" aria-label="Site coverage map" style={{flex:'3 1 440px',minWidth:0,overflow:'hidden'}}>
              <div className="rsp-panelhead">
                <h2>Site coverage</h2>
                <div style={{display:'flex',gap:'16px',fontSize:'13px',color:RSP.muted}}>
                  <span><span aria-hidden="true" style={{display:'inline-block',width:18,height:5,background:'#fff',border:'1px solid #7C8794',verticalAlign:'middle',marginRight:6}} />All patrols</span>
                  <span><span aria-hidden="true" style={{display:'inline-block',width:18,height:3,background:RSP.red,verticalAlign:'middle',marginRight:6}} />Selected patrol</span>
                </div>
              </div>
              {withRoute.length === 0
                ? <div style={{padding:'48px 24px',textAlign:'center',fontSize:'14px',color:RSP.muted}}>No GPS routes were recorded in this period.</div>
                : <div ref={mapRef} role="img" aria-label="Map of the site showing the routes walked on patrol" style={{height:'440px',background:'#DADEE3'}} />}
              <div style={{padding:'14px 24px',fontSize:'13px',color:RSP.muted,borderTop:`1px solid ${RSP.line}`}}>Routes are drawn from the officer's phone GPS and can drift by a few metres, especially near buildings.</div>
              {(() => {
                const sel = patrols.find(p => p.id === selected);
                if (!sel || !(sel.photos || []).length) return null;
                return (
                  <div style={{padding:'16px 24px 20px',borderTop:`1px solid ${RSP.line}`}}>
                    <h3 style={{fontSize:'14px',fontWeight:600,marginBottom:'10px'}}>Photos from this patrol ({sel.photos.length})</h3>
                    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(130px,1fr))',gap:'10px'}}>
                      {sel.photos.map((ph, i) => (
                        <a key={i} href={ph.url} target="_blank" rel="noreferrer" aria-label={`Open photo ${i + 1}`} style={{textDecoration:'none',color:'inherit'}}>
                          <img src={ph.url} alt="" loading="lazy" style={{width:'100%',aspectRatio:'1 / 1',objectFit:'cover',borderRadius:'6px',border:`1px solid ${RSP.line}`,display:'block'}} />
                          <div style={{fontSize:'12px',color:RSP.muted,marginTop:'4px',lineHeight:1.4}}>{ph.ts ? portalTime(ph.ts) : ''}{ph.note ? ` · ${ph.note}` : ''}</div>
                        </a>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </section>

            <section className="rsp-panel" aria-label="Patrols carried out" style={{flex:'2 1 360px',minWidth:0}}>
              <div className="rsp-panelhead"><h2>Patrols carried out</h2></div>
              {patrols.length === 0 ? <div style={{padding:'24px',fontSize:'14px',color:RSP.muted}}>No patrols in this period.</div> : (
                <div style={{overflowX:'auto',maxHeight:'520px',overflowY:'auto'}}>
                  <table className="rsp-table" style={{minWidth:'380px'}}>
                    <thead><tr><th scope="col" style={{paddingLeft:'20px'}}>Date</th><th scope="col">Time</th><th scope="col">Length</th><th scope="col">Photos</th><th scope="col" style={{paddingRight:'20px'}}>Route</th></tr></thead>
                    <tbody>
                      {patrols.map(p => {
                        const has = p.route.length > 0;
                        const nPhotos = (p.photos || []).length;
                        const canOpen = has || nPhotos > 0;
                        const isSel = selected === p.id;
                        return (
                          <tr key={p.id} className={`${canOpen ? 'rsp-click' : ''}${isSel ? ' rsp-selected' : ''}`} onClick={() => canOpen && setSelected(isSel ? null : p.id)}>
                            <td style={{paddingLeft:'20px',whiteSpace:'nowrap'}}>{portalDay(p.started_at)}</td>
                            <td style={{whiteSpace:'nowrap'}}>{portalTime(p.started_at)} to {portalTime(p.ended_at)}</td>
                            <td style={{whiteSpace:'nowrap',color:RSP.muted}}>{p.duration_min != null ? `${p.duration_min} min` : '—'}</td>
                            <td style={{whiteSpace:'nowrap'}}>
                              {nPhotos > 0
                                ? <button type="button" className="rsp-link" aria-pressed={isSel} onClick={e => { e.stopPropagation(); setSelected(isSel ? null : p.id); }}>{nPhotos}</button>
                                : <span style={{color:RSP.muted}}>—</span>}
                            </td>
                            <td style={{paddingRight:'20px',whiteSpace:'nowrap'}}>
                              {has
                                ? <button type="button" className="rsp-link" aria-pressed={isSel} onClick={e => { e.stopPropagation(); setSelected(isSel ? null : p.id); }}>{isSel ? 'Showing' : 'Show on map'}</button>
                                : <span style={{color:RSP.muted}}>Not recorded</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </>
  );
}

function PortalSubcontractorDocs({ token }) {
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.portal.subcontractorDocs(token)
      .then(r => setDocs(r.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  async function viewDoc(docId) {
    try {
      const res = await api.portal.subcontractorDocSigned(token, docId);
      if (res.data?.url) window.open(res.data.url, '_blank');
    } catch { alert('Could not open document'); }
  }

  if (loading) return <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div>;
  if (docs.length === 0) return <div className="empty-state"><p>No supplier documents shared for this site</p></div>;

  return (
    <div>
      <div className="section-title" style={{marginBottom:'1rem'}}>Supplier Documents</div>
      <div style={{display:'flex',flexDirection:'column',gap:'0.625rem'}}>
        {docs.map(d => (
          <div key={d.id} className="card" style={{display:'flex',alignItems:'center',justifyContent:'space-between'}}>
            <div style={{flex:1}}>
              <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{d.name}</div>
              <div style={{fontSize:'0.8125rem',color:'#6b7280',marginTop:'0.125rem'}}>
                {d.subcontractor?.company_name && <span style={{fontWeight:500}}>{d.subcontractor.company_name}</span>}
                {d.subcontractor?.service_type && <span style={{marginLeft:'0.5rem',fontSize:'0.75rem',padding:'1px 6px',borderRadius:'3px',background:'rgba(99,102,241,0.1)',color:'#6366f1',fontWeight:600}}>{d.subcontractor.service_type}</span>}
                {d.doc_type && <span style={{marginLeft:'0.5rem'}}>· {d.doc_type}</span>}
              </div>
              <div style={{fontSize:'0.75rem',color:'#9ca3af',marginTop:'0.25rem'}}>
                {new Date(d.created_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}
                {d.file_size && <span style={{marginLeft:'0.5rem'}}>{(d.file_size/1024).toFixed(0)} KB</span>}
              </div>
            </div>
            <button onClick={() => viewDoc(d.id)} className="btn btn-secondary btn-sm">View</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function PortalAssignmentInstructions({ token, site }) {
  const [ai, setAI] = useState(null);
  const [loading, setLoading] = useState(true);
  const [approving, setApproving] = useState(false);
  const [showApprove, setShowApprove] = useState(false);
  const [approverName, setApproverName] = useState('');
  const [approverEmail, setApproverEmail] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    api.portal.assignmentInstructions(token)
      .then(r => { setAI(r.data); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  async function approve() {
    if (!approverName.trim()) { setError('Please enter your name'); return; }
    try {
      setApproving(true); setError(null);
      await api.portal.approveAI(token, { name: approverName.trim(), email: approverEmail.trim() || null });
      setAI(prev => ({ ...prev, client_approved: true, client_approved_by: approverName.trim(), client_approved_at: new Date().toISOString() }));
      setShowApprove(false);
    } catch (e) { setError(e.message); }
    finally { setApproving(false); }
  }

  if (loading) return <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div>;
  if (!ai) return <div className="empty-state"><p>No published assignment instructions for this site</p></div>;

  return (
    <div>
      <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'1rem',flexWrap:'wrap',gap:'0.5rem'}}>
        <div>
          <div className="section-title" style={{margin:0}}>{ai.title}</div>
          <div style={{fontSize:'0.75rem',color:'#6b7280',marginTop:'0.25rem'}}>
            Revision {ai.revision} — Published {ai.published_at ? new Date(ai.published_at).toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' }) : ''}
          </div>
        </div>
        <span style={{fontSize:'0.6875rem',padding:'4px 10px',borderRadius:'999px',fontWeight:700,
          background: ai.client_approved ? 'rgba(16,185,129,0.1)' : 'rgba(245,158,11,0.1)',
          color: ai.client_approved ? '#059669' : '#d97706',
          border: `1px solid ${ai.client_approved ? 'rgba(16,185,129,0.3)' : 'rgba(245,158,11,0.3)'}`}}>
          {ai.client_approved ? `Approved by ${ai.client_approved_by}` : 'Pending client approval'}
        </span>
      </div>

      {/* Approval banner */}
      {!ai.client_approved && !showApprove && (
        <div className="card" style={{marginBottom:'1rem',borderLeft:'3px solid #f59e0b',padding:'1rem'}}>
          <div style={{fontWeight:600,marginBottom:'0.375rem'}}>Client Approval Required</div>
          <div style={{fontSize:'0.875rem',color:'#6b7280',marginBottom:'0.75rem'}}>
            Please review all sections below. Once satisfied, approve to confirm these Assignment Instructions are acceptable.
          </div>
          <button className="btn btn-primary btn-sm" onClick={() => setShowApprove(true)}>Approve Assignment Instructions</button>
        </div>
      )}

      {/* Approval form */}
      {showApprove && (
        <div className="card" style={{marginBottom:'1rem',borderLeft:'3px solid #14171C',padding:'1rem'}}>
          <div style={{fontWeight:600,marginBottom:'0.75rem'}}>Confirm Approval</div>
          {error && <div className="alert alert-danger" style={{marginBottom:'0.75rem'}}>{error}</div>}
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem',marginBottom:'0.75rem'}}>
            <div className="field" style={{margin:0}}>
              <label className="label">Your Name *</label>
              <input className="input" value={approverName} onChange={e => setApproverName(e.target.value)} placeholder="e.g. Julie Sanders" />
            </div>
            <div className="field" style={{margin:0}}>
              <label className="label">Email (optional)</label>
              <input className="input" type="email" value={approverEmail} onChange={e => setApproverEmail(e.target.value)} placeholder="e.g. julie@harrislamb.com" />
            </div>
          </div>
          <div style={{fontSize:'0.8125rem',color:'#6b7280',marginBottom:'0.75rem'}}>
            By approving, you confirm that you have reviewed Revision {ai.revision} of the Assignment Instructions for {site.name} and find them acceptable.
          </div>
          <div style={{display:'flex',gap:'0.5rem'}}>
            <button className="btn btn-primary btn-sm" onClick={approve} disabled={approving}>{approving ? 'Approving...' : 'Confirm Approval'}</button>
            <button className="btn btn-secondary btn-sm" onClick={() => setShowApprove(false)}>Cancel</button>
          </div>
        </div>
      )}

      {/* Approved banner */}
      {ai.client_approved && (
        <div className="card" style={{marginBottom:'1rem',borderLeft:'3px solid #10b981',padding:'1rem',background:'rgba(16,185,129,0.03)'}}>
          <div style={{display:'flex',alignItems:'center',gap:'0.5rem'}}>
            <span style={{color:'#059669',fontWeight:700}}>Approved</span>
            <span style={{fontSize:'0.8125rem',color:'#6b7280'}}>
              by {ai.client_approved_by} on {new Date(ai.client_approved_at).toLocaleDateString('en-GB', { day:'numeric', month:'long', year:'numeric' })}
            </span>
          </div>
        </div>
      )}

      {/* Sections */}
      <div style={{display:'flex',flexDirection:'column',gap:'0.875rem'}}>
        {(ai.sections || []).map((sec, i) => (
          <div key={i} className="card">
            <div style={{fontWeight:600,marginBottom:'0.375rem'}}>
              <span style={{color:'#14171C',marginRight:'0.375rem'}}>{i + 1}.</span>{sec.title}
            </div>
            <div style={{fontSize:'0.875rem',color:'#374151',whiteSpace:'pre-line',lineHeight:1.6}}>{sec.content}</div>
          </div>
        ))}
      </div>

      {/* Linked policies */}
      {ai.linked_policies && ai.linked_policies.length > 0 && (
        <div style={{marginTop:'1rem'}}>
          <div style={{fontSize:'0.6875rem',fontWeight:700,color:'#6b7280',textTransform:'uppercase',letterSpacing:'0.05em',marginBottom:'0.5rem'}}>Linked Policies</div>
          <div style={{display:'flex',flexWrap:'wrap',gap:'0.375rem'}}>
            {ai.linked_policies.map((p, i) => (
              <span key={i} style={{fontSize:'0.75rem',padding:'2px 8px',borderRadius:'4px',background:'#f1f5f9',border:'1px solid #e2e8f0',color:'#475569',fontWeight:500}}>{p}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function PortalRiskAssessments({ token }) {
  const [ras, setRAs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(null);

  useEffect(() => {
    api.portal.riskAssessments(token)
      .then(r => setRAs(r.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) return <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div>;
  if (ras.length === 0) return <div className="empty-state"><p>No risk assessments available for this site</p></div>;

  const levelColor = l => {
    if (!l) return '#6b7280';
    const lc = l.toLowerCase();
    if (lc === 'very high' || lc === 'critical') return '#dc2626';
    if (lc === 'high') return '#ea580c';
    if (lc === 'medium') return '#d97706';
    if (lc === 'low') return '#16a34a';
    return '#6b7280';
  };

  return (
    <div>
      <div className="section-title" style={{marginBottom:'1rem'}}>Risk Assessments</div>
      <div style={{display:'flex',flexDirection:'column',gap:'0.875rem'}}>
        {ras.map(ra => (
          <div key={ra.id} className="card">
            <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',cursor:'pointer'}} onClick={() => setExpanded(expanded === ra.id ? null : ra.id)}>
              <div style={{flex:1}}>
                <div style={{display:'flex',alignItems:'center',gap:'0.5rem',marginBottom:'0.25rem'}}>
                  <span style={{fontWeight:700,color:'#14171C',fontSize:'0.8125rem'}}>{ra.reference_number}</span>
                  <span style={{fontSize:'0.6875rem',padding:'2px 6px',borderRadius:'3px',fontWeight:700,color:levelColor(ra.overall_risk_level),background:`${levelColor(ra.overall_risk_level)}10`,border:`1px solid ${levelColor(ra.overall_risk_level)}30`}}>
                    {ra.overall_risk_level || 'Unrated'}
                  </span>
                </div>
                <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{ra.title}</div>
                {ra.scope && <div style={{fontSize:'0.8125rem',color:'#6b7280',marginTop:'0.25rem'}}>{ra.scope}</div>}
                <div style={{fontSize:'0.75rem',color:'#9ca3af',marginTop:'0.25rem'}}>
                  Assessed: {ra.assessment_date ? new Date(ra.assessment_date).toLocaleDateString('en-GB', {day:'numeric',month:'short',year:'numeric'}) : '—'}
                  {ra.review_date && <span> · Review: {new Date(ra.review_date).toLocaleDateString('en-GB', {day:'numeric',month:'short',year:'numeric'})}</span>}
                </div>
              </div>
              <span style={{fontSize:'0.75rem',color:'#9ca3af',marginLeft:'0.5rem'}}>{expanded === ra.id ? '▲' : '▼'}</span>
            </div>

            {expanded === ra.id && ra.risks && ra.risks.length > 0 && (
              <div style={{marginTop:'1rem',borderTop:'1px solid #e2e8f0',paddingTop:'0.875rem'}}>
                <div style={{fontSize:'0.6875rem',fontWeight:700,color:'#6b7280',textTransform:'uppercase',letterSpacing:'0.05em',marginBottom:'0.75rem'}}>
                  Hazards & Controls ({ra.risks.length})
                </div>
                <div style={{display:'flex',flexDirection:'column',gap:'0.75rem'}}>
                  {ra.risks.map(risk => (
                    <div key={risk.id} style={{padding:'0.75rem',background:'#f8fafc',borderRadius:'6px',border:'1px solid #f1f5f9'}}>
                      <div style={{display:'flex',alignItems:'center',gap:'0.5rem',marginBottom:'0.375rem'}}>
                        {risk.risk_category?.name && <span style={{fontSize:'0.6875rem',fontWeight:600,color:'#475569',background:'#e2e8f0',padding:'1px 6px',borderRadius:'3px'}}>{risk.risk_category.name}</span>}
                        <span style={{fontSize:'0.6875rem',fontWeight:700,color:levelColor(risk.risk_level)}}>{risk.risk_level || ''}</span>
                        {risk.residual_level && <span style={{fontSize:'0.6875rem',color:'#6b7280'}}>→ {risk.residual_level}</span>}
                      </div>
                      <div style={{fontWeight:600,fontSize:'0.875rem',marginBottom:'0.25rem'}}>{risk.hazard_description}</div>
                      {risk.who_at_risk && <div style={{fontSize:'0.8125rem',color:'#6b7280'}}><strong>Who:</strong> {risk.who_at_risk}</div>}
                      {risk.potential_consequences && <div style={{fontSize:'0.8125rem',color:'#6b7280'}}><strong>Consequences:</strong> {risk.potential_consequences}</div>}
                      {risk.existing_controls && <div style={{fontSize:'0.8125rem',color:'#374151',marginTop:'0.25rem'}}><strong>Controls:</strong> {risk.existing_controls}</div>}
                      {risk.additional_controls && <div style={{fontSize:'0.8125rem',color:'#374151'}}><strong>Additional:</strong> {risk.additional_controls}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function PortalSiteCodes({ token }) {
  const [codes, setCodes] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.portal.codes(token)
      .then(r => setCodes(r.data || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) return <div style={{display:'flex',justifyContent:'center',padding:'4rem'}}><div className="spinner" /></div>;
  if (codes.length === 0) return <div className="empty-state"><p>No site codes configured</p></div>;

  return (
    <div>
      <div className="section-title" style={{marginBottom:'1rem'}}>Site Codes</div>
      <div className="card">
        <table style={{width:'100%',borderCollapse:'collapse',fontSize:'0.875rem'}}>
          <thead>
            <tr style={{borderBottom:'2px solid #e2e8f0'}}>
              <th style={{textAlign:'left',padding:'0.5rem 0.75rem',fontWeight:600,color:'#6b7280',fontSize:'0.75rem',textTransform:'uppercase',letterSpacing:'0.05em'}}>Label</th>
              <th style={{textAlign:'left',padding:'0.5rem 0.75rem',fontWeight:600,color:'#6b7280',fontSize:'0.75rem',textTransform:'uppercase',letterSpacing:'0.05em'}}>Code</th>
              <th style={{textAlign:'left',padding:'0.5rem 0.75rem',fontWeight:600,color:'#6b7280',fontSize:'0.75rem',textTransform:'uppercase',letterSpacing:'0.05em'}}>Type</th>
              <th style={{textAlign:'left',padding:'0.5rem 0.75rem',fontWeight:600,color:'#6b7280',fontSize:'0.75rem',textTransform:'uppercase',letterSpacing:'0.05em'}}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {codes.map(c => (
              <tr key={c.id} style={{borderBottom:'1px solid #f1f5f9'}}>
                <td style={{padding:'0.625rem 0.75rem',fontWeight:600}}>{c.label}</td>
                <td style={{padding:'0.625rem 0.75rem',fontFamily:'monospace',fontSize:'0.9375rem',fontWeight:700,color:'#14171C',letterSpacing:'0.1em'}}>{c.code}</td>
                <td style={{padding:'0.625rem 0.75rem',color:'#6b7280'}}>{c.code_type || '—'}</td>
                <td style={{padding:'0.625rem 0.75rem',color:'#6b7280',fontSize:'0.8125rem'}}>{c.notes || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PortalRaiseAlertModal({ token, onClose, onSaved }) {
  const [form, setForm] = useState({ title:'', description:'' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function send() {
    if (!form.title.trim()) { setError('Please describe the task'); return; }
    try {
      setSaving(true);
      await api.portal.raiseAlert(token, form);
      onSaved();
    } catch(e){ setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Raise a Task</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field"><label className="label">What do you need us to do?</label><input className="input" value={form.title} onChange={e=>setForm(f=>({...f,title:e.target.value}))} placeholder="e.g. Check the back fence tonight" /></div>
        <div className="field"><label className="label">Additional details (optional)</label><textarea className="input" rows={4} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))} placeholder="Any extra information that will help the team..." /></div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={saving}>{saving?'Sending...':'Submit Task'}</button>
        </div>
      </div>
    </div>
  );
}

function PortalEditTaskModal({ token, task, onClose, onSaved }) {
  const [form, setForm] = useState({ title: task.title || '', description: task.description || '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Don't show raw JSON in description field
  useEffect(() => {
    try { const p = JSON.parse(task.description); if (Array.isArray(p)) setForm(f => ({...f, description: ''})); } catch {}
  }, []);

  async function save() {
    if (!form.title.trim()) { setError('Task description required'); return; }
    try {
      setSaving(true);
      await api.portal.updateAlert(token, task.id, { title: form.title, description: form.description || null });
      onSaved();
    } catch(e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Edit Task</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field"><label className="label">What do you need us to do?</label><input className="input" value={form.title} onChange={e=>setForm(f=>({...f,title:e.target.value}))} /></div>
        <div className="field"><label className="label">Additional details (optional)</label><textarea className="input" rows={4} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))} /></div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving?'Saving...':'Save Changes'}</button>
        </div>
      </div>
    </div>
  );
}

// ── PORTAL EXPECTED VISITORS ──────────────────────────────────────────────
function PortalExpectedVisitors({ token }) {
  const [showForm, setShowForm] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editBooking, setEditBooking] = useState(null);
  const [cancelConfirm, setCancelConfirm] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  async function load() {
    try {
      const res = await api.portal.listExpectedVisitors(token);
      const rows = res.data || [];
      const groups = {};
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
      rows.forEach(r => {
        const gid = r.booking_group_id;
        if (!gid) return;
        if (!groups[gid]) {
          groups[gid] = {
            booking_group_id: gid, visitor_name: r.visitor_name, company_name: r.company_name,
            who_visiting: r.who_visiting, vehicle_reg: r.vehicle_reg,
            personnel_count: r.personnel_count, expected_time: r.expected_time, notes: r.notes, days: [],
          };
        }
        groups[gid].days.push({ date: r.expected_date, status: r.status });
      });
      const grouped = Object.values(groups).map(g => {
        g.days.sort((a, b) => a.date.localeCompare(b.date));
        g.date_from = g.days[0].date;
        g.date_to = g.days[g.days.length - 1].date;
        g.day_count = g.days.length;
        const allCancelled = g.days.every(d => d.status === 'cancelled');
        const hasExpectedFuture = g.days.some(d => d.status === 'expected' && d.date >= today);
        const hasOnSite = g.days.some(d => d.status === 'on_site');
        const hasArrived = g.days.some(d => d.status === 'on_site' || d.status === 'signed_out');
        if (allCancelled) g.rolled_status = 'Cancelled';
        else if (hasExpectedFuture) g.rolled_status = hasArrived ? 'Upcoming (partly arrived)' : 'Upcoming';
        else if (hasOnSite) g.rolled_status = 'On site';
        else g.rolled_status = 'Completed';
        return g;
      });
      grouped.sort((a, b) => b.date_from.localeCompare(a.date_from));
      setBookings(grouped);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function cancelBooking(groupId) {
    setCancelling(true);
    try {
      await api.portal.cancelExpectedVisitorGroup(token, groupId);
      setCancelConfirm(null);
      load();
    } catch (err) { alert(err.message); }
    finally { setCancelling(false); }
  }

  const upcoming = bookings.filter(b => b.rolled_status.startsWith('Upcoming') || b.rolled_status === 'On site');
  const past = bookings.filter(b => b.rolled_status === 'Completed' || b.rolled_status === 'Cancelled');
  const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—';
  const statusBadge = (s) => {
    const colors = { 'Upcoming': { bg: 'rgba(26,82,168,0.1)', c: '#14171C' }, 'Upcoming (partly arrived)': { bg: 'rgba(26,82,168,0.1)', c: '#14171C' }, 'On site': { bg: 'rgba(16,185,129,0.1)', c: '#10b981' }, 'Completed': { bg: '#f1f5f9', c: '#64748b' }, 'Cancelled': { bg: '#fef2f2', c: '#9ca3af' } };
    const col = colors[s] || colors['Completed'];
    return <span style={{fontSize:'0.6875rem',fontWeight:600,padding:'0.125rem 0.5rem',borderRadius:'999px',background:col.bg,color:col.c,whiteSpace:'nowrap'}}>{s}</span>;
  };

  function BookingCard({ b, actions }) {
    return (
      <div className="card" style={{marginBottom:'0.625rem',borderLeft: b.rolled_status === 'Cancelled' ? '3px solid #e2e8f0' : b.rolled_status.startsWith('Upcoming') ? '3px solid #14171C' : b.rolled_status === 'On site' ? '3px solid #10b981' : '3px solid #e2e8f0'}}>
        <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:'0.75rem'}}>
          <div style={{flex:1}}>
            <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{b.visitor_name}</div>
            {b.company_name && <div style={{fontSize:'0.8125rem',color:'var(--text-2)'}}>{b.company_name}</div>}
            {b.who_visiting && <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>Purpose: {b.who_visiting}</div>}
            <div style={{display:'flex',gap:'0.75rem',marginTop:'0.375rem',fontSize:'0.8125rem',color:'var(--text-3)',flexWrap:'wrap'}}>
              <span>{b.date_from === b.date_to ? fmtDate(b.date_from) : `${fmtDate(b.date_from)} – ${fmtDate(b.date_to)}`}{b.day_count > 1 ? ` (${b.day_count}d)` : ''}</span>
              {b.expected_time && <span>ETA: {b.expected_time.slice(0,5)}</span>}
              {b.personnel_count > 1 && <span>{b.personnel_count} persons</span>}
              {b.vehicle_reg && <span>Reg: {b.vehicle_reg}</span>}
            </div>
          </div>
          {statusBadge(b.rolled_status)}
        </div>
        {actions && (
          <div style={{display:'flex',gap:'0.5rem',marginTop:'0.75rem',paddingTop:'0.75rem',borderTop:'1px solid var(--border)'}}>
            <button onClick={() => setEditBooking(b)} style={{fontSize:'0.75rem',color:'#14171C',background:'none',border:'1px solid #E3E6EA',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Edit</button>
            <button onClick={() => setCancelConfirm(b)} style={{fontSize:'0.75rem',color:'#dc2626',background:'none',border:'1px solid #fecaca',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Cancel</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'0.75rem'}}>
        <div className="section-title">Expected Visitors</div>
        <button className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>+ Register Expected Visit</button>
      </div>
      <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginBottom:'1rem'}}>
        Register a contractor or visitor expected on site so officers know to expect them.
      </div>

      {loading ? (
        <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
      ) : (
        <>
          {upcoming.length > 0 && (
            <div style={{marginBottom:'1.5rem'}}>
              <div style={{fontSize:'0.6875rem',fontWeight:600,color:'var(--text-3)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'0.5rem'}}>Upcoming</div>
              {upcoming.map(b => <BookingCard key={b.booking_group_id} b={b} actions />)}
            </div>
          )}
          {past.length > 0 && (
            <div style={{marginBottom:'1.5rem'}}>
              <div style={{fontSize:'0.6875rem',fontWeight:600,color:'var(--text-3)',textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:'0.5rem'}}>Past</div>
              {past.map(b => <BookingCard key={b.booking_group_id} b={b} />)}
            </div>
          )}
          {bookings.length === 0 && (
            <div className="empty-state"><p>No expected visitors registered yet. Use the button above to register one.</p></div>
          )}
        </>
      )}

      {showForm && (
        <PortalExpectedVisitorModal
          token={token}
          onClose={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load(); }}
        />
      )}
      {editBooking && (
        <PortalExpectedVisitorEditModal
          token={token}
          booking={editBooking}
          onClose={() => setEditBooking(null)}
          onSaved={() => { setEditBooking(null); load(); }}
        />
      )}
      {cancelConfirm && (
        <div className="modal-overlay" onClick={() => setCancelConfirm(null)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header"><div className="modal-title">Cancel Expected Visit</div><button className="modal-close" onClick={() => setCancelConfirm(null)}>x</button></div>
            <p style={{fontSize:'0.875rem',color:'var(--text-2)',margin:'0 0 1rem'}}>Cancel this expected visit? Future days will be removed; any already-arrived days are kept.</p>
            <div style={{fontWeight:500,marginBottom:'1rem'}}>{cancelConfirm.visitor_name}</div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setCancelConfirm(null)}>Keep</button>
              <button className="btn btn-primary" style={{background:'#dc2626',borderColor:'#dc2626'}} onClick={() => cancelBooking(cancelConfirm.booking_group_id)} disabled={cancelling}>{cancelling ? 'Cancelling...' : 'Cancel Visit'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PortalExpectedVisitorModal({ token, onClose, onSaved }) {
  const [form, setForm] = useState({
    visitor_name: '', who_visiting: '', expected_from: '', expected_to: '',
    expected_time: '', personnel_count: '1', vehicle_reg: '', notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function send() {
    if (!form.visitor_name.trim()) { setError('Visitor / company name is required'); return; }
    if (!form.expected_from || !form.expected_to) { setError('Start and end dates are required'); return; }
    try {
      setSaving(true);
      await api.portal.expectedVisitors(token, {
        visitor_name: form.visitor_name.trim(),
        who_visiting: form.who_visiting.trim() || null,
        expected_from: form.expected_from,
        expected_to: form.expected_to,
        expected_time: form.expected_time || null,
        personnel_count: parseInt(form.personnel_count) || 1,
        vehicle_reg: form.vehicle_reg.trim() || null,
        notes: form.notes.trim() || null,
      });
      onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Register Expected Visit</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field"><label className="label">Visitor / company name</label><input className="input" value={form.visitor_name} onChange={e => setForm(f=>({...f,visitor_name:e.target.value}))} placeholder="e.g. Severn Trent, BT Engineer" /></div>
        <div className="field"><label className="label">Purpose of visit (optional)</label><input className="input" value={form.who_visiting} onChange={e => setForm(f=>({...f,who_visiting:e.target.value}))} placeholder="e.g. Meter reading, Lift repair" /></div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'0.75rem'}}>
          <div className="field"><label className="label">From</label><input type="date" className="input" value={form.expected_from} onChange={e => setForm(f=>({...f,expected_from:e.target.value}))} /></div>
          <div className="field"><label className="label">To</label><input type="date" className="input" value={form.expected_to} onChange={e => setForm(f=>({...f,expected_to:e.target.value}))} /></div>
          <div className="field"><label className="label">ETA (optional)</label><input type="time" className="input" value={form.expected_time} onChange={e => setForm(f=>({...f,expected_time:e.target.value}))} /></div>
        </div>
        <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginBottom:'0.75rem'}}>A multi-day range creates one entry per day for the officer's daily expected list.</div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem'}}>
          <div className="field"><label className="label">Personnel</label><input type="number" className="input" min="1" value={form.personnel_count} onChange={e => setForm(f=>({...f,personnel_count:e.target.value}))} /></div>
          <div className="field"><label className="label">Vehicle Reg (optional)</label><input className="input" value={form.vehicle_reg} onChange={e => setForm(f=>({...f,vehicle_reg:e.target.value}))} placeholder="e.g. AB12 CDE" /></div>
        </div>
        <div className="field"><label className="label">Notes (optional)</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f=>({...f,notes:e.target.value}))} placeholder="Any additional information for the security team" /></div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={saving}>{saving ? 'Sending...' : 'Register Visit'}</button>
        </div>
      </div>
    </div>
  );
}

function PortalExpectedVisitorEditModal({ token, booking, onClose, onSaved }) {
  const [form, setForm] = useState({
    visitor_name: booking.visitor_name || '', company_name: booking.company_name || '',
    who_visiting: booking.who_visiting || '', expected_time: booking.expected_time ? booking.expected_time.slice(0,5) : '',
    personnel_count: String(booking.personnel_count || 1), vehicle_reg: booking.vehicle_reg || '', notes: booking.notes || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function save() {
    if (!form.visitor_name.trim()) { setError('Visitor name is required'); return; }
    try {
      setSaving(true);
      await api.portal.updateExpectedVisitorGroup(token, booking.booking_group_id, {
        visitor_name: form.visitor_name.trim(),
        company_name: form.company_name.trim() || null,
        who_visiting: form.who_visiting.trim() || null,
        expected_time: form.expected_time || null,
        personnel_count: parseInt(form.personnel_count) || 1,
        vehicle_reg: form.vehicle_reg.trim() || null,
        notes: form.notes.trim() || null,
      });
      onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Edit Expected Visit</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field"><label className="label">Visitor / company name</label><input className="input" value={form.visitor_name} onChange={e => setForm(f=>({...f,visitor_name:e.target.value}))} /></div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem'}}>
          <div className="field"><label className="label">Company</label><input className="input" value={form.company_name} onChange={e => setForm(f=>({...f,company_name:e.target.value}))} /></div>
          <div className="field"><label className="label">Purpose</label><input className="input" value={form.who_visiting} onChange={e => setForm(f=>({...f,who_visiting:e.target.value}))} /></div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'0.75rem'}}>
          <div className="field"><label className="label">ETA</label><input type="time" className="input" value={form.expected_time} onChange={e => setForm(f=>({...f,expected_time:e.target.value}))} /></div>
          <div className="field"><label className="label">Personnel</label><input type="number" className="input" min="1" value={form.personnel_count} onChange={e => setForm(f=>({...f,personnel_count:e.target.value}))} /></div>
          <div className="field"><label className="label">Vehicle Reg</label><input className="input" value={form.vehicle_reg} onChange={e => setForm(f=>({...f,vehicle_reg:e.target.value}))} /></div>
        </div>
        <div className="field"><label className="label">Notes</label><textarea className="input" rows={2} value={form.notes} onChange={e => setForm(f=>({...f,notes:e.target.value}))} /></div>
        <div style={{fontSize:'0.75rem',color:'var(--text-3)',marginBottom:'0.75rem'}}>Date range cannot be changed. To adjust dates, cancel and re-create the booking.</div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving...' : 'Save Changes'}</button>
        </div>
      </div>
    </div>
  );
}

// ── PORTAL DISTRIBUTION LIST ─────────────────────────────────────────────
function PortalDistributionList({ token }) {
  const [recipients, setRecipients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(null);
  const [removing, setRemoving] = useState(false);

  async function load() {
    try {
      const res = await api.portal.listDistribution(token);
      setRecipients(res.data || []);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function remove(id) {
    setRemoving(true);
    try {
      await api.portal.removeDistribution(token, id);
      setRemoveConfirm(null);
      load();
    } catch (err) { alert(err.message); }
    finally { setRemoving(false); }
  }

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'0.75rem'}}>
        <div className="section-title">Distribution List</div>
        <button className="btn btn-primary btn-sm" onClick={() => setShowAdd(true)}>+ Add Recipient</button>
      </div>
      <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginBottom:'1rem'}}>
        Recipients on this site's distribution list for PIN codes, comms and report updates.
      </div>

      {loading ? (
        <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
      ) : recipients.length === 0 ? (
        <div className="empty-state"><p>No recipients on the distribution list yet. Use the button above to add one.</p></div>
      ) : (
        <div style={{display:'flex',flexDirection:'column',gap:'0.625rem'}}>
          {recipients.map(r => (
            <div key={r.id} className="card" style={{borderLeft:'3px solid #14171C'}}>
              <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:'0.75rem'}}>
                <div style={{flex:1}}>
                  {r.name && <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{r.name}</div>}
                  <div style={{fontSize:'0.875rem',marginTop:r.name?'0.125rem':0}}><a href={`mailto:${r.email}`} style={{color:'#14171C',textDecoration:'none'}}>{r.email}</a></div>
                  {r.unit_ref && <div style={{fontSize:'0.8125rem',color:'var(--text-3)',marginTop:'0.125rem'}}>{r.unit_ref}</div>}
                </div>
                {removeConfirm === r.id ? (
                  <div style={{display:'flex',gap:'0.375rem'}}>
                    <button onClick={() => remove(r.id)} disabled={removing} style={{fontSize:'0.75rem',color:'#fff',background:'#dc2626',border:'none',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>{removing ? '...' : 'Yes'}</button>
                    <button onClick={() => setRemoveConfirm(null)} style={{fontSize:'0.75rem',color:'#6b7280',background:'none',border:'1px solid #d1d5db',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>No</button>
                  </div>
                ) : (
                  <button onClick={() => setRemoveConfirm(r.id)} style={{fontSize:'0.75rem',color:'#dc2626',background:'none',border:'1px solid #fecaca',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Remove</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showAdd && (
        <PortalAddDistributionModal
          token={token}
          onClose={() => setShowAdd(false)}
          onSaved={() => { setShowAdd(false); load(); }}
        />
      )}
    </div>
  );
}

function PortalAddDistributionModal({ token, onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', email: '', unit_ref: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function send() {
    if (!form.email.trim()) { setError('Email is required'); return; }
    try {
      setSaving(true);
      await api.portal.addDistribution(token, {
        name: form.name.trim() || null,
        email: form.email.trim(),
        unit_ref: form.unit_ref.trim() || null,
      });
      onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Add Recipient</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field"><label className="label">Name (optional)</label><input className="input" value={form.name} onChange={e => setForm(f=>({...f,name:e.target.value}))} placeholder="Recipient name" /></div>
        <div className="field"><label className="label">Email</label><input type="email" className="input" value={form.email} onChange={e => setForm(f=>({...f,email:e.target.value}))} placeholder="email@example.com" /></div>
        <div className="field"><label className="label">Unit Ref (optional)</label><input className="input" value={form.unit_ref} onChange={e => setForm(f=>({...f,unit_ref:e.target.value}))} placeholder="e.g. Unit 12" /></div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={saving}>{saving ? 'Sending...' : 'Add Recipient'}</button>
        </div>
      </div>
    </div>
  );
}

// ── PORTAL TENANT DIRECTORY ──────────────────────────────────────────────
function formatTelPortal(phone) {
  const digits = phone.replace(/\s+/g, '');
  if (digits.startsWith('0')) return '+44' + digits.slice(1);
  return digits;
}

function PortalTenantDirectory({ token }) {
  const [tenants, setTenants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [editTenant, setEditTenant] = useState(null);

  async function load() {
    try {
      const res = await api.portal.listTenants(token);
      setTenants(res.data || []);
    } catch (err) { console.error(err); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  const filtered = search
    ? tenants.filter(t => {
        const q = search.toLowerCase();
        return (t.unit_ref || '').toLowerCase().includes(q) ||
          (t.tenant_name || '').toLowerCase().includes(q) ||
          (t.contacts || []).some(c =>
            (c.name || '').toLowerCase().includes(q) ||
            (c.phone || '').toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q)
          );
      })
    : tenants;

  return (
    <div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'0.75rem'}}>
        <div className="section-title">Tenant Directory</div>
      </div>
      <input className="input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search tenant, unit, contact name or number..." style={{width:'100%',marginBottom:'1rem',boxSizing:'border-box'}} />

      {loading ? (
        <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
      ) : filtered.length === 0 ? (
        <div className="empty-state"><p>No tenants found</p></div>
      ) : (
        <div style={{display:'flex',flexDirection:'column',gap:'0.625rem'}}>
          {filtered.map(t => {
            const contacts = (t.contacts || []).sort((a, b) => (a.position || 99) - (b.position || 99));
            const isInactive = t.status === 'vacant' || t.status === 'void';
            return (
              <div key={t.id} className="card" style={{borderLeft: isInactive ? '3px solid #e2e8f0' : '3px solid #14171C'}}>
                <div style={{display:'flex',alignItems:'flex-start',justifyContent:'space-between',gap:'0.75rem'}}>
                  <div style={{flex:1}}>
                    {t.unit_ref && <div style={{fontSize:'0.8125rem',fontFamily:'monospace',fontWeight:700,color:'#14171C'}}>{t.unit_ref}</div>}
                    <div style={{fontWeight:600,fontSize:'0.9375rem'}}>{t.tenant_name}</div>
                    {isInactive && <span style={{fontSize:'0.6875rem',fontWeight:600,padding:'0.125rem 0.375rem',borderRadius:'4px',background:'#f1f5f9',color:'#94a3b8',textTransform:'uppercase',marginTop:'0.125rem',display:'inline-block'}}>{t.status}</span>}
                  </div>
                  <button onClick={() => setEditTenant(t)} style={{fontSize:'0.75rem',color:'#14171C',background:'none',border:'1px solid #E3E6EA',borderRadius:'6px',padding:'0.25rem 0.625rem',cursor:'pointer',fontWeight:600}}>Edit</button>
                </div>
                {contacts.length === 0 ? (
                  <div style={{fontSize:'0.8125rem',color:'var(--text-3)',marginTop:'0.5rem'}}>No contacts on file</div>
                ) : (
                  <div style={{marginTop:'0.5rem',display:'flex',flexDirection:'column',gap:'0.375rem'}}>
                    {contacts.map(c => (
                      <div key={c.id} style={{padding:'0.5rem 0.625rem',background:'#f8fafc',borderRadius:'6px',border:'1px solid #f1f5f9'}}>
                        <div style={{fontSize:'0.8125rem'}}>
                          <span style={{fontWeight:700,color:'#6b7280',marginRight:'0.25rem'}}>{c.position}.</span>
                          <span style={{fontWeight:600}}>{c.name || '—'}</span>
                          {c.label && <span style={{fontSize:'0.75rem',color:'#94a3b8',marginLeft:'0.375rem'}}>({c.label})</span>}
                        </div>
                        <div style={{display:'flex',gap:'0.75rem',marginTop:'0.25rem',flexWrap:'wrap'}}>
                          {c.phone && <a href={`tel:${formatTelPortal(c.phone)}`} style={{fontSize:'0.8125rem',color:'#10b981',textDecoration:'none',fontFamily:'monospace',fontWeight:600}}>📞 {c.phone}</a>}
                          {c.email && <a href={`mailto:${c.email}`} style={{fontSize:'0.8125rem',color:'#14171C',textDecoration:'none'}}>✉ {c.email}</a>}
                        </div>
                        {c.notes && <div style={{fontSize:'0.75rem',color:'#94a3b8',marginTop:'0.125rem'}}>{c.notes}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editTenant && (
        <PortalTenantEditModal
          token={token}
          tenant={editTenant}
          onClose={() => setEditTenant(null)}
          onSaved={() => { setEditTenant(null); load(); }}
        />
      )}
    </div>
  );
}

function PortalTenantEditModal({ token, tenant, onClose, onSaved }) {
  const [form, setForm] = useState({
    unit_ref: tenant.unit_ref || '', tenant_name: tenant.tenant_name || '',
    status: tenant.status || 'active', comments: tenant.comments || '',
  });
  const [contacts, setContacts] = useState((tenant.contacts || []).sort((a, b) => (a.position || 99) - (b.position || 99)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [contactSaving, setContactSaving] = useState(null);

  async function saveTenant() {
    if (!form.tenant_name.trim()) { setError('Tenant name is required'); return; }
    setSaving(true);
    try {
      await api.portal.updateTenant(token, tenant.id, {
        unit_ref: form.unit_ref.trim() || null,
        tenant_name: form.tenant_name.trim(),
        status: form.status,
        comments: form.comments.trim() || null,
      });
      onSaved();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  async function addContact() {
    setContactSaving('new');
    try {
      const res = await api.portal.addTenantContact(token, tenant.id, { position: contacts.length + 1, name: '', phone: '', email: '' });
      setContacts(prev => [...prev, res.data].sort((a, b) => (a.position || 99) - (b.position || 99)));
    } catch (e) { setError(e.message); } finally { setContactSaving(null); }
  }

  async function saveContact(c) {
    setContactSaving(c.id);
    try {
      await api.portal.updateTenantContact(token, c.id, { position: c.position, name: c.name, phone: c.phone, email: c.email, label: c.label, notes: c.notes });
    } catch (e) { setError(e.message); } finally { setContactSaving(null); }
  }

  async function deleteContact(contactId) {
    try {
      await api.portal.deleteTenantContact(token, contactId);
      setContacts(prev => prev.filter(c => c.id !== contactId));
    } catch (e) { setError(e.message); }
  }

  function updateContactField(contactId, field, value) {
    setContacts(prev => prev.map(c => c.id === contactId ? { ...c, [field]: value } : c));
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:'600px'}} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">Edit Tenant — {tenant.tenant_name}</div><button className="modal-close" onClick={onClose}>x</button></div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem'}}>
          <div className="field"><label className="label">Unit Ref</label><input className="input" value={form.unit_ref} onChange={e => setForm(f=>({...f,unit_ref:e.target.value}))} /></div>
          <div className="field"><label className="label">Status</label>
            <select className="input" value={form.status} onChange={e => setForm(f=>({...f,status:e.target.value}))}>
              <option value="active">Active</option><option value="vacant">Vacant</option><option value="void">Void</option>
            </select>
          </div>
        </div>
        <div className="field"><label className="label">Tenant Name</label><input className="input" value={form.tenant_name} onChange={e => setForm(f=>({...f,tenant_name:e.target.value}))} /></div>
        <div className="field"><label className="label">Comments</label><textarea className="input" rows={2} value={form.comments} onChange={e => setForm(f=>({...f,comments:e.target.value}))} /></div>
        <div style={{display:'flex',justifyContent:'flex-end',marginBottom:'1rem'}}>
          <button className="btn btn-primary btn-sm" onClick={saveTenant} disabled={saving}>{saving ? 'Saving...' : 'Save Tenant'}</button>
        </div>

        <div style={{borderTop:'1px solid var(--border)',paddingTop:'1rem'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'0.75rem'}}>
            <div style={{fontWeight:600,fontSize:'0.875rem'}}>Escalation Contacts</div>
            <button className="btn btn-ghost btn-sm" onClick={addContact} disabled={contactSaving === 'new'}>{contactSaving === 'new' ? 'Adding...' : '+ Add Contact'}</button>
          </div>
          {contacts.length === 0 ? (
            <div style={{fontSize:'0.8125rem',color:'var(--text-3)',padding:'0.5rem 0'}}>No contacts yet. Add an escalation contact above.</div>
          ) : (
            <div style={{display:'flex',flexDirection:'column',gap:'0.625rem'}}>
              {contacts.map(c => (
                <div key={c.id} style={{padding:'0.75rem',background:'#f8fafc',borderRadius:'8px',border:'1px solid #f1f5f9'}}>
                  <div style={{display:'grid',gridTemplateColumns:'60px 1fr 1fr',gap:'0.5rem',marginBottom:'0.5rem'}}>
                    <div className="field" style={{marginBottom:0}}><label className="label" style={{fontSize:'0.625rem'}}>Pos</label><input className="input" type="number" min="1" value={c.position || ''} onChange={e => updateContactField(c.id, 'position', parseInt(e.target.value) || 1)} style={{fontSize:'0.8125rem'}} /></div>
                    <div className="field" style={{marginBottom:0}}><label className="label" style={{fontSize:'0.625rem'}}>Name</label><input className="input" value={c.name || ''} onChange={e => updateContactField(c.id, 'name', e.target.value)} style={{fontSize:'0.8125rem'}} /></div>
                    <div className="field" style={{marginBottom:0}}><label className="label" style={{fontSize:'0.625rem'}}>Phone</label><input className="input" value={c.phone || ''} onChange={e => updateContactField(c.id, 'phone', e.target.value)} style={{fontSize:'0.8125rem'}} /></div>
                  </div>
                  <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'0.5rem'}}>
                    <div className="field" style={{marginBottom:0}}><label className="label" style={{fontSize:'0.625rem'}}>Email</label><input className="input" value={c.email || ''} onChange={e => updateContactField(c.id, 'email', e.target.value)} style={{fontSize:'0.8125rem'}} /></div>
                    <div className="field" style={{marginBottom:0}}><label className="label" style={{fontSize:'0.625rem'}}>Label</label><input className="input" value={c.label || ''} onChange={e => updateContactField(c.id, 'label', e.target.value)} placeholder="e.g. Out of hours" style={{fontSize:'0.8125rem'}} /></div>
                    <div style={{display:'flex',alignItems:'flex-end',gap:'0.375rem'}}>
                      <button className="btn btn-ghost btn-sm" onClick={() => saveContact(c)} disabled={contactSaving === c.id}>{contactSaving === c.id ? '...' : 'Save'}</button>
                      <button className="btn btn-ghost btn-sm" style={{color:'var(--danger)'}} onClick={() => deleteContact(c.id)}>Del</button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="modal-footer" style={{marginTop:'1rem'}}>
          <button className="btn btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── PORTAL SETTINGS (manager can enable portal + set PIN per site) ─────────
function PortalSettingsModal({ site, onClose, onSaved }) {
  const [form, setForm] = useState({
    client_portal_enabled: site?.client_portal_enabled || false,
    client_portal_pin: site?.client_portal_pin || '',
    client_name: site?.client_name || '',
    client_contact_name: site?.client_contact_name || '',
    client_contact_email: site?.client_contact_email || '',
    client_contact_phone: site?.client_contact_phone || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const f = (k,v) => setForm(p=>({...p,[k]:v}));

  async function save() {
    try {
      setSaving(true);
      await api.portal.saveSettings(site.id, form);
      onSaved();
    } catch(e){ setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">Portal Settings — {site?.name}</div>
          <button className="modal-close" onClick={onClose}>x</button>
        </div>
        {error && <div className="alert alert-danger" style={{marginBottom:'1rem'}}>{error}</div>}
        <div className="field">
          <label style={{display:'flex',alignItems:'center',gap:'0.625rem',cursor:'pointer'}}>
            <input type="checkbox" checked={form.client_portal_enabled} onChange={e=>f('client_portal_enabled',e.target.checked)} style={{width:'1rem',height:'1rem',accentColor:'var(--blue)'}} />
            <span className="label" style={{margin:0}}>Enable client portal for this site</span>
          </label>
        </div>
        {form.client_portal_enabled && (
          <>
            <div className="field"><label className="label">Portal PIN</label><input className="input" value={form.client_portal_pin} onChange={e=>f('client_portal_pin',e.target.value)} placeholder="e.g. 1234" maxLength={8} /></div>
            <div className="field"><label className="label">Client Name</label><input className="input" value={form.client_name} onChange={e=>f('client_name',e.target.value)} placeholder="e.g. Brindleyplace BID" /></div>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'0.75rem'}}>
              <div className="field"><label className="label">Contact Name</label><input className="input" value={form.client_contact_name} onChange={e=>f('client_contact_name',e.target.value)} /></div>
              <div className="field"><label className="label">Contact Phone</label><input className="input" value={form.client_contact_phone} onChange={e=>f('client_contact_phone',e.target.value)} /></div>
            </div>
            <div className="field"><label className="label">Contact Email</label><input type="email" className="input" value={form.client_contact_email} onChange={e=>f('client_contact_email',e.target.value)} /></div>
            <div className="alert alert-warning" style={{marginTop:'0.5rem'}}>
              Send your client contact this site's own portal link and the PIN. The link opens this site only, with no list of other sites.
              <div style={{marginTop:'0.5rem',display:'flex',gap:'0.5rem',alignItems:'center',flexWrap:'wrap'}}>
                <code style={{fontSize:'0.75rem',wordBreak:'break-all'}}>{`https://app.doblive.co.uk/portal/${site.id}`}</code>
                <button type="button" className="btn btn-secondary btn-sm" onClick={e => { navigator.clipboard?.writeText(`https://app.doblive.co.uk/portal/${site.id}`); e.currentTarget.textContent = 'Copied'; }}>Copy link</button>
              </div>
            </div>
          </>
        )}
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving?'Saving...':'Save'}</button>
        </div>
      </div>
    </div>
  );
}

// Error boundary to catch runtime errors
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{padding:'2rem',maxWidth:'600px',margin:'2rem auto',fontFamily:'monospace'}}>
          <h2 style={{color:'#dc2626',marginBottom:'1rem'}}>App Error</h2>
          <pre style={{background:'#fef2f2',border:'1px solid #fca5a5',padding:'1rem',borderRadius:'6px',fontSize:'0.8125rem',overflow:'auto',whiteSpace:'pre-wrap'}}>
            {this.state.error.message}
            {this.state.error.stack}
          </pre>
          <button onClick={() => window.location.reload()} style={{marginTop:'1rem',padding:'0.5rem 1rem',background:'#1a52a8',color:'#fff',border:'none',borderRadius:'4px',cursor:'pointer'}}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Clerk configuration
const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

if (!clerkPubKey) {
  throw new Error("Missing Publishable Key")
}

// Main App with Clerk Provider

export { PortalApp };
export { PortalSettingsModal };
