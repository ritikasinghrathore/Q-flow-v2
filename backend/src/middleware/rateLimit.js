const rateLimit = require('express-rate-limit');
const ipKeyGenerator = require('express-rate-limit').ipKeyGenerator;
const mk = (windowMs, limit) => rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, message: { error: { code: 'rate_limited', message: 'Too many requests. Please wait and try again.' } } });
// Signed-in traffic is counted per session (not per IP), so many people on one clinic Wi-Fi do not block each other.
const bySession = (req) =>
  req.cookies && req.cookies.qf_session
    ? 's:' + req.cookies.qf_session.slice(0, 20)
    : ipKeyGenerator(req.ip);
const keyed = (windowMs, limit, extra = {}) => rateLimit({ windowMs, limit, keyGenerator: bySession,  standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many requests. Please wait and try again.' } }, ...extra });
// Login limiters count only FAILED attempts.
module.exports = { general: keyed(15 * 60e3, 900), auth: mk(15 * 60e3, 20), ownerAuth: rateLimit({ windowMs: 15 * 60e3, limit: 8, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, message: { error: { code: 'rate_limited', message: 'Too many attempts. Please wait and try again.' } } }) };
