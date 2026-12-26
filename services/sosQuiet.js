// After an SOS the officer may be hiding, so nothing should make their phone ring or buzz until they
// next do a safety check. Control is still told as normal.

// logs: the officer's WELFARE_CHECK and EMERGENCY logs since they came on duty, in any order.
function isRealCheck(log) {
  return log.type_data?.check_call === true && !log.type_data?.missed_check;
}

function sosSinceLastCheck(logs) {
  const newest = wanted => Math.max(0, ...(logs || []).filter(wanted).map(l => +new Date(l.occurred_at)));
  const sos = newest(l => l.type_data?.panic === true);
  return sos > 0 && sos > newest(isRealCheck);
}

module.exports = { sosSinceLastCheck, isRealCheck };
