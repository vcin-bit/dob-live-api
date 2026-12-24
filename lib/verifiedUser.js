const { verifyToken, clerkClient } = require('@clerk/express');

const REFRESH_MS = 60 * 1000;
const WAIT_MS = 3 * 1000;

// Clerk's library asks Clerk for its keys again whenever a token names a key it doesn't know, so made-up tokens
// would make us flood Clerk. We keep the list ourselves and ask for it at most once a minute.
let knownKeys = null; // ids of Clerk's keys, null until the list has been read
let lastAsked = -Infinity;
let asking = null;

function refreshKeys() {
  if (!asking && Date.now() - lastAsked >= REFRESH_MS) {
    lastAsked = Date.now();
    let timer;
    const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('no reply in time')), WAIT_MS); });
    asking = Promise.race([Promise.resolve().then(() => clerkClient.jwks.getJwks()), late])
      .then(({ keys }) => { if (keys?.length) knownKeys = new Set(keys.map(k => k.kid)); })
      .catch(err => console.error('Clerk key list not read:', err.message))
      .finally(() => { clearTimeout(timer); asking = null; });
  }
  return asking;
}

function keyId(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString()).kid; } catch { return undefined; }
}

async function check(token) {
  const kid = keyId(token);
  if (typeof kid !== 'string' || !kid) throw new Error('not a sign-in token');
  if (!knownKeys?.has(kid)) await refreshKeys();
  // If the list has never been read, let Clerk's library decide
  if (knownKeys && !knownKeys.has(kid)) throw new Error('unknown key');
  return (await verifyToken(token, { secretKey: process.env.CLERK_SECRET_KEY })).sub;
}

// The signed-in person's Clerk id from a checked token. Checked once per request, however often it is asked for.
function verifiedUserId(req) {
  if (!req.verifiedUserId) {
    const header = req.headers.authorization;
    req.verifiedUserId = header?.startsWith('Bearer ') ? check(header.slice(7)) : Promise.resolve(null);
    req.verifiedUserId.catch(() => {}); // whoever asked still sees the error
  }
  return req.verifiedUserId;
}

module.exports = { verifiedUserId };
