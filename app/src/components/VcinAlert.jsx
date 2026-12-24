import React from 'react';

// What VCIN says about the plate in a vehicle report. Shown on screen only: never save, copy or
// send this anywhere. "Couldn't check" must never look like "nothing known".
const RED = { bg: 'rgba(239,68,68,0.14)', border: 'rgba(239,68,68,0.7)', title: '#f87171' };
const AMBER = { bg: 'rgba(251,191,36,0.1)', border: 'rgba(251,191,36,0.55)', title: '#fbbf24' };
const BLUE = { bg: 'rgba(59,130,246,0.1)', border: 'rgba(59,130,246,0.45)', title: '#60a5fa' };
const GREY = { bg: 'rgba(255,255,255,0.04)', border: 'rgba(255,255,255,0.18)', title: 'rgba(255,255,255,0.85)' };

const PROBLEMS = {
  unavailable: { title: "THIS PLATE COULDN'T BE CHECKED", text: "That doesn't mean it is clear. Stay alert and carry on with your report.", retry: true },
  limit: { title: 'NO MORE PLATE CHECKS FOR NOW', text: "This plate was not checked, so that doesn't mean it is clear. Tell your control room if you are worried about it." },
  not_a_plate: { title: 'NOT CHECKED IN VCIN', text: "That doesn't look like a full number plate." },
  off_shift: { title: 'NOT CHECKED IN VCIN', text: 'Plates are only checked while you are on shift.' },
};

// Is this worth stopping an officer for, after they have already submitted the report?
export const needsShowing = result => !!result && (['unavailable', 'limit'].includes(result.status) || (result.status === 'ok' && (result.banned || !!result.alert || !result.site_matched)));

function Box({ look, children }) {
  return <div role="status" style={{ marginTop: '8px', padding: '12px', background: look.bg, border: `2px solid ${look.border}`, borderRadius: '10px' }}>{children}</div>;
}
const Title = ({ look, children }) => <div style={{ fontSize: '15px', fontWeight: 700, color: look.title, marginBottom: '4px' }}>{children}</div>;
const Text = ({ children }) => <div style={{ fontSize: '14px', color: '#fff', lineHeight: 1.5 }}>{children}</div>;
const Small = ({ children }) => <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.65)', lineHeight: 1.5, marginTop: '6px' }}>{children}</div>;

export default function VcinAlert({ result, onRetry }) {
  if (!result || result.status === 'off') return null;
  if (result.status === 'checking') return <Box look={GREY}><Small>Checking this plate...</Small></Box>;

  const { status, banned, alert, site_matched } = result;
  if (status !== 'ok') {
    const problem = PROBLEMS[status] || PROBLEMS.unavailable;
    return (
      <Box look={AMBER}>
        <Title look={AMBER}>{problem.title}</Title>
        <Text>{problem.text}</Text>
        {problem.retry && <button type="button" onClick={onRetry} style={{ marginTop: '10px', padding: '10px 16px', background: 'rgba(251,191,36,0.15)', border: '1.5px solid rgba(251,191,36,0.55)', borderRadius: '8px', color: '#fbbf24', fontSize: '14px', fontWeight: 700, cursor: 'pointer' }}>Try again</button>}
      </Box>
    );
  }

  const look = banned || alert?.level >= 4 ? RED : alert?.level === 3 ? AMBER : !site_matched ? AMBER : alert ? BLUE : GREY;
  const lastSeen = alert?.last_seen && new Date(alert.last_seen).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  return (
    <Box look={look}>
      {banned && <><Title look={look}>⚠ BANNED FROM THIS SITE</Title><Text>Do not let this vehicle in. Tell your control room.</Text></>}
      {alert && (
        <div style={{ marginTop: banned ? '10px' : 0 }}>
          <Title look={look}>{alert.level >= 3 ? '⚠ ' : ''}VCIN LEVEL {alert.level} OF 5: {String(alert.label || '').toUpperCase()}</Title>
          {!(banned && alert.level < 3) && <Text>{alert.advice}</Text>}
          <Small>{alert.reports} {alert.reports === 1 ? 'report' : 'reports'}{lastSeen ? `, last one on ${lastSeen}` : ''}</Small>
        </div>
      )}
      {!banned && !alert && <Text>{site_matched ? 'Nothing recorded in VCIN for this plate.' : 'No reports in VCIN for this plate.'}</Text>}
      {!site_matched && <Text>Bans for this site couldn't be checked. Ask your control room.</Text>}
      <Small>Your check has been recorded.</Small>
    </Box>
  );
}
