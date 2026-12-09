// Subscription state, pricing precedence, payment approval. All decisions are made on the server from database timestamps.
const settings = require('./settings.service'); const { audit } = require('./audit.service');
const { notFound, conflict, badRequest, forbidden } = require('../utils/errors');
const DAY = 864e5;

// ---- pure rules (unit-tested) ----
// Stored status + clock => status the clinic actually has right now. No cron job is needed for expiry.
function effectiveStatus(sub, now = new Date(), hasPending = false) {
  if (!sub) return 'trial';
  if (sub.status === 'suspended' || sub.status === 'cancelled') return sub.status;
  let s = sub.status;
  if (s === 'trial' && now >= new Date(sub.trial_ends_at)) s = 'expired';
  if (s === 'active' && (!sub.current_period_end || now >= new Date(sub.current_period_end))) s = 'expired';
  if (s === 'expired' && hasPending) return 'payment_pending';
  return s;
}
const isOperational = (status) => status === 'trial' || status === 'active';
// Price history rows: latest row whose effective_from has passed wins; price NULL (or no row) means the global price.
function priceFromHistory(rows, globalPaise, now = new Date()) {
  const valid = rows.filter((r) => new Date(r.effective_from) <= now).sort((a, b) => new Date(b.effective_from) - new Date(a.effective_from) || new Date(b.changed_at) - new Date(a.changed_at));
  const r = valid[0]; return r && r.price_paise != null ? { paise: r.price_paise, source: 'clinic' } : { paise: globalPaise, source: 'global' };
}
// New period starts when the old one ends (early renewal never wastes paid days); expired subscriptions start now.
function nextPeriod(sub, now, days) {
  const start = sub && sub.status === 'active' && sub.current_period_end && new Date(sub.current_period_end) > now ? new Date(sub.current_period_end) : now;
  return { start, end: new Date(start.getTime() + days * DAY) };
}

// ---- database helpers ----
async function ensureSub(db, clinicId) {
  const have = (await db.query('SELECT * FROM clinic_subscriptions WHERE clinic_id=$1', [clinicId])).rows[0]; if (have) return have;
  const p = await settings.get('pricing');
  await db.query(`INSERT INTO clinic_subscriptions(clinic_id, trial_started_at, trial_ends_at) VALUES($1, now(), now() + ($2 || ' days')::interval) ON CONFLICT (clinic_id) DO NOTHING`, [clinicId, String(p.trialDays)]);
  return (await db.query('SELECT * FROM clinic_subscriptions WHERE clinic_id=$1', [clinicId])).rows[0];
}
async function priceFor(db, clinicId, now = new Date()) {
  const g = await settings.get('pricing');
  const rows = (await db.query('SELECT price_paise, effective_from, changed_at FROM clinic_price_history WHERE clinic_id=$1', [clinicId])).rows;
  return { ...priceFromHistory(rows, g.defaultMonthlyPaise, now), durationDays: g.subscriptionDays, currency: 'INR' };
}
async function statusOf(db, clinicId) {
  const sub = await ensureSub(db, clinicId); let status = effectiveStatus(sub, new Date(), false);
  if (status === 'expired' && (await db.query(`SELECT 1 FROM subscription_payments WHERE clinic_id=$1 AND status='pending'`, [clinicId])).rowCount) status = 'payment_pending';
  return { sub, status };
}
const MESSAGES = { expired: 'This clinic\'s subscription has expired. Renew in the Subscription tab to continue.', payment_pending: 'Your subscription payment is waiting for verification.', suspended: 'This clinic has been suspended. Please contact Q-FLOW support.', cancelled: 'This clinic\'s subscription was cancelled.' };
// Throws if the clinic may not run live queue operations or issue tokens.
async function assertOperational(db, clinicId) {
  const { status } = await statusOf(db, clinicId);
  if (!isOperational(status)) throw forbidden(MESSAGES[status] || 'This clinic cannot take new queue actions right now.');
  return status;
}
async function assertPlatformOpen(flag) { // flag: tokenRequestsOpen | subscriptionPaymentsOpen | registrationsOpen
  const e = await settings.get('emergency');
  if (e.maintenance) throw Object.assign(forbidden(e.maintenanceMessage || 'Q-FLOW is under maintenance. Please try again soon.'), { code: 'maintenance' });
  if (flag && e[flag] === false) throw forbidden('This action is temporarily switched off by the platform. Please try again later.');
}
async function clinicAdmins(db, clinicId) {
  return (await db.query(`SELECT user_id FROM clinic_memberships WHERE clinic_id=$1 AND role='clinic_admin' AND membership_status='active'`, [clinicId])).rows.map((r) => r.user_id);
}
// Clinic admin submits a payment claim. Amount and duration come from the server, never from the browser.
async function submitPayment(db, user, clinicId, reference) {
  await assertPlatformOpen('subscriptionPaymentsOpen');
  const sub = await ensureSub(db, clinicId);
  if (sub.status === 'suspended' || sub.status === 'cancelled') throw forbidden(MESSAGES[sub.status]);
  const price = await priceFor(db, clinicId);
  const ref = reference.trim();
  try {
    const r = await db.query(`INSERT INTO subscription_payments(clinic_id, amount_paise, duration_days, reference, submitted_by) VALUES($1,$2,$3,$4,$5) RETURNING id, status, amount_paise AS "amountPaise", duration_days AS "durationDays"`,
      [clinicId, price.paise, price.durationDays, ref, user.id]);
    await audit(db, { clinicId, actorId: user.id, action: 'subscription.payment_submitted', resourceType: 'subscription_payment', resourceId: r.rows[0].id });
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw conflict(e.constraint === 'subpay_one_pending' ? 'You already have a payment waiting for verification.' : 'This transaction reference has already been used.');
    throw e;
  }
}
// Owner decision. Everything happens in ONE transaction with row locks, so a payment can never be approved twice.
async function decidePayment(tx, ownerId, paymentId, decision, reason) {
  const p = (await tx.query('SELECT * FROM subscription_payments WHERE id=$1 FOR UPDATE', [paymentId])).rows[0];
  if (!p) throw notFound('Payment not found');
  if (p.status !== 'pending') throw conflict(`This payment was already ${p.status}.`);
  await ensureSub(tx, p.clinic_id); const sub = (await tx.query('SELECT * FROM clinic_subscriptions WHERE clinic_id=$1 FOR UPDATE', [p.clinic_id])).rows[0]; // lock BEFORE reading
  const admins = await clinicAdmins(tx, p.clinic_id); const { notify } = require('./notification.service'); const after = [];
  if (decision === 'reject') {
    if (!reason || reason.trim().length < 3) throw badRequest('Give a reason for rejecting this payment');
    await tx.query(`UPDATE subscription_payments SET status='rejected', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE id=$1`, [paymentId, ownerId, reason.trim()]);
    for (const u of admins) await notify(tx, after, { userId: u, clinicId: p.clinic_id, type: 'subscription_rejected', message: `Your subscription payment was rejected: ${reason.trim()}` });
  } else {
    const now = new Date(), { start, end } = nextPeriod(sub, now, p.duration_days);
    await tx.query(`UPDATE subscription_payments SET status='approved', decided_by=$2, decided_at=now(), period_start=$3, period_end=$4 WHERE id=$1`, [paymentId, ownerId, start, end]);
    await tx.query(`UPDATE clinic_subscriptions SET status='active', current_period_start=$2, current_period_end=$3, suspended_reason=NULL, updated_at=now() WHERE clinic_id=$1 AND status NOT IN ('suspended','cancelled')`, [p.clinic_id, start, end]);
    for (const u of admins) await notify(tx, after, { userId: u, clinicId: p.clinic_id, type: 'subscription_approved', message: `Your subscription is active until ${end.toLocaleDateString('en-IN')}.` });
  }
  await audit(tx, { actorId: ownerId, action: `owner.payment_${decision === 'reject' ? 'rejected' : 'approved'}`, resourceType: 'subscription_payment', resourceId: paymentId, metadata: { clinicId: p.clinic_id, amountPaise: p.amount_paise, reference: p.reference, reason: reason || null } });
  return { id: paymentId, after };
}
// Sends trial / renewal reminders once per day-mark. Safe to run repeatedly (de-duplicated by exact message).
async function sendReminders(db) {
  const p = await settings.get('pricing'); const { notify } = require('./notification.service'); let sent = 0;
  const rows = (await db.query(`SELECT s.clinic_id, s.status, s.trial_started_at, s.trial_ends_at, s.current_period_end FROM clinic_subscriptions s JOIN clinics c ON c.id=s.clinic_id WHERE s.status IN ('trial','active') AND c.status='active'`)).rows;
  for (const s of rows) {
    const now = new Date(); let msg = null;
    if (s.status === 'trial' && new Date(s.trial_ends_at) > now) { const since = Math.floor((now - new Date(s.trial_started_at)) / DAY), left = Math.ceil((new Date(s.trial_ends_at) - now) / DAY); if (p.trialReminderDays.includes(since)) msg = `Your free trial has ${left} day${left === 1 ? '' : 's'} left. Open the Subscription tab to renew.`; }
    if (s.status === 'active' && s.current_period_end && new Date(s.current_period_end) > now) { const left = Math.ceil((new Date(s.current_period_end) - now) / DAY); if (p.renewalReminderDays.includes(left)) msg = `Your subscription ends in ${left} day${left === 1 ? '' : 's'}. Open the Subscription tab to renew.`; }
    if (!msg) continue;
    for (const u of await clinicAdmins(db, s.clinic_id)) {
      const dup = await db.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND notification_type='subscription_reminder' AND message=$2 AND created_at > now() - interval '30 hours'`, [u, msg]);
      if (dup.rowCount) continue; const after = []; await notify(db, after, { userId: u, clinicId: s.clinic_id, type: 'subscription_reminder', message: msg }); for (const f of after) await f(); sent++;
    }
  }
  return sent;
}
module.exports = { effectiveStatus, isOperational, priceFromHistory, nextPeriod, ensureSub, priceFor, statusOf, assertOperational, assertPlatformOpen, clinicAdmins, submitPayment, decidePayment, sendReminders, MESSAGES, DAY };
