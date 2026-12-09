// Public location helpers for clinic search and clinic registration. No login needed; returns no personal data.
const router = require('express').Router(); const { z } = require('zod');
const { query } = require('../config/database'); const validate = require('../middleware/validate'); const wrap = require('../utils/async'); const { INDIA, STATES } = require('../data/india');
router.get('/states', wrap(async (_req, res) => {
  const r = await query(`SELECT state, count(*)::int AS clinics FROM clinics WHERE status='active' AND state IS NOT NULL GROUP BY state`);
  const counts = Object.fromEntries(r.rows.map((x) => [x.state, x.clinics]));
  res.json({ data: STATES.map((s) => ({ name: s, clinics: counts[s] || 0 })) });
}));
// Cities: well-known ones for the state plus any city where a clinic is actually registered.
router.get('/cities', validate(z.object({ state: z.string().trim().min(2).max(60) }), 'query'), wrap(async (req, res) => {
  if (!INDIA[req.query.state]) return res.json({ data: [] });
  const r = await query(`SELECT city, count(*)::int AS clinics FROM clinics WHERE status='active' AND state=$1 AND city IS NOT NULL GROUP BY city`, [req.query.state]);
  const m = new Map(INDIA[req.query.state].map((c) => [c.toLowerCase(), { name: c, clinics: 0 }]));
  r.rows.forEach((x) => { const k = x.city.toLowerCase(); m.set(k, { name: m.get(k) ? m.get(k).name : x.city, clinics: x.clinics }); });
  res.json({ data: [...m.values()].sort((a, b) => a.name.localeCompare(b.name)) });
}));
module.exports = router;
