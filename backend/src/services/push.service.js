// Phone notifications through standard Web Push (works in Chrome/Edge/Firefox/Android; iPhone only after "Add to Home Screen").
// Needs env VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT and the `web-push` package. Without them everything else keeps working (in-app alerts only).
const { query } = require('../config/database'); const log = require('../config/logger');
let wp = null, ready = false;
try { wp = require('web-push'); if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) { wp.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY); ready = true; } } catch (_) { /* optional dependency */ }
const enabled = () => ready, publicKey = () => (ready ? process.env.VAPID_PUBLIC_KEY : null);
async function sendToUser(userId, { title, body }) {
  if (!ready) return 0; let n = 0;
  const subs = (await query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id=$1', [userId])).rows;
  await Promise.all(subs.map(async (s) => {
    try { await wp.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: String(title).slice(0, 80), body: String(body).slice(0, 200) })); n++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await query('DELETE FROM push_subscriptions WHERE id=$1', [s.id]); else log.warn({ err: e.message }, 'push failed'); }
  })); return n;
}
module.exports = { enabled, publicKey, sendToUser };
