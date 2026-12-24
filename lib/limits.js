// Limits on how many requests are accepted in 15 minutes. Render passes requests on from a few addresses of its
// own, so the address does not tell people apart. Each signed-in person has their own allowance; only requests
// with no valid sign-in are counted by address.
const rateLimit = require('express-rate-limit');
const { verifiedUserId } = require('./verifiedUser');

const WINDOW_MS = 15 * 60 * 1000;
const PER_PERSON = 1000;
const NOT_SIGNED_IN = 200;
const SAFETY_PER_PERSON = 300;

// Calls with no sign-in from the outside timers and Twilio. Each has its own allowance by address, well above what
// they use, so nothing else can use it up and none of them can be used to flood the database.
const OUTSIDE = { '/api/escalation/cron-check': 100, '/api/visitors/expire': 100, '/api/control/welfare-answer/': 300 };
// Never counted: Render's own health check.
const isHealth = req => req.path === '/health';
// SOS, safety checks and Ask Control have an allowance of their own, so nothing else in the app can use it up.
const SAFETY = ['/api/escalation/', '/api/control/'];
const startsWithAny = list => req => { const path = req.path.toLowerCase(); return list.some(p => path.startsWith(p)); };
const isOutside = startsWithAny(Object.keys(OUTSIDE)), isSafety = startsWithAny(SAFETY);

const who = req => verifiedUserId(req).catch(() => null);
const options = {
  windowMs: WINDOW_MS,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
};
const byPerson = (name, perPerson, applies) => rateLimit({
  ...options,
  keyGenerator: async req => { const id = await who(req); return id ? `${name}:person:${id}` : `${name}:address:${req.ip}`; },
  max: async req => ((await who(req)) ? perPerson : NOT_SIGNED_IN),
  skip: req => !applies(req),
});
const byAddress = (path, max) => rateLimit({ ...options, max, skip: req => !startsWithAny([path])(req) });

const limits = [
  ...Object.entries(OUTSIDE).map(([path, max]) => byAddress(path, max)),
  byPerson('safety', SAFETY_PER_PERSON, req => isSafety(req) && !isOutside(req)),
  byPerson('general', PER_PERSON, req => !isSafety(req) && !isOutside(req) && !isHealth(req)),
];

module.exports = { limits, PER_PERSON, NOT_SIGNED_IN, SAFETY_PER_PERSON, OUTSIDE };
