// Limits on how many requests are accepted in 15 minutes. Render passes requests on from a few addresses of its
// own, so the address does not tell people apart. Each signed-in person has their own allowance; only requests
// with no valid sign-in are counted by address.
const rateLimit = require('express-rate-limit');
const { verifiedUserId } = require('./verifiedUser');

const WINDOW_MS = 15 * 60 * 1000;
const PER_PERSON = 1000;
const NOT_SIGNED_IN = 200;
const SAFETY_PER_PERSON = 300;

// Never counted: Render's own health check, and calls from Twilio and the outside timer, which have no sign-in.
const NEVER = ['/health', '/api/escalation/cron-check', '/api/visitors/expire', '/api/control/welfare-answer/'];
// SOS, safety checks and Ask Control have an allowance of their own, so nothing else in the app can use it up.
const SAFETY = ['/api/escalation/', '/api/control/'];
const startsWithAny = list => req => { const path = req.path.toLowerCase(); return list.some(p => path.startsWith(p)); };
const isNever = startsWithAny(NEVER), isSafety = startsWithAny(SAFETY);

const who = req => verifiedUserId(req).catch(() => null);
const limiter = (name, perPerson, skip) => rateLimit({
  windowMs: WINDOW_MS,
  keyGenerator: async req => { const id = await who(req); return id ? `${name}:person:${id}` : `${name}:address:${req.ip}`; },
  max: async req => ((await who(req)) ? perPerson : NOT_SIGNED_IN),
  skip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});

const limits = [
  limiter('safety', SAFETY_PER_PERSON, req => isNever(req) || !isSafety(req)),
  limiter('general', PER_PERSON, req => isNever(req) || isSafety(req)),
];

module.exports = { limits, PER_PERSON, NOT_SIGNED_IN, SAFETY_PER_PERSON };
