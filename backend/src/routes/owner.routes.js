// Owner Command Centre API. EVERY route below requires a signed-in user whose database row has platform_role='owner'.
// Clinic admins, doctors, receptionists and patients get 403 here, whatever they send.
const router = require('express').Router(); const { z } = require('zod');
const { query, withTx } = require('../config/database'); const { authenticate } = require('../middleware/authenticate'); const requireOwner = require('../middleware/owner');
const validate = require('../middleware/validate'); const wrap = require('../utils/async'); const { params } = require('../utils/ids'); const { page } = require('../utils/pagination');
const { notFound, badRequest, conflict } = require('../utils/errors'); const { audit } = require('../services/audit.service');
const settings = require('../services/settings.service'); const subs = require('../services/subscription.service'); const { notify } = require('../services/notification.service'); const push = require('../services/push.service');
router.use(authenticate, requireOwner);
const confirm = z.literal(true, { errorMap: () => ({ message: 'Please confirm this action' }) });
const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => ((k === 'qrImage' || k === 'logo') && v ? '[image]' : v))); // never put big images in the audit log
const runAfter = async (after) => { for (const f of after) { try { await f(); } catch (_) { /* best effort */ } } };
const inr = (p) => '₹' + (p / 100).toLocaleString('en-IN');

router.get('/me', (req, res) => res.json({ data: { user: req.user, csrfToken: req.session.csrf, push: { enabled: push.enabled() } } }));

// ---------- overview (all numbers come from the database) ----------
router.get('/overview', wrap(async (_req, res) => {
  const rows = (await query(`SELECT s.*, EXISTS(SELECT 1 FROM subscription_payments p WHERE p.clinic_id=s.clinic_id AND p.status='pending') AS pending FROM clinic_subscriptions s JOIN clinics c ON c.id=s.clinic_id`)).rows;
  const counts = { trial: 0, active: 0, payment_pending: 0, expired: 0, suspended: 0, cancelled: 0 }; const now = new Date();
  rows.forEach((s) => { counts[subs.effectiveStatus(s, now, s.pending)]++; });
  const total = (await query('SELECT count(*)::int AS n FROM clinics')).rows[0].n, noSub = total - rows.length; counts.trial += noSub; // clinics without a row are treated as new trials
  const t = (await query(`SELECT (SELECT count(*)::int FROM patient_profiles) AS patients, (SELECT count(*)::int FROM tokens) AS tokens`)).rows[0];
  const pay = (await query(`SELECT status, count(*)::int AS n, COALESCE(sum(amount_paise),0)::bigint AS paise FROM subscription_payments GROUP BY status`)).rows; const by = (s) => pay.find((x) => x.status === s) || { n: 0, paise: 0 };
  const monthly = (await query(`WITH a AS (SELECT amount_paise, decided_at, row_number() OVER (PARTITION BY clinic_id ORDER BY decided_at) AS rn FROM subscription_payments WHERE status='approved')
    SELECT to_char(date_trunc('month', decided_at),'YYYY-MM') AS month, sum(amount_paise)::bigint AS paise, sum(amount_paise) FILTER (WHERE rn=1)::bigint AS "newPaise", sum(amount_paise) FILTER (WHERE rn>1)::bigint AS "renewalPaise"
    FROM a GROUP BY 1 ORDER BY 1 DESC LIMIT 12`)).rows;
  const mrr = (await query(`SELECT COALESCE(round(sum(l.amount_paise * 30.0 / l.duration_days)),0)::bigint AS paise FROM clinic_subscriptions s
    JOIN LATERAL (SELECT amount_paise, duration_days FROM subscription_payments p WHERE p.clinic_id=s.clinic_id AND p.status='approved' ORDER BY decided_at DESC LIMIT 1) l ON true WHERE s.status='active' AND s.current_period_end > now()`)).rows[0].paise;
  const everPaid = (await query(`SELECT count(DISTINCT clinic_id)::int AS n FROM subscription_payments WHERE status='approved'`)).rows[0].n;
  const renewals = (await query(`SELECT c.name, s.clinic_id AS "clinicId", s.current_period_end AS "endsAt" FROM clinic_subscriptions s JOIN clinics c ON c.id=s.clinic_id WHERE s.status='active' AND s.current_period_end BETWEEN now() AND now() + interval '14 days' ORDER BY s.current_period_end LIMIT 20`)).rows;
  const activity = (await query(`SELECT a.action, a.created_at AS "createdAt", u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id WHERE a.action LIKE 'owner.%' OR a.action LIKE 'subscription.%' ORDER BY a.created_at DESC LIMIT 15`)).rows;
  const newest = (await query(`SELECT name, city, state, created_at AS "createdAt" FROM clinics ORDER BY created_at DESC LIMIT 5`)).rows;
  res.json({ data: { clinics: { total, ...counts }, patients: t.patients, tokens: t.tokens,
    payments: { pending: by('pending').n, approved: by('approved').n, rejected: by('rejected').n },
    revenue: { label: 'Approved platform subscription payments only (counted after you verified them yourself; not bank-reconciled)', totalPaise: Number(by('approved').paise), monthly,
      estimatedMrrPaise: Number(mrr), mrrNote: 'Estimate from each active clinic\'s latest approved payment, normalised to 30 days.',
      trialToPaidPercent: total ? Math.round((everPaid / total) * 100) : null, trialToPaidNote: 'Clinics that ever had an approved payment ÷ all clinics.' },
    upcomingRenewals: renewals, recentActivity: activity, newestClinics: newest } });
}));

// ---------- clinics ----------
router.get('/clinics', validate(z.object({ q: z.string().trim().max(60).default(''), status: z.enum(['all', 'trial', 'active', 'payment_pending', 'expired', 'suspended', 'cancelled']).default('all'), state: z.string().trim().max(60).optional() }), 'query'), wrap(async (req, res) => {
  const like = '%' + req.query.q.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = (await query(`SELECT c.id, c.name, c.city, c.state, c.status AS "clinicStatus", c.created_at AS "registeredAt", s.status, s.trial_started_at, s.trial_ends_at, s.current_period_end, s.suspended_reason,
      EXISTS(SELECT 1 FROM subscription_payments p WHERE p.clinic_id=c.id AND p.status='pending') AS pending FROM clinics c LEFT JOIN clinic_subscriptions s ON s.clinic_id=c.id
      WHERE c.name ILIKE $1 AND ($2::text IS NULL OR c.state=$2) ORDER BY c.created_at DESC LIMIT 500`, [like, req.query.state || null])).rows;
  const now = new Date(); let out = rows.map((r) => ({ id: r.id, name: r.name, city: r.city, state: r.state, registeredAt: r.registeredAt, status: subs.effectiveStatus(r.status ? r : null, now, r.pending), trialEndsAt: r.trial_ends_at, periodEndsAt: r.current_period_end }));
  if (req.query.status !== 'all') out = out.filter((c) => c.status === req.query.status); res.json({ data: out });
}));
router.get('/clinics/:clinicId', validate(params('clinicId'), 'params'), wrap(async (req, res) => {
  const id = req.params.clinicId; const c = (await query(`SELECT id,name,slug,address,state,city,district,pin_code AS "pinCode",contact_info AS "contactInfo",status,is_demo AS "isDemo",created_at AS "registeredAt" FROM clinics WHERE id=$1`, [id])).rows[0];
  if (!c) throw notFound('Clinic not found'); const { sub, status } = await subs.statusOf({ query }, id); const price = await subs.priceFor({ query }, id); const g = await settings.get('pricing');
  const history = (await query(`SELECT h.id, h.price_paise AS "pricePaise", h.effective_from AS "effectiveFrom", h.changed_at AS "changedAt", u.full_name AS "changedBy" FROM clinic_price_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.clinic_id=$1 ORDER BY h.changed_at DESC LIMIT 30`, [id])).rows;
  const payments = (await query(`SELECT id, amount_paise AS "amountPaise", duration_days AS "durationDays", reference, status, submitted_at AS "submittedAt", decided_at AS "decidedAt", reject_reason AS "rejectReason", period_start AS "periodStart", period_end AS "periodEnd" FROM subscription_payments WHERE clinic_id=$1 ORDER BY submitted_at DESC LIMIT 50`, [id])).rows;
  const act = (await query(`SELECT (SELECT count(*)::int FROM tokens WHERE clinic_id=$1 AND created_at > now() - interval '7 days') AS "tokens7d", (SELECT count(*)::int FROM doctors WHERE clinic_id=$1) AS doctors, (SELECT count(*)::int FROM clinic_memberships WHERE clinic_id=$1 AND membership_status='active') AS staff`, [id])).rows[0];
  res.json({ data: { clinic: c, subscription: { status, storedStatus: sub.status, trialStartedAt: sub.trial_started_at, trialEndsAt: sub.trial_ends_at, periodStart: sub.current_period_start, periodEnd: sub.current_period_end, suspendedReason: sub.suspended_reason },
    pricing: { applicablePaise: price.paise, source: price.source, globalPaise: g.defaultMonthlyPaise, durationDays: price.durationDays, history }, payments, activity: act } });
}));
const cid = validate(params('clinicId'), 'params');
router.post('/clinics/:clinicId/suspend', cid, validate(z.object({ reason: z.string().trim().min(3).max(200), confirm })), wrap(async (req, res) => {
  await withTx(async (tx) => { const s = await subs.ensureSub(tx, req.params.clinicId); await tx.query(`UPDATE clinic_subscriptions SET status='suspended', suspended_reason=$2, updated_at=now() WHERE clinic_id=$1`, [req.params.clinicId, req.body.reason]);
    await audit(tx, { actorId: req.user.id, action: 'owner.clinic_suspended', resourceType: 'clinic', resourceId: req.params.clinicId, metadata: { previous: s.status, reason: req.body.reason } }); });
  res.json({ data: { ok: true } });
}));
router.post('/clinics/:clinicId/reactivate', cid, validate(z.object({ confirm })), wrap(async (req, res) => {
  await withTx(async (tx) => { const s = await subs.ensureSub(tx, req.params.clinicId), now = new Date();
    const next = s.current_period_end && new Date(s.current_period_end) > now ? 'active' : !s.current_period_end && new Date(s.trial_ends_at) > now ? 'trial' : 'expired';
    await tx.query(`UPDATE clinic_subscriptions SET status=$2, suspended_reason=NULL, updated_at=now() WHERE clinic_id=$1`, [req.params.clinicId, next]);
    await audit(tx, { actorId: req.user.id, action: 'owner.clinic_reactivated', resourceType: 'clinic', resourceId: req.params.clinicId, metadata: { previous: s.status, next } }); });
  res.json({ data: { ok: true } });
}));
const days = z.object({ days: z.number().int().min(1).max(365), confirm });
router.post('/clinics/:clinicId/extend-trial', cid, validate(days), wrap(async (req, res) => {
  await withTx(async (tx) => { const s = await subs.ensureSub(tx, req.params.clinicId), now = new Date(), base = new Date(Math.max(now, new Date(s.trial_ends_at))), end = new Date(base.getTime() + req.body.days * subs.DAY);
    const reopen = s.status === 'expired' || (s.status === 'trial' && now >= new Date(s.trial_ends_at));
    await tx.query(`UPDATE clinic_subscriptions SET trial_ends_at=$2, status=CASE WHEN $3 THEN 'trial' ELSE status END, updated_at=now() WHERE clinic_id=$1`, [req.params.clinicId, end, reopen]);
    await audit(tx, { actorId: req.user.id, action: 'owner.trial_extended', resourceType: 'clinic', resourceId: req.params.clinicId, metadata: { days: req.body.days, previousEnd: s.trial_ends_at, newEnd: end } }); });
  res.json({ data: { ok: true } });
}));
router.post('/clinics/:clinicId/extend-subscription', cid, validate(days), wrap(async (req, res) => {
  await withTx(async (tx) => { const s = await subs.ensureSub(tx, req.params.clinicId); if (['suspended', 'cancelled'].includes(s.status)) throw conflict('Reactivate this clinic first.');
    const { start, end } = subs.nextPeriod(s, new Date(), req.body.days);
    await tx.query(`UPDATE clinic_subscriptions SET status='active', current_period_start=COALESCE(CASE WHEN status='active' THEN current_period_start END, $2), current_period_end=$3, updated_at=now() WHERE clinic_id=$1`, [req.params.clinicId, start, end]);
    await audit(tx, { actorId: req.user.id, action: 'owner.subscription_extended', resourceType: 'clinic', resourceId: req.params.clinicId, metadata: { days: req.body.days, previousEnd: s.current_period_end, newEnd: end } }); });
  res.json({ data: { ok: true } });
}));
// Individual price. monthlyPaise=null returns the clinic to the global price. Default effective date = next renewal (or now if not active).
router.put('/clinics/:clinicId/price', cid, validate(z.object({ monthlyPaise: z.number().int().min(0).max(100000000).nullable(), effectiveFrom: z.string().datetime().optional(), note: z.string().trim().max(200).optional(), confirm })), wrap(async (req, res) => {
  const out = await withTx(async (tx) => { const id = req.params.clinicId, s = await subs.ensureSub(tx, id), now = new Date(), before = await subs.priceFor(tx, id, now), g = await settings.get('pricing');
    const eff = req.body.effectiveFrom ? new Date(req.body.effectiveFrom) : s.status === 'active' && s.current_period_end && new Date(s.current_period_end) > now ? new Date(s.current_period_end) : now;
    await tx.query(`INSERT INTO clinic_price_history(clinic_id, price_paise, effective_from, changed_by, note) VALUES($1,$2,$3,$4,$5)`, [id, req.body.monthlyPaise, eff, req.user.id, req.body.note || null]);
    const newP = req.body.monthlyPaise == null ? g.defaultMonthlyPaise : req.body.monthlyPaise; const after = [];
    if (newP !== before.paise) for (const u of await subs.clinicAdmins(tx, id)) await notify(tx, after, { userId: u, clinicId: id, type: 'price_change', message: `Your subscription price will change to ${inr(newP)} per ${g.subscriptionDays} days from ${eff.toLocaleDateString('en-IN')}.` });
    await audit(tx, { actorId: req.user.id, action: 'owner.price_changed', resourceType: 'clinic', resourceId: id, metadata: { previousPaise: before.paise, previousSource: before.source, newPaise: req.body.monthlyPaise, effectiveFrom: eff } }); return after; });
  await runAfter(out); res.json({ data: { ok: true } });
}));

// ---------- subscription payments ----------
router.get('/payments', validate(z.object({ status: z.enum(['all', 'pending', 'approved', 'rejected']).default('pending') }).merge(page), 'query'), wrap(async (req, res) => {
  const r = await query(`SELECT p.id, p.clinic_id AS "clinicId", c.name AS "clinicName", c.city, p.amount_paise AS "amountPaise", p.currency, p.duration_days AS "durationDays", p.reference, p.status, p.submitted_at AS "submittedAt",
      p.decided_at AS "decidedAt", p.reject_reason AS "rejectReason", p.period_start AS "periodStart", p.period_end AS "periodEnd", u.full_name AS "submittedBy", d.full_name AS "decidedBy"
    FROM subscription_payments p JOIN clinics c ON c.id=p.clinic_id LEFT JOIN users u ON u.id=p.submitted_by LEFT JOIN users d ON d.id=p.decided_by
    WHERE ($1='all' OR p.status=$1) ORDER BY p.submitted_at DESC LIMIT $2 OFFSET $3`, [req.query.status, req.query.limit, req.query.offset]);
  res.json({ data: r.rows });
}));
const pid = validate(params('paymentId'), 'params');
router.post('/payments/:paymentId/approve', pid, validate(z.object({ confirm })), wrap(async (req, res) => {
  const r = await withTx((tx) => subs.decidePayment(tx, req.user.id, req.params.paymentId, 'approve')); await runAfter(r.after); res.json({ data: { id: r.id, status: 'approved' } });
}));
router.post('/payments/:paymentId/reject', pid, validate(z.object({ reason: z.string().trim().min(3).max(200), confirm })), wrap(async (req, res) => {
  const r = await withTx((tx) => subs.decidePayment(tx, req.user.id, req.params.paymentId, 'reject', req.body.reason)); await runAfter(r.after); res.json({ data: { id: r.id, status: 'rejected' } });
}));

// ---------- settings (pricing, payment, branding, features, patient experience, general, emergency) ----------
router.get('/settings', wrap(async (_req, res) => { const s = await settings.all(); const out = {}; for (const g of Object.keys(settings.DEFAULTS)) { const { __version, ...v } = s[g]; out[g] = { value: v, version: __version }; } res.json({ data: out }); }));
const GROUP = z.enum(Object.keys(settings.DEFAULTS)); const SENSITIVE = ['pricing', 'payment', 'emergency'];
router.put('/settings/:group', validate(z.object({ group: GROUP }), 'params'), validate(z.object({ patch: z.record(z.any()), confirm: z.boolean().optional() })), wrap(async (req, res) => {
  const g = req.params.group; if (SENSITIVE.includes(g) && req.body.confirm !== true) throw badRequest('Please confirm this change');
  const r = await withTx(async (tx) => { const x = await settings.update(tx, g, req.body.patch, req.user.id);
    await audit(tx, { actorId: req.user.id, action: g === 'emergency' ? 'owner.emergency_changed' : `owner.settings_${g}`, resourceType: 'settings', metadata: strip({ group: g, version: x.version, previous: x.old, next: x.next }) }); return x; });
  res.json({ data: { version: r.version } });
}));
router.get('/settings/:group/history', validate(z.object({ group: GROUP }), 'params'), wrap(async (req, res) => {
  const r = await query(`SELECT h.id, h.version, h.changed_at AS "changedAt", u.full_name AS "changedBy" FROM platform_settings_history h LEFT JOIN users u ON u.id=h.changed_by WHERE h.grp=$1 ORDER BY h.changed_at DESC LIMIT 30`, [req.params.group]); res.json({ data: r.rows });
}));
// Safe rollback = undo one change by re-applying the values it replaced (itself recorded as a new version).
router.post('/settings/rollback/:historyId', validate(params('historyId'), 'params'), validate(z.object({ confirm })), wrap(async (req, res) => {
  await withTx(async (tx) => { const h = (await tx.query('SELECT * FROM platform_settings_history WHERE id=$1', [req.params.historyId])).rows[0]; if (!h) throw notFound('History entry not found');
    if (!h.old_value) throw badRequest('This is the first saved version; there is nothing earlier to restore.'); const { __version, ...old } = h.old_value;
    const x = await settings.update(tx, h.grp, old, req.user.id); await audit(tx, { actorId: req.user.id, action: 'owner.settings_rollback', resourceType: 'settings', metadata: strip({ group: h.grp, undoneVersion: h.version, newVersion: x.version }) }); });
  res.json({ data: { ok: true } });
}));

// ---------- announcements / broadcast notifications (in-app + phone push) ----------
router.get('/announcements', wrap(async (_req, res) => { res.json({ data: (await query(`SELECT id,title,body,audience,active,created_at AS "createdAt",expires_at AS "expiresAt" FROM platform_announcements ORDER BY created_at DESC LIMIT 50`)).rows }); }));
router.post('/announcements', validate(z.object({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(1000), audience: z.enum(['all', 'clinics', 'patients']), expiresAt: z.string().datetime().optional(), confirm })), wrap(async (req, res) => {
  const { title, body, audience } = req.body; let ids = [];
  const a = await withTx(async (tx) => {
    const r = (await tx.query(`INSERT INTO platform_announcements(title,body,audience,created_by,expires_at) VALUES($1,$2,$3,$4,$5) RETURNING id`, [title, body, audience, req.user.id, req.body.expiresAt || null])).rows[0];
    const n = await tx.query(`INSERT INTO notifications(user_id, notification_type, message, status, delivery_provider) SELECT u.id, 'announcement', $1, 'sent', 'in_app' FROM users u
      WHERE u.account_status='active' AND u.platform_role IS NULL AND (($2 IN ('all','clinics') AND EXISTS (SELECT 1 FROM clinic_memberships m WHERE m.user_id=u.id AND m.membership_status='active'))
      OR ($2 IN ('all','patients') AND EXISTS (SELECT 1 FROM patient_profiles p WHERE p.user_id=u.id))) RETURNING user_id`, [`${title}: ${body}`.slice(0, 400), audience]);
    ids = n.rows.map((x) => x.user_id);
    await audit(tx, { actorId: req.user.id, action: 'owner.announcement_sent', resourceType: 'announcement', resourceId: r.id, metadata: { audience, title, recipients: ids.length } }); return r; });
  if (push.enabled()) (async () => { for (let i = 0; i < Math.min(ids.length, 20000); i += 50) await Promise.all(ids.slice(i, i + 50).map((u) => push.sendToUser(u, { title, body }).catch(() => {}))); })();
  res.status(201).json({ data: { id: a.id, recipients: ids.length, pushEnabled: push.enabled() } });
}));
router.patch('/announcements/:announcementId', validate(params('announcementId'), 'params'), validate(z.object({ active: z.boolean() })), wrap(async (req, res) => {
  const r = await query('UPDATE platform_announcements SET active=$2 WHERE id=$1 RETURNING id', [req.params.announcementId, req.body.active]); if (!r.rowCount) throw notFound();
  await audit({ query }, { actorId: req.user.id, action: 'owner.announcement_toggled', resourceType: 'announcement', resourceId: req.params.announcementId, metadata: { active: req.body.active } }); res.json({ data: { ok: true } });
}));

// ---------- user accounts: find an account and set a new password (no email service needed) ----------
router.get('/users', validate(z.object({ q: z.string().trim().min(2).max(80) }), 'query'), wrap(async (req, res) => {
  const like = '%' + req.query.q.toLowerCase().replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const r = await query(`SELECT u.id, u.email, u.full_name AS "fullName", u.platform_role AS "platformRole", u.account_status AS "accountStatus", u.created_at AS "createdAt",
      COALESCE((SELECT string_agg(c.name || ' (' || m.role || ')', ', ') FROM clinic_memberships m JOIN clinics c ON c.id=m.clinic_id WHERE m.user_id=u.id), '') AS clinics
    FROM users u WHERE lower(u.email) LIKE $1 OR lower(u.full_name) LIKE $1 ORDER BY u.created_at DESC LIMIT 20`, [like]);
  res.json({ data: r.rows });
}));
router.post('/users/:userId/reset-password', validate(params('userId'), 'params'), validate(z.object({ newPassword: z.string().min(10, 'Use at least 10 characters').max(128), confirm })), wrap(async (req, res) => {
  const { hash } = require('../services/auth.service');
  const h = await hash(req.body.newPassword);
  await withTx(async (tx) => {
    const u = (await tx.query('SELECT id, email, platform_role FROM users WHERE id=$1 FOR UPDATE', [req.params.userId])).rows[0];
    if (!u) throw notFound('Account not found');
    if (u.platform_role === 'owner') throw badRequest('Owner accounts cannot be changed here');
    await tx.query(`UPDATE users SET password_hash=$2, updated_at=now() WHERE id=$1`, [u.id, h]);
    await tx.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.id]); // signs them out everywhere
    await audit(tx, { actorId: req.user.id, action: 'owner.user_password_reset', resourceType: 'user', resourceId: u.id, metadata: { email: u.email } }); // the password itself is never logged
  });
  res.json({ data: { ok: true } });
}));

// ---------- audit log (read-only; there is no edit or delete route anywhere) ----------
router.get('/audit', validate(page, 'query'), wrap(async (req, res) => {
  const r = await query(`SELECT a.id, a.action, a.resource_type AS "resourceType", a.resource_id AS "resourceId", a.metadata, a.created_at AS "createdAt", u.full_name AS actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
    WHERE a.action LIKE 'owner.%' OR a.action LIKE 'subscription.%' ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`, [req.query.limit, req.query.offset]); res.json({ data: r.rows });
}));
module.exports = router;
