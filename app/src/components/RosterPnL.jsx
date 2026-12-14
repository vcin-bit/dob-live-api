import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation, useParams, Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { api, ApiError } from '../lib/api';
import RosterCalendar from './RosterCalendar';
import { LOG_TYPES, LOG_TYPE_CONFIG, formatDateTime, getRelativeTime } from '../lib/constants';
import {
  HomeIcon, ClipboardDocumentListIcon, MapPinIcon, ClockIcon,
  UserGroupIcon, Cog6ToothIcon, PlusIcon, ArrowRightOnRectangleIcon,
  BuildingOfficeIcon, ChartBarIcon, DocumentTextIcon, BellAlertIcon,
  UsersIcon, EyeIcon, FunnelIcon, ArrowDownTrayIcon
} from '@heroicons/react/24/outline';

function ShiftRoster({ user }) {
  const [sites, setSites] = useState([]);
  const [selectedSite, setSelectedSite] = useState('');

  useEffect(() => {
    api.sites.list().then(r => setSites(r.data || [])).catch(() => {});
  }, []);

  return (
    <div>
      <div className="topbar">
        <div className="topbar-title">Shift Roster</div>
        <select className="input" style={{width:'220px'}} value={selectedSite} onChange={e => setSelectedSite(e.target.value)}>
          <option value="">Select a site...</option>
          {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div className="page-content">
        {selectedSite ? (
          <RosterCalendar siteId={selectedSite} user={user} />
        ) : (
          <div style={{textAlign:'center',padding:'3rem',color:'var(--text-3)',fontSize:'0.875rem'}}>Select a site above to view its roster</div>
        )}
      </div>
    </div>
  );
}

// ── P&L DASHBOARD (FD / COMPANY / SUPER_ADMIN only) ──────────────────────────
function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
function startOfWeek(d) { const r = new Date(d); r.setDate(r.getDate() - ((r.getDay() + 6) % 7)); r.setHours(0,0,0,0); return r; }
function calcScheduledHours(s) { return s.start_time && s.end_time ? Math.max(0, (new Date(s.end_time) - new Date(s.start_time)) / 3600000) : 0; }
const fmt = n => `${n < 0 ? '-' : ''}£${Math.abs(n).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2})}`;

// BH hours are stored directly on each shift (bh_hours, bh_pay_rate, bh_charge_rate)
function getBhHours(s) { return parseFloat(s.bh_hours) || 0; }
function getBhPayRate(s) { return parseFloat(s.bh_pay_rate) || parseFloat(s.pay_rate) || 0; }

// On-cost rates for employed (ED) officers. Thresholds are per month and scaled for a weekly view.
const DEFAULT_ONCOST_RATES = { ni_rate: 15, ni_threshold_monthly: 417, holiday_rate: 12.07, pension_rate: 3, pension_threshold_monthly: 520 };
const ONCOST_FIELDS = [
  ['ni_rate', 'Employer NI %'],
  ['ni_threshold_monthly', 'NI starts above (£ a month)'],
  ['holiday_rate', 'Holiday pay %'],
  ['pension_rate', 'Pension %'],
  ['pension_threshold_monthly', 'Pension starts above (£ a month)'],
];
const PNL_GREEN = '#15803d';
const PNL_RED = '#dc2626';
const pnlNum = { textAlign:'right', padding:'0.625rem 0.5rem', whiteSpace:'nowrap' };
const pnlRateInput = { width:'7rem', minHeight:'44px', textAlign:'right', fontWeight:600 };
const pnlTick = { display:'inline-flex', alignItems:'center', gap:'0.375rem', minHeight:'44px', fontWeight:600, cursor:'pointer' };

function ProfitLoss({ user }) {
  const isFD = ['FD','COMPANY','SUPER_ADMIN'].includes(user?.role);
  const [sites, setSites] = useState([]);
  const [shifts, setShifts] = useState([]);
  const [rates, setRates] = useState([]);
  const [products, setProducts] = useState([]);
  const [onRates, setOnRates] = useState(DEFAULT_ONCOST_RATES);
  const [employment, setEmployment] = useState({});
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState('month');
  const [anchor, setAnchor] = useState(new Date());
  const [savingSite, setSavingSite] = useState(null);
  const [savingOfficer, setSavingOfficer] = useState(null);
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  const [itemForm, setItemForm] = useState({ name:'', cost:'', charge:'', frequency:'monthly', item_date: todayStr() });
  const [ratesForm, setRatesForm] = useState(null);
  const [expandedSite, setExpandedSite] = useState(null);
  const [siteSearch, setSiteSearch] = useState('');

  function getRange() {
    const d = new Date(anchor); d.setHours(0,0,0,0);
    if (period === 'week') { const f = startOfWeek(d); return { from: f, to: addDays(f, 7) }; }
    return { from: new Date(d.getFullYear(), d.getMonth(), 1), to: new Date(d.getFullYear(), d.getMonth() + 1, 1) };
  }
  const { from, to } = getRange();

  useEffect(() => {
    setLoading(true);
    const { from: f, to: t } = getRange();
    Promise.all([
      api.sites.list(),
      api.shifts.list({ from: f.toISOString(), to: t.toISOString(), limit: 1000 }),
      api.rates.list(),
      api.products.list(),
      api.finance.pnlSettings().catch(() => null),
    ]).then(([sr, shr, rr, pr, ps]) => {
      setSites(sr.data || []);
      setShifts(shr.data || []);
      setRates(rr.data || []);
      setProducts(pr.data || []);
      if (ps?.data) {
        setOnRates({ ...DEFAULT_ONCOST_RATES, ...(ps.data.rates || {}) });
        setEmployment(ps.data.employment || {});
      }
    }).catch(console.error).finally(() => setLoading(false));
  }, [anchor, period]);

  // Look up pay rate: shift.pay_rate first, then officer_rates for that site, then default officer rate
  function getPayRate(s) {
    if (s.pay_rate) return parseFloat(s.pay_rate);
    const siteRate = rates.find(r => r.officer_id === s.officer_id && r.site_id === s.site_id);
    if (siteRate) return parseFloat(siteRate.hourly_rate || 0);
    const defaultRate = rates.find(r => r.officer_id === s.officer_id && !r.site_id);
    if (defaultRate) return parseFloat(defaultRate.hourly_rate || 0);
    return 0;
  }

  async function saveSiteRate(siteId, field, value) {
    const site = sites.find(s => s.id === siteId);
    const next = value === '' || value === null ? null : parseFloat(value);
    if (next !== null && (!Number.isFinite(next) || next < 0)) return;
    if ((parseFloat(site?.[field]) || null) === next) return;
    setSavingSite(siteId);
    try {
      await api.sites.update(siteId, { [field]: next });
      setSites(prev => prev.map(s => s.id === siteId ? { ...s, [field]: next } : s));
    } catch (e) { alert(e.message); }
    finally { setSavingSite(null); }
  }

  // Leave a site (e.g. a test site) out of the P&L, or put it back. Nothing is deleted.
  async function setSiteHidden(site, hidden) {
    if (hidden && !confirm(`Leave ${site.name} out of the P&L? Its shifts and records are not deleted, and you can put it back at any time.`)) return;
    setSavingSite(site.id);
    try {
      await api.sites.update(site.id, { exclude_from_pnl: hidden });
      setSites(prev => prev.map(s => s.id === site.id ? { ...s, exclude_from_pnl: hidden } : s));
      if (hidden) setExpandedSite(null);
    } catch (e) { alert(e.message); }
    finally { setSavingSite(null); }
  }

  // ED / SE lives on the officer's HR record, so it applies on every site.
  async function setOfficerType(officerId, name, status) {
    if (!officerId || employment[officerId] === status) return;
    if (status === 'self_employed' && employment[officerId] === 'ltd_company') return; // a limited company already counts as SE
    const label = status === 'employed' ? 'an employee (ED)' : 'self-employed (SE)';
    if (!confirm(`Set ${name} as ${label}? This updates their HR record and applies on every site.`)) return;
    setSavingOfficer(officerId);
    try {
      await api.personnel.updateHR(officerId, { employment_status: status });
      setEmployment(prev => ({ ...prev, [officerId]: status }));
    } catch (e) { alert(e.message); }
    finally { setSavingOfficer(null); }
  }

  async function saveOnRates() {
    const payload = {};
    for (const [k] of ONCOST_FIELDS) {
      const n = parseFloat(ratesForm[k]);
      if (!Number.isFinite(n) || n < 0) { alert('Every rate needs a number of 0 or more.'); return; }
      payload[k] = n;
    }
    try {
      await api.finance.savePnlRates(payload);
      setOnRates(payload);
      setRatesForm(null);
    } catch (e) { alert(e.message); }
  }

  function nav(dir) {
    const d = new Date(anchor);
    if (period === 'week') d.setDate(d.getDate() + dir * 7); else d.setMonth(d.getMonth() + dir);
    setAnchor(d);
  }

  const rangeLabel = () => {
    const fmt2 = d => d.toLocaleDateString('en-GB', { day:'numeric', month:'short' });
    const fmtF = d => d.toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' });
    return period === 'week' ? `${fmt2(from)} – ${fmtF(addDays(to, -1))}` : anchor.toLocaleDateString('en-GB', { month:'long', year:'numeric' });
  };

  const periodDays = Math.round((to - from) / 86400000);

  // Equipment hire and other extras (site_products)
  function productMonthly(p, periodDays) {
    const cost = parseFloat(p.cost) || 0;
    const charge = parseFloat(p.charge) || 0;
    const mult = p.frequency === 'daily' ? periodDays : p.frequency === 'weekly' ? periodDays / 7 : p.frequency === 'one-off' ? 1 : 1; // monthly = 1
    return { cost: cost * mult, charge: charge * mult };
  }
  // A one-off item only counts in the period its date falls in.
  function oneOffDate(p) { return p.item_date ? new Date(`${p.item_date}T12:00:00`) : new Date(p.created_at || Date.now()); }
  function productInPeriod(p) {
    if (p.frequency !== 'one-off') return true;
    const d = oneOffDate(p);
    return d >= from && d < to;
  }

  async function addItem(siteId) {
    if (!itemForm.name.trim()) return;
    try {
      await api.products.create({ site_id: siteId, name: itemForm.name.trim(), cost: parseFloat(itemForm.cost) || 0, charge: parseFloat(itemForm.charge) || 0, frequency: itemForm.frequency, item_date: itemForm.frequency === 'one-off' ? (itemForm.item_date || todayStr()) : null });
      const res = await api.products.list();
      setProducts(res.data || []);
      setItemForm(f => ({ name:'', cost:'', charge:'', frequency: f.frequency, item_date: f.item_date }));
    } catch (e) { alert(e.message); }
  }

  async function deleteProduct(id) {
    if (!confirm('Remove this item?')) return;
    try {
      await api.products.delete(id);
      setProducts(prev => prev.filter(p => p.id !== id));
    } catch (e) { alert(e.message); }
  }

  // All calculations use scheduled hours only.
  // Bank holiday premium is a separate £ amount — not extra hours.
  // A shift with no charge rate of its own takes the site's charge rate.
  const siteById = {};
  const hiddenSites = sites.filter(s => s.exclude_from_pnl);
  sites.forEach(s => { if (!s.exclude_from_pnl) siteById[s.id] = s; });

  // Pass 1: every officer's line at every site
  const lines = {}; // siteId -> officerKey -> line
  const officerPay = {}; // officerKey -> total pay in the period, across all sites
  const missingBySite = {}; // siteId -> hours with no charge rate
  const noPayBySite = {}; // siteId -> hours with no pay rate
  shifts.forEach(s => {
    const site = siteById[s.site_id];
    if (!site) return;
    const key = s.officer_id || 'unassigned';
    if (!lines[s.site_id]) lines[s.site_id] = {};
    if (!lines[s.site_id][key]) lines[s.site_id][key] = { id: s.officer_id || null, name: s.officer ? `${s.officer.first_name} ${s.officer.last_name}` : 'Unassigned', hours: 0, pay: 0, bhPay: 0, charge: 0, bhCharge: 0 };
    const o = lines[s.site_id][key];
    const rate = getPayRate(s);
    const cr = parseFloat(s.charge_rate) || parseFloat(site.charge_rate) || 0;
    const h = calcScheduledHours(s);
    const bhH = getBhHours(s);
    o.hours += h;
    o.pay += h * rate;
    o.charge += h * cr;
    if (bhH > 0) {
      o.bhPay += bhH * getBhPayRate(s);
      o.bhCharge += bhH * (parseFloat(s.bh_charge_rate) || parseFloat(site.bh_charge_rate) || cr);
    }
    if (!cr && h > 0) missingBySite[s.site_id] = (missingBySite[s.site_id] || 0) + h;
    if (!rate && h > 0) noPayBySite[s.site_id] = (noPayBySite[s.site_id] || 0) + h;
  });
  Object.values(lines).forEach(byOfficer => Object.entries(byOfficer).forEach(([key, o]) => { officerPay[key] = (officerPay[key] || 0) + o.pay + o.bhPay; }));

  // Pass 2: on-costs for employed officers, worked out on their whole pay for the period
  // and shared across their sites by pay.
  const thresholdScale = period === 'week' ? 12 / 52 : 1;
  const onCost = {}; // officerKey -> { ni, hol, pen }
  Object.entries(officerPay).forEach(([key, pay]) => {
    if (employment[key] !== 'employed') { onCost[key] = { ni: 0, hol: 0, pen: 0 }; return; }
    onCost[key] = {
      ni: Math.max(0, pay - onRates.ni_threshold_monthly * thresholdScale) * onRates.ni_rate / 100,
      // Holiday pay itself attracts employer NI and pension, so count it at its true cost.
      hol: (pay * onRates.holiday_rate / 100) * (1 + (onRates.ni_rate + onRates.pension_rate) / 100),
      pen: Math.max(0, pay - onRates.pension_threshold_monthly * thresholdScale) * onRates.pension_rate / 100,
    };
  });

  const grand = { hours: 0, pay: 0, bhPay: 0, moneyIn: 0, bhCharge: 0, ni: 0, hol: 0, pen: 0, equipCost: 0, costs: 0 };
  const unsetOfficers = new Set();

  const siteRows = sites.filter(s => !s.exclude_from_pnl).map(site => {
    const officers = Object.entries(lines[site.id] || {}).map(([key, o]) => {
      const totalPay = o.pay + o.bhPay;
      const share = officerPay[key] > 0 ? totalPay / officerPay[key] : 0;
      const status = o.id ? (employment[o.id] || null) : null;
      if (o.id && !status) unsetOfficers.add(o.id);
      const ni = onCost[key].ni * share, hol = onCost[key].hol * share, pen = onCost[key].pen * share;
      const moneyIn = o.charge + o.bhCharge;
      return { ...o, key, status, totalPay, moneyIn, ni, hol, pen, profit: moneyIn - totalPay - ni - hol - pen };
    }).sort((a, b) => b.hours - a.hours);

    const sum = f => officers.reduce((t, o) => t + o[f], 0);
    const staff = { hours: sum('hours'), pay: sum('totalPay'), bhPay: sum('bhPay'), moneyIn: sum('moneyIn'), bhCharge: sum('bhCharge'), ni: sum('ni'), hol: sum('hol'), pen: sum('pen'), profit: sum('profit') };

    const siteProducts = products.filter(p => p.site_id === site.id && productInPeriod(p)).map(p => ({ ...p, ...productMonthly(p, periodDays) }));
    const equipCost = siteProducts.reduce((t, p) => t + p.cost, 0);
    const equipCharge = siteProducts.reduce((t, p) => t + p.charge, 0);

    const moneyIn = staff.moneyIn + equipCharge;
    const costs = staff.pay + staff.ni + staff.hol + staff.pen + equipCost;

    return { site, officers, staff, siteProducts, equipCost, equipCharge, moneyIn, costs, profit: moneyIn - costs, missingHours: missingBySite[site.id] || 0, noPayHours: noPayBySite[site.id] || 0, shiftCount: officers.length };
  }).filter(r => r.shiftCount > 0 || r.siteProducts.length > 0);

  siteRows.forEach(r => {
    grand.hours += r.staff.hours; grand.pay += r.staff.pay; grand.bhPay += r.staff.bhPay;
    grand.moneyIn += r.moneyIn; grand.bhCharge += r.staff.bhCharge;
    grand.ni += r.staff.ni; grand.hol += r.staff.hol; grand.pen += r.staff.pen;
    grand.equipCost += r.equipCost; grand.costs += r.costs;
  });
  const grandOnCosts = grand.ni + grand.hol + grand.pen;
  const grandProfit = grand.moneyIn - grand.costs;
  const marginPct = grand.moneyIn > 0 ? (grandProfit / grand.moneyIn * 100).toFixed(1) : '0.0';
  const missingSites = siteRows.filter(r => r.missingHours > 0);
  const noPaySites = siteRows.filter(r => r.noPayHours > 0);
  const visibleRows = siteRows.filter(r => !siteSearch || r.site.name.toLowerCase().includes(siteSearch.toLowerCase()));
  const profitColor = n => n >= 0 ? PNL_GREEN : PNL_RED;

  if (!isFD) return <div className="page-content"><div className="alert alert-danger">Access restricted to Field Directors</div></div>;

  const tile = (label, value, sub, color) => (
    <div className="card" style={{padding:'1.125rem 1.25rem'}}>
      <div style={{fontSize:'0.875rem',color:'var(--text-2)',fontWeight:600}}>{label}</div>
      <div style={{fontSize:'1.75rem',fontWeight:700,marginTop:'0.25rem',color: color || 'var(--text)'}}>{value}</div>
      <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.25rem'}}>{sub}</div>
    </div>
  );
  const aside = (label, value, sub) => (
    <div style={{flex:'1 1 11rem'}}>
      <div style={{fontSize:'0.875rem',color:'var(--text-2)',fontWeight:600}}>{label}</div>
      <div style={{fontSize:'1.375rem',fontWeight:700,marginTop:'0.25rem'}}>{value}</div>
      <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>{sub}</div>
    </div>
  );

  return (
    <div>
      <div className="topbar">
        <div className="topbar-title">P&L Dashboard</div>
        <div style={{display:'flex',gap:'0.5rem',alignItems:'center',flexWrap:'wrap'}}>
          <button className="btn btn-ghost btn-sm" onClick={() => nav(-1)} aria-label="Previous">←</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setAnchor(new Date())}>Today</button>
          <button className="btn btn-ghost btn-sm" onClick={() => nav(1)} aria-label="Next">→</button>
          <span style={{fontSize:'0.875rem',fontWeight:600,marginLeft:'0.5rem'}}>{rangeLabel()}</span>
          <div style={{display:'flex',gap:'2px',background:'var(--surface-2)',borderRadius:'6px',padding:'2px',marginLeft:'0.5rem'}}>
            {[['week','Week'],['month','Month']].map(([k,l]) => (
              <button key={k} onClick={() => setPeriod(k)}
                style={{padding:'0.375rem 0.75rem',borderRadius:'4px',border:'none',cursor:'pointer',fontSize:'0.8125rem',fontWeight:600,
                  background: period===k ? 'var(--blue)' : 'transparent', color: period===k ? '#fff' : 'var(--text-2)'}}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="page-content">
        {loading ? (
          <div style={{display:'flex',justifyContent:'center',padding:'3rem'}}><div className="spinner" /></div>
        ) : (
          <div style={{display:'flex',flexDirection:'column',gap:'1.25rem'}}>
            {/* Headline figures */}
            <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(13rem, 1fr))',gap:'1rem'}}>
              {tile('Money in', fmt(grand.moneyIn), grand.bhCharge > 0 ? `Includes ${fmt(grand.bhCharge)} bank holiday` : 'What you charge clients')}
              {tile('Pay', fmt(grand.pay), `${grand.hours.toFixed(1)} hours worked${grand.bhPay > 0 ? `, incl. ${fmt(grand.bhPay)} bank holiday` : ''}`)}
              {tile('Employer costs', fmt(grandOnCosts), 'NI, holiday pay and pension')}
              {tile('Profit', fmt(grandProfit), `${marginPct}% margin${grand.equipCost > 0 ? `, after ${fmt(grand.equipCost)} equipment` : ''}`, profitColor(grandProfit))}
            </div>

            {/* What to put aside for employed staff */}
            <div className="card" style={{display:'flex',flexWrap:'wrap',gap:'1.25rem',alignItems:'flex-start'}}>
              <div style={{flex:'1 1 13rem'}}>
                <div style={{fontSize:'1.0625rem',fontWeight:700}}>Put aside this {period}</div>
                <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>For employed staff (ED) only. Self-employed staff (SE) add nothing here.</div>
                {unsetOfficers.size > 0 && (
                  <div style={{fontSize:'0.8125rem',fontWeight:600,color:'var(--warning)',marginTop:'0.375rem'}}>{unsetOfficers.size} {unsetOfficers.size === 1 ? 'officer has' : 'officers have'} no ED or SE set, so nothing is counted for them.</div>
                )}
              </div>
              {aside('Employer NI', fmt(grand.ni), 'Paid to HMRC')}
              {aside('Holiday pay', fmt(grand.hol), 'Includes the NI and pension due on it')}
              {aside('Pension', fmt(grand.pen), 'Your contribution')}
            </div>

            {missingSites.length > 0 && (
              <div className="alert alert-warning" style={{margin:0}}>
                <strong>{missingSites.length === 1 ? '1 site has' : `${missingSites.length} sites have`} no charge rate.</strong>{' '}
                {missingSites.map(r => `${r.site.name} (${r.missingHours.toFixed(1)} hours)`).join(', ')} {missingSites.length === 1 ? 'is' : 'are'} not counted as money in. Type the rate in the table below.
              </div>
            )}

            {noPaySites.length > 0 && (
              <div className="alert alert-warning" style={{margin:0}}>
                <strong>Some shifts have no pay rate.</strong>{' '}
                {noPaySites.map(r => `${r.site.name} (${r.noPayHours.toFixed(1)} hours)`).join(', ')}. Their pay shows as £0.00, so costs are too low and profit is too high until a pay rate is set for those officers.
              </div>
            )}

            {/* Sites */}
            <div className="card" style={{padding:0,overflow:'hidden'}}>
              <div style={{padding:'1rem 1.25rem',borderBottom:'1px solid var(--border)',display:'flex',flexWrap:'wrap',gap:'0.75rem',alignItems:'center',justifyContent:'space-between'}}>
                <div>
                  <div style={{fontSize:'1.0625rem',fontWeight:700}}>Sites</div>
                  <div style={{fontSize:'0.875rem',color:'var(--text-2)',marginTop:'0.25rem'}}>Type a charge rate and it saves. Click a site to see its staff and equipment.</div>
                </div>
                <input className="input" value={siteSearch} onChange={e => setSiteSearch(e.target.value)} placeholder="Search sites" aria-label="Search sites" style={{maxWidth:'15rem',minHeight:'44px'}} />
              </div>
              <div style={{overflowX:'auto'}}>
              <table className="table" style={{margin:0,minWidth:'58rem'}}>
                <thead>
                  <tr>
                    <th style={{padding:'0.75rem 1.25rem'}}>Site</th>
                    <th style={{padding:'0.75rem 0.5rem'}}>Charge rate £/hr</th>
                    <th style={{padding:'0.75rem 0.5rem'}}>Bank holiday extra £/hr</th>
                    <th style={{textAlign:'right',padding:'0.75rem 0.5rem'}}>Hours</th>
                    <th style={{textAlign:'right',padding:'0.75rem 0.5rem'}}>Money in</th>
                    <th style={{textAlign:'right',padding:'0.75rem 0.5rem'}}>All costs</th>
                    <th style={{textAlign:'right',padding:'0.75rem 0.5rem'}}>Profit</th>
                    <th style={{textAlign:'right',padding:'0.75rem 1.25rem'}}>Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map(({ site, officers, staff, siteProducts, equipCost, equipCharge, moneyIn, costs, profit, missingHours }) => {
                    const margin = moneyIn > 0 ? (profit / moneyIn * 100).toFixed(1) : null;
                    const isExpanded = expandedSite === site.id;
                    const noRate = missingHours > 0;
                    return (
                      <React.Fragment key={site.id}>
                        <tr onClick={() => setExpandedSite(isExpanded ? null : site.id)} style={{cursor:'pointer',background: isExpanded ? 'var(--blue-light)' : 'transparent'}}>
                          <td style={{padding:'0.625rem 1.25rem',fontWeight:600}}>
                            <span style={{marginRight:'0.375rem'}}>{isExpanded ? '▾' : '▸'}</span>
                            {site.name}
                            {noRate && <span style={{display:'inline-block',marginLeft:'0.5rem',padding:'0.125rem 0.5rem',borderRadius:'4px',background:'var(--warning-bg)',color:'var(--warning)',fontSize:'0.75rem',fontWeight:700}}>No rate set</span>}
                          </td>
                          <td style={{padding:'0.5rem'}} onClick={e => e.stopPropagation()}>
                            <input type="number" step="0.01" min="0" className="input" aria-label={`${site.name} charge rate`} disabled={savingSite === site.id}
                              key={`cr-${site.id}-${site.charge_rate ?? ''}`} defaultValue={site.charge_rate ?? ''} placeholder="Add rate"
                              onBlur={e => saveSiteRate(site.id, 'charge_rate', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
                              style={{...pnlRateInput, ...(noRate && !site.charge_rate ? {border:'2px solid #b45309',background:'var(--warning-bg)'} : {})}} />
                          </td>
                          <td style={{padding:'0.5rem'}} onClick={e => e.stopPropagation()}>
                            <input type="number" step="0.01" min="0" className="input" aria-label={`${site.name} bank holiday extra`} disabled={savingSite === site.id}
                              key={`bh-${site.id}-${site.bh_charge_rate ?? ''}`} defaultValue={site.bh_charge_rate ?? ''} placeholder="Same"
                              onBlur={e => saveSiteRate(site.id, 'bh_charge_rate', e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}
                              style={pnlRateInput} />
                          </td>
                          <td style={pnlNum}>{staff.hours.toFixed(1)}</td>
                          <td style={pnlNum}>{noRate && moneyIn === 0 ? <span style={{color:'var(--text-2)'}}>Not set</span> : fmt(moneyIn)}</td>
                          <td style={pnlNum}>{fmt(costs)}</td>
                          <td style={{...pnlNum,fontWeight:700,color: profitColor(profit)}}>{fmt(profit)}</td>
                          <td style={{...pnlNum,padding:'0.625rem 1.25rem',fontWeight:600}}>{margin === null ? '—' : `${margin}%`}</td>
                        </tr>
                        {isExpanded && (
                          <tr><td colSpan={8} style={{padding:0,background:'var(--bg)'}}>
                            <div style={{padding:'1rem 1.25rem',borderTop:'1px solid var(--border)',display:'flex',flexDirection:'column',gap:'1rem'}}>
                              {/* Staff */}
                              <div className="card" style={{padding:0,overflow:'hidden'}}>
                                <div style={{padding:'0.875rem 1rem',borderBottom:'1px solid var(--border)'}}>
                                  <div style={{fontWeight:700}}>{site.name}: staff</div>
                                  <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>Tick ED for an employee or SE for self-employed. It is set once per person and applies on every site.</div>
                                </div>
                                <div style={{overflowX:'auto'}}>
                                <table className="table" style={{margin:0,minWidth:'56rem',fontSize:'0.875rem'}}>
                                  <thead><tr>
                                    <th>Officer</th><th>Type</th>
                                    <th style={{textAlign:'right'}}>Hours</th><th style={{textAlign:'right'}}>Money in</th><th style={{textAlign:'right'}}>Pay</th>
                                    <th style={{textAlign:'right'}}>Employer NI</th><th style={{textAlign:'right'}}>Holiday pay</th><th style={{textAlign:'right'}}>Pension</th>
                                    <th style={{textAlign:'right'}}>Profit</th>
                                  </tr></thead>
                                  <tbody>
                                    {officers.map(o => {
                                      const ed = o.status === 'employed';
                                      const se = o.status === 'self_employed' || o.status === 'ltd_company';
                                      const cost = n => ed ? fmt(n) : <span style={{color:'var(--text-2)'}}>None</span>;
                                      return (
                                        <tr key={o.key}>
                                          <td style={{fontWeight:600}}>{o.name}{o.bhPay > 0 && <span style={{fontSize:'0.6875rem',color:PNL_RED,fontWeight:700,marginLeft:'0.5rem'}}>BH</span>}</td>
                                          <td>
                                            {o.id ? (
                                              <div style={{display:'flex',gap:'0.875rem',alignItems:'center'}}>
                                                <label style={pnlTick}><input type="checkbox" style={{width:'1.25rem',height:'1.25rem'}} checked={ed} disabled={savingOfficer === o.id} onChange={() => setOfficerType(o.id, o.name, 'employed')} /> ED</label>
                                                <label style={pnlTick}><input type="checkbox" style={{width:'1.25rem',height:'1.25rem'}} checked={se} disabled={savingOfficer === o.id} onChange={() => setOfficerType(o.id, o.name, 'self_employed')} /> SE</label>
                                                {o.status === 'ltd_company' && <span style={{fontSize:'0.75rem',color:'var(--text-2)'}}>Ltd company</span>}
                                                {!o.status && <span style={{fontSize:'0.75rem',fontWeight:700,color:'var(--warning)'}}>Not set</span>}
                                              </div>
                                            ) : <span style={{color:'var(--text-2)'}}>—</span>}
                                          </td>
                                          <td style={{textAlign:'right'}}>{o.hours.toFixed(1)}</td>
                                          <td style={{textAlign:'right'}}>{fmt(o.moneyIn)}</td>
                                          <td style={{textAlign:'right'}}>{fmt(o.totalPay)}</td>
                                          <td style={{textAlign:'right'}}>{cost(o.ni)}</td>
                                          <td style={{textAlign:'right'}}>{cost(o.hol)}</td>
                                          <td style={{textAlign:'right'}}>{cost(o.pen)}</td>
                                          <td style={{textAlign:'right',fontWeight:700,color: profitColor(o.profit)}}>{fmt(o.profit)}</td>
                                        </tr>
                                      );
                                    })}
                                    {officers.length === 0 && <tr><td colSpan={9} style={{color:'var(--text-2)'}}>No shifts at this site in this period.</td></tr>}
                                    {officers.length > 0 && (
                                      <tr style={{fontWeight:700}}>
                                        <td>Staff total</td><td></td>
                                        <td style={{textAlign:'right'}}>{staff.hours.toFixed(1)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(staff.moneyIn)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(staff.pay)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(staff.ni)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(staff.hol)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(staff.pen)}</td>
                                        <td style={{textAlign:'right',color: profitColor(staff.profit)}}>{fmt(staff.profit)}</td>
                                      </tr>
                                    )}
                                  </tbody>
                                </table>
                                </div>
                              </div>

                              {/* Equipment hire */}
                              <div className="card" style={{padding:0,overflow:'hidden'}}>
                                <div style={{padding:'0.875rem 1rem',borderBottom:'1px solid var(--border)'}}>
                                  <div style={{fontWeight:700}}>{site.name}: equipment hire and one-off jobs</div>
                                  <div style={{fontSize:'0.8125rem',color:'var(--text-2)',marginTop:'0.125rem'}}>Anything you hire in and charge on, such as a CCTV tower, or a one-off job. Type what it costs you and what you charge.</div>
                                </div>
                                <div style={{overflowX:'auto'}}>
                                <table className="table" style={{margin:0,minWidth:'44rem',fontSize:'0.875rem'}}>
                                  <thead><tr>
                                    <th>Item</th><th>How often</th>
                                    <th style={{textAlign:'right'}}>Your cost</th><th style={{textAlign:'right'}}>You charge</th><th style={{textAlign:'right'}}>Profit</th><th></th>
                                  </tr></thead>
                                  <tbody>
                                    {siteProducts.map(p => (
                                      <tr key={p.id}>
                                        <td style={{fontWeight:600}}>{p.name}</td>
                                        <td style={{textTransform:'capitalize'}}>{p.frequency}{p.frequency === 'one-off' && <span style={{color:'var(--text-2)',textTransform:'none'}}> · {oneOffDate(p).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })}</span>}</td>
                                        <td style={{textAlign:'right'}}>{fmt(p.cost)}</td>
                                        <td style={{textAlign:'right'}}>{fmt(p.charge)}</td>
                                        <td style={{textAlign:'right',fontWeight:700,color: profitColor(p.charge - p.cost)}}>{fmt(p.charge - p.cost)}</td>
                                        <td style={{textAlign:'right'}}><button type="button" className="btn btn-ghost btn-sm" style={{minHeight:'44px'}} onClick={() => deleteProduct(p.id)}>Remove</button></td>
                                      </tr>
                                    ))}
                                    <tr>
                                      <td><input className="input" aria-label="New equipment item" placeholder="Add an item" value={itemForm.name} onChange={e => setItemForm(f => ({...f, name: e.target.value}))} style={{minHeight:'44px'}} /></td>
                                      <td><select className="input" aria-label="How often" value={itemForm.frequency} onChange={e => setItemForm(f => ({...f, frequency: e.target.value}))} style={{minHeight:'44px'}}>
                                        <option value="daily">Daily</option>
                                        <option value="weekly">Weekly</option>
                                        <option value="monthly">Monthly</option>
                                        <option value="one-off">One-off</option>
                                      </select>
                                      {itemForm.frequency === 'one-off' && <input type="date" className="input" aria-label="Date of one-off item" value={itemForm.item_date} onChange={e => setItemForm(f => ({...f, item_date: e.target.value}))} style={{minHeight:'44px',marginTop:'0.375rem'}} />}
                                      </td>
                                      <td style={{textAlign:'right'}}><input type="number" step="0.01" min="0" className="input" aria-label="New item cost" placeholder="Cost" value={itemForm.cost} onChange={e => setItemForm(f => ({...f, cost: e.target.value}))} style={pnlRateInput} /></td>
                                      <td style={{textAlign:'right'}}><input type="number" step="0.01" min="0" className="input" aria-label="New item charge" placeholder="Charge" value={itemForm.charge} onChange={e => setItemForm(f => ({...f, charge: e.target.value}))} style={pnlRateInput} /></td>
                                      <td style={{textAlign:'right',color:'var(--text-2)'}}>{itemForm.cost || itemForm.charge ? fmt((parseFloat(itemForm.charge) || 0) - (parseFloat(itemForm.cost) || 0)) : ''}</td>
                                      <td style={{textAlign:'right'}}><button type="button" className="btn btn-primary btn-sm" style={{minHeight:'44px'}} disabled={!itemForm.name.trim()} onClick={() => addItem(site.id)}>Add</button></td>
                                    </tr>
                                  </tbody>
                                </table>
                                </div>
                                <div style={{padding:'0.875rem 1rem',borderTop:'1px solid var(--border)',display:'flex',flexWrap:'wrap',gap:'0.5rem 1.5rem',justifyContent:'flex-end',fontSize:'0.9375rem'}}>
                                  <span>Staff profit <strong>{fmt(staff.profit)}</strong></span>
                                  <span>Equipment and one-off profit <strong>{fmt(equipCharge - equipCost)}</strong></span>
                                  <span>Site profit <strong style={{color: profitColor(profit)}}>{fmt(profit)}</strong></span>
                                </div>
                              </div>
                              <div style={{display:'flex',justifyContent:'flex-end'}}>
                                <button type="button" className="btn btn-ghost btn-sm" style={{minHeight:'44px'}} disabled={savingSite === site.id} onClick={() => setSiteHidden(site, true)}>Leave this site out of the P&L</button>
                              </div>
                            </div>
                          </td></tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  {siteRows.length > 0 && !siteSearch && (
                    <tr style={{fontWeight:700}}>
                      <td style={{padding:'0.75rem 1.25rem'}}>Total</td><td></td><td></td>
                      <td style={pnlNum}>{grand.hours.toFixed(1)}</td>
                      <td style={pnlNum}>{fmt(grand.moneyIn)}</td>
                      <td style={pnlNum}>{fmt(grand.costs)}</td>
                      <td style={{...pnlNum,color: profitColor(grandProfit)}}>{fmt(grandProfit)}</td>
                      <td style={{...pnlNum,padding:'0.625rem 1.25rem'}}>{marginPct}%</td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
              {siteRows.length > 0 && visibleRows.length === 0 && (
                <div style={{padding:'1.5rem',textAlign:'center',color:'var(--text-3)',fontSize:'0.875rem'}}>No sites match your search.</div>
              )}
              {siteRows.length === 0 && <div className="empty-state"><p>No shifts for this period</p></div>}
            </div>

            {hiddenSites.length > 0 && (
              <div style={{fontSize:'0.875rem',color:'var(--text-2)',display:'flex',flexWrap:'wrap',gap:'0.5rem 1rem',alignItems:'center'}}>
                <span>Left out of the P&L:</span>
                {hiddenSites.map(s => (
                  <span key={s.id}><strong style={{color:'var(--text)'}}>{s.name}</strong>{' '}
                    <button type="button" className="btn btn-ghost btn-sm" style={{minHeight:'44px'}} disabled={savingSite === s.id} onClick={() => setSiteHidden(s, false)}>Put back</button>
                  </span>
                ))}
              </div>
            )}

            {/* Rates used for employed staff */}
            <div className="card" style={{display:'flex',flexWrap:'wrap',gap:'0.75rem',alignItems:'center',justifyContent:'space-between'}}>
              <div style={{fontSize:'0.875rem',color:'var(--text-2)',flex:'1 1 24rem'}}>
                <strong style={{color:'var(--text)'}}>Rates used for employed staff.</strong>{' '}
                Employer NI {onRates.ni_rate}% on pay over £{onRates.ni_threshold_monthly} a month. Holiday pay {onRates.holiday_rate}% of pay, plus the NI and pension due on it. Pension {onRates.pension_rate}% on pay over £{onRates.pension_threshold_monthly} a month. These are estimates. Payroll gives the exact figures.
              </div>
              <button type="button" className="btn btn-secondary" style={{minHeight:'44px'}} onClick={() => setRatesForm({ ...onRates })}>Change rates</button>
            </div>

            <div style={{fontSize:'0.8125rem',color:'var(--text-2)'}}>Only directors and Finance Director logins can open this page. Officers never see charge rates.</div>

            {ratesForm && (
              <div className="modal-overlay" onClick={() => setRatesForm(null)}>
                <div className="modal" onClick={e => e.stopPropagation()} style={{maxWidth:'440px'}}>
                  <div className="modal-header">
                    <div className="modal-title">Rates for employed staff</div>
                    <button className="modal-close" onClick={() => setRatesForm(null)} aria-label="Close">×</button>
                  </div>
                  <div style={{display:'flex',flexDirection:'column',gap:'0.75rem'}}>
                    {ONCOST_FIELDS.map(([k, label]) => (
                      <div className="field" key={k}><label className="label">{label}</label><input type="number" step="0.01" min="0" className="input" value={ratesForm[k]} onChange={e => setRatesForm(f => ({...f, [k]: e.target.value}))} /></div>
                    ))}
                  </div>
                  <div className="modal-footer">
                    <button className="btn btn-secondary" onClick={() => setRatesForm(null)}>Cancel</button>
                    <button className="btn btn-primary" onClick={saveOnRates}>Save rates</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}


// ── DOCUMENTS ─────────────────────────────────────────────────────────────────

export { ShiftRoster };
export { ProfitLoss };
