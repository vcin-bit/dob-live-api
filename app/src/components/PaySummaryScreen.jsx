import React, { useState, useEffect } from 'react';
import { api } from '../lib/api';

const NAVY = '#14233F';
const RED  = '#C8102E';
const MONTHS_BACK = 24;

function fmtMoney(n) {
  if (n === null || n === undefined) return '—';
  return `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtHours(n) {
  return Number(n || 0).toFixed(2);
}

function fmtRate(n) {
  return n === null || n === undefined ? 'No rate set' : `£${Number(n).toFixed(2)}`;
}

const EMPLOYMENT_LABELS = { employed: 'PAYE', self_employed: 'Self-employed', ltd_company: 'Ltd company' };

function employmentLabel(status) {
  return EMPLOYMENT_LABELS[status] || 'Status not set';
}

function monthValue(year, month) {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

function monthLabel(value) {
  const [y, m] = value.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

function monthRange(value) {
  const [y, m] = value.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return { from: `${value}-01`, to: `${value}-${String(lastDay).padStart(2, '0')}T23:59:59` };
}

// Current month first, then back through the previous two years.
function monthOptions() {
  const now = new Date();
  const out = [];
  for (let i = 0; i < MONTHS_BACK; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(monthValue(d.getFullYear(), d.getMonth()));
  }
  return out;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(data, month) {
  const rows = [['Staff member', 'Employee no.', 'Employment status', 'Site', 'Hourly rate (£)', 'Shifts', 'Hours', 'Pay (£)', 'Bank holiday pay included (£)']];
  for (const o of data.officers) {
    for (const s of o.sites) {
      rows.push([o.officer_name, o.employee_number || '', employmentLabel(o.employment_status), s.site_name, s.pay_rate == null ? 'No rate set' : Number(s.pay_rate).toFixed(2), s.shifts, fmtHours(s.hours), Number(s.pay).toFixed(2), s.bh_pay ? Number(s.bh_pay).toFixed(2) : '']);
    }
    rows.push([o.officer_name, o.employee_number || '', employmentLabel(o.employment_status), 'TOTAL', '', o.shifts, fmtHours(o.hours), Number(o.pay).toFixed(2), '']);
  }
  rows.push(['ALL STAFF', '', '', 'GRAND TOTAL', '', data.total_shifts, fmtHours(data.total_hours), Number(data.total_pay).toFixed(2), '']);
  // Leading BOM so Excel reads the £ sign correctly.
  const blob = new Blob(['\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pay-summary-${month}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const th = (align = 'left') => ({
  padding: '0.5rem 0.875rem', fontSize: '0.6875rem', fontWeight: 700, color: '#6b7280',
  textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: align,
  background: '#f8fafc', borderBottom: '1px solid #e5e7eb', whiteSpace: 'nowrap',
});

const td = (align = 'left', extra = {}) => ({
  padding: '0.5625rem 0.875rem', fontSize: '0.875rem', textAlign: align,
  color: '#111827', borderBottom: '1px solid #f1f5f9', ...extra,
});

const NUM = { fontFamily: "'Courier New', Courier, monospace" };

function OfficerCard({ officer }) {
  return (
    <div style={{ borderRadius: '10px', overflow: 'hidden', border: '1px solid #e5e7eb' }}>
      <div style={{ background: NAVY, color: '#fff', padding: '0.75rem 1rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <div style={{ width: '3px', height: '1rem', background: RED, borderRadius: '2px', flexShrink: 0 }} />
        <span style={{ fontWeight: 700, fontSize: '0.9375rem', flex: 1 }}>
          {officer.officer_name}
          {officer.employee_number && <span style={{ fontWeight: 400, opacity: 0.6, marginLeft: '0.5rem', fontSize: '0.8125rem' }}>{officer.employee_number}</span>}
        </span>
        <span style={{ fontSize: '0.6875rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', padding: '0.1875rem 0.5rem', borderRadius: '4px', whiteSpace: 'nowrap', background: EMPLOYMENT_LABELS[officer.employment_status] ? 'rgba(255,255,255,0.16)' : RED, color: '#fff' }}>
          {employmentLabel(officer.employment_status)}
        </span>
        <span style={{ fontWeight: 700, fontSize: '0.9375rem', ...NUM }}>{fmtMoney(officer.pay)}</span>
      </div>
      <div style={{ background: '#fff', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={th()}>Site</th>
              <th style={th('right')}>Hourly rate</th>
              <th style={th('right')}>Shifts</th>
              <th style={th('right')}>Hours</th>
              <th style={th('right')}>Pay</th>
            </tr>
          </thead>
          <tbody>
            {officer.sites.map(s => (
              <tr key={`${s.site_id || 'none'}|${s.pay_rate ?? 'none'}`}>
                <td style={td()}>{s.site_name}</td>
                <td style={td('right', s.pay_rate == null ? { color: RED, fontWeight: 600 } : NUM)}>{fmtRate(s.pay_rate)}</td>
                <td style={td('right', NUM)}>{s.shifts}</td>
                <td style={td('right', NUM)}>{fmtHours(s.hours)}</td>
                <td style={td('right', NUM)}>
                  {fmtMoney(s.pay)}
                  {s.bh_pay > 0 && <div style={{ fontSize: '0.6875rem', color: '#6b7280', fontFamily: 'inherit' }}>incl. {fmtMoney(s.bh_pay)} bank holiday</div>}
                </td>
              </tr>
            ))}
            <tr style={{ background: '#f8fafc' }}>
              <td style={td('left', { fontWeight: 700, borderBottom: 'none' })}>Total</td>
              <td style={td('right', { borderBottom: 'none' })}></td>
              <td style={td('right', { ...NUM, fontWeight: 700, borderBottom: 'none' })}>{officer.shifts}</td>
              <td style={td('right', { ...NUM, fontWeight: 700, borderBottom: 'none' })}>{fmtHours(officer.hours)}</td>
              <td style={td('right', { ...NUM, fontWeight: 700, borderBottom: 'none' })}>{fmtMoney(officer.pay)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PaySummaryScreen({ user }) {
  if (!['SUPER_ADMIN', 'FD'].includes(user?.role)) return null;

  const options = monthOptions();
  const [month, setMonth]     = useState(options[0]);
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    let stale = false;
    setData(null); setLoading(true); setError(null);
    api.finance.paySummary(monthRange(month))
      .then(r => { if (!stale) setData(r.data); })
      .catch(e => { if (!stale) setError(e.message); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [month]);

  const hasRows = data && data.officers.length > 0;

  return (
    <div>
      <div className="topbar">
        <div className="topbar-title">Staff Pay Summary</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <label htmlFor="pay-summary-month" style={{ fontSize: '0.8125rem', color: 'var(--text-2)', fontWeight: 600 }}>Month</label>
          <select id="pay-summary-month" className="input" style={{ width: '190px' }} value={month} onChange={e => setMonth(e.target.value)}>
            {options.map(v => <option key={v} value={v}>{monthLabel(v)}</option>)}
          </select>
          <button className="btn btn-ghost btn-sm" disabled={!hasRows} onClick={() => downloadCsv(data, month)}>Download CSV</button>
        </div>
      </div>
      <div className="page-content" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: '3rem' }}><div className="spinner" /></div>}
        {error && <div style={{ padding: '1.5rem', color: '#dc2626', fontSize: '0.875rem' }}>Failed to load: {error}</div>}
        {!loading && !error && data && !hasRows && (
          <div className="empty-state"><p>No shifts for {monthLabel(month)}.</p></div>
        )}
        {!loading && !error && hasRows && (
          <>
            <div style={{ borderRadius: '10px', border: '1px solid #e5e7eb', background: '#fff', display: 'flex', flexWrap: 'wrap' }}>
              {[
                { label: 'Staff',       value: data.officers.length },
                { label: 'Shifts',      value: data.total_shifts },
                { label: 'Total hours', value: fmtHours(data.total_hours) },
                { label: 'Total pay',   value: fmtMoney(data.total_pay) },
              ].map(({ label, value }, i, arr) => (
                <div key={label} style={{ flex: '1 1 140px', padding: '1.25rem', borderRight: i < arr.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
                  <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.5rem' }}>{label}</div>
                  <div style={{ fontSize: '1.375rem', fontWeight: 700, color: NAVY, ...NUM }}>{value}</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize: '0.8125rem', color: 'var(--text-3)' }}>
              Hours and pay follow the roster for {monthLabel(month)}, counted by shift start date.
            </div>
            {data.officers.map(o => <OfficerCard key={o.officer_id} officer={o} />)}
          </>
        )}
      </div>
    </div>
  );
}
