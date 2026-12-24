const { verifyToken } = require('@clerk/express');

// The signed-in person's Clerk id from a checked token. Checked once per request, however often it is asked for.
function verifiedUserId(req) {
  if (!req.verifiedUserId) {
    const header = req.headers.authorization;
    req.verifiedUserId = header?.startsWith('Bearer ')
      ? verifyToken(header.slice(7), { secretKey: process.env.CLERK_SECRET_KEY }).then(payload => payload.sub)
      : Promise.resolve(null);
    req.verifiedUserId.catch(() => {}); // whoever asked still sees the error
  }
  return req.verifiedUserId;
}

module.exports = { verifiedUserId };
