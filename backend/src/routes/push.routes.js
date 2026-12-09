// Phone notifications: the browser registers a push subscription here. Needs VAPID keys on the server (see README).
const router = require('express').Router(); const { z } = require('zod');
const { query } = require('../config/database'); const { authenticate } = require('../middleware/authenticate'); const validate = require('../middleware/validate'); const wrap = require('../utils/async'); const push = require('../services/push.service');
router.get('/key', (_req, res) => res.json({ data: { enabled: push.enabled(), publicKey: push.publicKey() } }));
const sub = z.object({ endpoint: z.string().url().max(600).startsWith('https://'), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
router.post('/subscribe', authenticate, validate(sub), wrap(async (req, res) => {
  await query(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4`, [req.user.id, req.body.endpoint, req.body.keys.p256dh, req.body.keys.auth]); res.status(201).json({ data: { ok: true } });
}));
router.post('/unsubscribe', authenticate, validate(z.object({ endpoint: z.string().url().max(600) })), wrap(async (req, res) => {
  await query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [req.body.endpoint, req.user.id]); res.json({ data: { ok: true } });
}));
module.exports = router;
