// Shown above a patrol map that has no line to draw, so a blank map isn't mistaken for a fault.
export function NoLocationNote({ session, style, own = false }) {
  if (!session || session.gps_trail?.some(p => p.lat && p.lng)) return null;
  const running = !session.ended_at;
  return (
    <div role="status" style={{ padding: '0.75rem 1rem', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.4)', borderRadius: '8px', fontSize: '0.875rem', lineHeight: 1.45, marginBottom: '1rem', ...style }}>
      <div style={{ fontWeight: 700 }}>{running ? 'No location received for this patrol yet' : 'No location was recorded for this patrol'}</div>
      <div>There is no line to show. Check Location is on for DOB Live in {own ? 'your' : "the officer's"} phone settings, unless the patrol was very short.</div>
    </div>
  );
}
