// Clinic-side money and services:
//  A) the clinic's SUBSCRIPTION to Q-FLOW (paid to the platform owner, verified by the owner)
//  B) PATIENT consultation payments (paid to the clinic, verified by clinic staff)
// These two flows use different tables, different UPI settings and are never added together.
const router = require('express').Router(); const { z } = require('zod');
const { query, withTx } = require('../config/database'); const { authenticate } = require('../middleware/authenticate'); const { requireRole, roleIn } = require('../middleware/authorize');
const validate = require('../middleware/validate'); const wrap = require('../utils/async'); const { params, uuid } = require('../utils/ids');
const { notFound, forbidden, conflict, badRequest } = require('../utils/errors'); const { audit } = require('../services/audit.service'); const { notify } = require('../services/notification.service');
const settings = require('../services/settings.service'); const subs = require('../services/subscription.service'); const tokens = require('../services/token.service');
router.use(authenticate);
const ADMIN = requireRole('clinic_admin'), STAFF = requireRole('clinic_admin', 'receptionist'); const clin = validate(params('clinicId'), 'params');
const ref = z.string().trim().regex(/^[A-Za-z0-9._\/-]{6,40}$/, 'Enter the transaction reference exactly as your UPI app shows it (6–40 letters or numbers)');
const runAfter = async (after) => { for (const f of after) { try { await f(); } catch (_) { /* best effort */ } } };
const staffIds = async (db, clinicId) => (await db.query(`SELECT DISTINCT user_id FROM clinic_memberships WHERE clinic_id=$1 AND role IN ('clinic_admin','receptionist') AND membership_status='active'`, [clinicId])).rows.map((r) => r.user_id);

// ================= A. clinic subscription =================
router.get('/clinics/:clinicId/subscription', clin, ADMIN, wrap(async (req, res) => {
  const id = req.params.clinicId, { sub, status } = await subs.statusOf({ query }, id), price = await subs.priceFor({ query }, id), e = await settings.get('emergency'), pay = await settings.get('payment'), pr = await settings.get('pricing');
  const payments = (await query(`SELECT id, amount_paise AS "amountPaise", currency, duration_days AS "durationDays", reference, status, submitted_at AS "submittedAt", decided_at AS "decidedAt", reject_reason AS "rejectReason", period_start AS "periodStart", period_end AS "periodEnd" FROM subscription_payments WHERE clinic_id=$1 ORDER BY submitted_at DESC LIMIT 30`, [id])).rows;
  const upcoming = (await query(`SELECT price_paise AS "pricePaise", effective_from AS "effectiveFrom" FROM clinic_price_history WHERE clinic_id=$1 AND effective_from > now() ORDER BY effective_from LIMIT 1`, [id])).rows[0] || null;
  res.json({ data: { status, message: subs.MESSAGES[status] || null, trialEndsAt: sub.trial_ends_at, periodEndsAt: sub.current_period_end,
    price: { amountPaise: price.paise, durationDays: price.durationDays, currency: 'INR' }, upcomingPriceChange: upcoming && { amountPaise: upcoming.pricePaise == null ? pr.defaultMonthlyPaise : upcoming.pricePaise, effectiveFrom: upcoming.effectiveFrom },
    payTo: { upiId: pay.upiId, qrImage: pay.qrImage, instructions: pay.instructions, supportInfo: pay.supportInfo, configured: !!(pay.upiId || pay.qrImage) },
    canSubmit: !e.maintenance && e.subscriptionPaymentsOpen && !['suspended', 'cancelled'].includes(status) && status !== 'payment_pending', submissionsPaused: !e.subscriptionPaymentsOpen || e.maintenance, payments } });
}));
router.post('/clinics/:clinicId/subscription/payments', clin, ADMIN, validate(z.object({ reference: ref })), wrap(async (req, res) => {
  const pay = await settings.get('payment'); if (!pay.upiId && !pay.qrImage) throw badRequest('Q-FLOW has not set up its payment details yet. Please contact support.');
  const r = await withTx((tx) => subs.submitPayment(tx, req.user, req.params.clinicId, req.body.reference)); res.status(201).json({ data: r });
}));

// ================= B1. clinic payment settings + services =================
router.get('/clinics/:clinicId/payment-settings', clin, ADMIN, wrap(async (req, res) => {
  const s = (await query('SELECT upi_id AS "upiId", qr_image AS "qrImage", instructions FROM clinic_payment_settings WHERE clinic_id=$1', [req.params.clinicId])).rows[0] || { upiId: null, qrImage: null, instructions: null };
  const c = (await query(`SELECT settings->>'require_payment' AS rp FROM clinics WHERE id=$1`, [req.params.clinicId])).rows[0]; res.json({ data: { ...s, requirePayment: c && c.rp === 'true' } });
}));
router.put('/clinics/:clinicId/payment-settings', clin, ADMIN, validate(z.object({ upiId: settings.SCHEMAS.payment.shape.upiId.optional(), qrImage: settings.SCHEMAS.payment.shape.qrImage.optional(), instructions: z.string().trim().max(500).optional(), requirePayment: z.boolean().optional() }).strict()), wrap(async (req, res) => {
  const id = req.params.clinicId, b = req.body;
  await withTx(async (tx) => {
    await tx.query(`INSERT INTO clinic_payment_settings(clinic_id,upi_id,qr_image,instructions,updated_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT (clinic_id) DO UPDATE SET
      upi_id=CASE WHEN $6 THEN $2 ELSE clinic_payment_settings.upi_id END, qr_image=CASE WHEN $7 THEN $3 ELSE clinic_payment_settings.qr_image END, instructions=CASE WHEN $8 THEN $4 ELSE clinic_payment_settings.instructions END, updated_by=$5, updated_at=now()`,
      [id, b.upiId || null, b.qrImage || null, b.instructions || null, req.user.id, b.upiId !== undefined, b.qrImage !== undefined, b.instructions !== undefined]);
    if (b.requirePayment !== undefined) {
      if (b.requirePayment) {
        const ok = (await tx.query(`SELECT (SELECT upi_id FROM clinic_payment_settings WHERE clinic_id=$1) IS NOT NULL OR (SELECT qr_image FROM clinic_payment_settings WHERE clinic_id=$1) IS NOT NULL AS pay, EXISTS(SELECT 1 FROM consultation_services WHERE clinic_id=$1 AND active) AS svc`, [id])).rows[0];
        if (!ok.pay) throw badRequest('Add your UPI ID or QR first.'); if (!ok.svc) throw badRequest('Add at least one active consultation service first.');
      }
      await tx.query(`UPDATE clinics SET settings = settings || jsonb_build_object('require_payment', $2::boolean), updated_at=now() WHERE id=$1`, [id, b.requirePayment]);
    }
    await audit(tx, { clinicId: id, actorId: req.user.id, action: 'clinic.payment_settings_updated', resourceType: 'clinic', resourceId: id, metadata: { fields: Object.keys(b).filter((k) => k !== 'qrImage'), qrChanged: b.qrImage !== undefined } });
  }); res.json({ data: { ok: true } });
}));
// Patients and staff both read services; patients only see active ones. Fees are always in paise from the database.
router.get('/clinics/:clinicId/services', clin, validate(z.object({ doctorId: uuid.optional() }), 'query'), wrap(async (req, res) => {
  const id = req.params.clinicId, role = await roleIn({ query }, req.user.id, id), c = (await query(`SELECT settings->>'require_payment' AS rp FROM clinics WHERE id=$1 AND status='active'`, [id])).rows[0]; if (!c) throw notFound('Clinic not found');
  const r = await query(`SELECT id, doctor_id AS "doctorId", name, description, fee_paise AS "feePaise", is_followup AS "isFollowup", active FROM consultation_services WHERE clinic_id=$1 AND ($2::boolean OR active) AND ($3::uuid IS NULL OR doctor_id IS NULL OR doctor_id=$3) ORDER BY is_followup, name`, [id, ['clinic_admin', 'receptionist'].includes(role), req.query.doctorId || null]);
  res.json({ data: { requiresPayment: c.rp === 'true', services: r.rows } });
}));
const svcBody = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).optional(), feePaise: z.number().int().min(0).max(10000000), doctorId: uuid.nullable().optional(), isFollowup: z.boolean().optional() });
router.post('/clinics/:clinicId/services', clin, ADMIN, validate(svcBody), wrap(async (req, res) => {
  const id = req.params.clinicId, b = req.body; if (b.doctorId && !(await query('SELECT 1 FROM doctors WHERE id=$1 AND clinic_id=$2', [b.doctorId, id])).rowCount) throw badRequest('Doctor not found in this clinic');
  try { const r = (await query(`INSERT INTO consultation_services(clinic_id,doctor_id,name,description,fee_paise,is_followup) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [id, b.doctorId || null, b.name, b.description || null, b.feePaise, !!b.isFollowup])).rows[0];
    await audit({ query }, { clinicId: id, actorId: req.user.id, action: 'service.created', resourceType: 'service', resourceId: r.id, metadata: { feePaise: b.feePaise } }); res.status(201).json({ data: r });
  } catch (e) { if (e.code === '23505') throw conflict('A service with this name already exists for this doctor.'); throw e; }
}));
router.patch('/clinics/:clinicId/services/:serviceId', validate(params('clinicId', 'serviceId'), 'params'), ADMIN, validate(svcBody.partial().extend({ active: z.boolean().optional() }).strict()), wrap(async (req, res) => {
  const b = req.body, f = (k) => b[k] !== undefined;
  const r = await query(`UPDATE consultation_services SET name=CASE WHEN $3 THEN $4 ELSE name END, description=CASE WHEN $5 THEN $6 ELSE description END, fee_paise=CASE WHEN $7 THEN $8 ELSE fee_paise END, is_followup=CASE WHEN $9 THEN $10 ELSE is_followup END, active=CASE WHEN $11 THEN $12 ELSE active END WHERE id=$1 AND clinic_id=$2 RETURNING id`,
    [req.params.serviceId, req.params.clinicId, f('name'), b.name, f('description'), b.description || null, f('feePaise'), b.feePaise, f('isFollowup'), !!b.isFollowup, f('active'), !!b.active]);
  if (!r.rowCount) throw notFound('Service not found'); // fee changes never touch payments already created: those keep their own copied amount
  await audit({ query }, { clinicId: req.params.clinicId, actorId: req.user.id, action: 'service.updated', resourceType: 'service', resourceId: req.params.serviceId, metadata: { fields: Object.keys(b) } }); res.json({ data: { ok: true } });
}));

// ================= B2. patient consultation payments =================
const PAYINFO = `SELECT p.id, p.clinic_id AS "clinicId", c.name AS "clinicName", p.doctor_id AS "doctorId", d.display_name AS "doctorName", p.service_name AS "serviceName", p.amount_paise AS "amountPaise", p.currency, p.status, p.reference, p.token_id AS "tokenId",
  p.created_at AS "createdAt", p.submitted_at AS "submittedAt", p.decided_at AS "decidedAt", p.reject_reason AS "rejectReason", s.upi_id AS "upiId", s.qr_image AS "qrImage", s.instructions
  FROM consultation_payments p JOIN clinics c ON c.id=p.clinic_id JOIN doctors d ON d.id=p.doctor_id LEFT JOIN clinic_payment_settings s ON s.clinic_id=p.clinic_id`;
router.post('/consultation-payments', validate(z.object({ clinicId: uuid, doctorId: uuid, serviceId: uuid })), wrap(async (req, res) => {
  const b = req.body, user = req.user;
  const out = await withTx(async (tx) => {
    await subs.assertPlatformOpen('tokenRequestsOpen'); await subs.assertOperational(tx, b.clinicId);
    const cl = (await tx.query(`SELECT status, settings->>'require_payment' AS rp FROM clinics WHERE id=$1`, [b.clinicId])).rows[0]; if (!cl || cl.status !== 'active') throw notFound('Clinic not found');
    if (cl.rp !== 'true') throw badRequest('This clinic does not take online payments. Get a token directly.');
    const d = (await tx.query('SELECT id, available FROM doctors WHERE id=$1 AND clinic_id=$2', [b.doctorId, b.clinicId])).rows[0]; if (!d) throw notFound('Doctor not found at this clinic');
    if (!d.available) throw conflict('This doctor is not available right now, so a token cannot be issued. You have not been charged.');
    const prof = (await tx.query('SELECT id FROM patient_profiles WHERE user_id=$1', [user.id])).rows[0]; if (!prof) throw badRequest('Your account has no patient profile');
    if ((await tx.query(`SELECT 1 FROM tokens WHERE patient_profile_id=$1 AND doctor_id=$2 AND status IN ('waiting','serving','missed','post')`, [prof.id, b.doctorId])).rowCount) throw conflict('You already have an active token with this doctor.');
    const s = (await tx.query(`SELECT id, name, fee_paise FROM consultation_services WHERE id=$1 AND clinic_id=$2 AND active AND (doctor_id IS NULL OR doctor_id=$3)`, [b.serviceId, b.clinicId, b.doctorId])).rows[0]; if (!s) throw notFound('Service not available');
    const ps = (await tx.query('SELECT upi_id, qr_image FROM clinic_payment_settings WHERE clinic_id=$1', [b.clinicId])).rows[0]; if (!ps || (!ps.upi_id && !ps.qr_image)) throw conflict('This clinic has not finished setting up payments.');
    try { return (await tx.query(`INSERT INTO consultation_payments(clinic_id,patient_user_id,doctor_id,service_id,service_name,amount_paise) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [b.clinicId, user.id, b.doctorId, s.id, s.name, s.fee_paise])).rows[0]; }
    catch (e) { if (e.code === '23505') throw conflict('You already have an open payment for this doctor. Finish or cancel it first.'); throw e; }
  });
  res.status(201).json({ data: (await query(PAYINFO + ' WHERE p.id=$1', [out.id])).rows[0] });
}));
router.get('/my/consultation-payments', wrap(async (req, res) => { res.json({ data: (await query(PAYINFO + ' WHERE p.patient_user_id=$1 ORDER BY p.created_at DESC LIMIT 50', [req.user.id])).rows }); }));
const mine = validate(params('paymentId'), 'params');
router.post('/consultation-payments/:paymentId/reference', mine, validate(z.object({ reference: ref })), wrap(async (req, res) => {
  const after = []; await withTx(async (tx) => {
    const p = (await tx.query('SELECT * FROM consultation_payments WHERE id=$1 AND patient_user_id=$2 FOR UPDATE', [req.params.paymentId, req.user.id])).rows[0]; if (!p) throw notFound('Payment not found');
    if (p.status !== 'awaiting') throw conflict(`This payment is already ${p.status.replace('_', ' ')}.`);
    await subs.assertPlatformOpen('tokenRequestsOpen'); await subs.assertOperational(tx, p.clinic_id);
    try { await tx.query(`UPDATE consultation_payments SET reference=$2, status='pending', submitted_at=now() WHERE id=$1`, [p.id, req.body.reference]); }
    catch (e) { if (e.code === '23505') throw conflict('This transaction reference was already used. Enter the reference of YOUR payment.'); throw e; }
    for (const u of await staffIds(tx, p.clinic_id)) await notify(tx, after, { userId: u, clinicId: p.clinic_id, type: 'payment_to_verify', message: `A patient submitted a ${p.service_name} payment of ₹${(p.amount_paise / 100).toLocaleString('en-IN')} for verification.` });
  }); await runAfter(after); res.json({ data: { status: 'pending' } });
}));
router.post('/consultation-payments/:paymentId/cancel', mine, wrap(async (req, res) => {
  const r = await query(`UPDATE consultation_payments SET status='cancelled', decided_at=now() WHERE id=$1 AND patient_user_id=$2 AND status IN ('awaiting','pending') RETURNING id`, [req.params.paymentId, req.user.id]);
  if (!r.rowCount) throw conflict('This payment can no longer be cancelled here. Contact the clinic.'); res.json({ data: { status: 'cancelled' } });
}));

// ================= B3. clinic staff verify patient payments =================
router.get('/clinics/:clinicId/consultation-payments', clin, STAFF, validate(z.object({ status: z.enum(['all', 'awaiting', 'pending', 'verified', 'rejected', 'cancelled', 'refund_pending', 'refunded']).default('pending') }), 'query'), wrap(async (req, res) => {
  const r = await query(`SELECT p.id, p.service_name AS "serviceName", p.amount_paise AS "amountPaise", p.status, p.reference, p.token_id AS "tokenId", p.created_at AS "createdAt", p.submitted_at AS "submittedAt", p.reject_reason AS "rejectReason", d.display_name AS "doctorName", pp.display_name AS "patientName"
    FROM consultation_payments p JOIN doctors d ON d.id=p.doctor_id LEFT JOIN patient_profiles pp ON pp.user_id=p.patient_user_id WHERE p.clinic_id=$1 AND ($2='all' OR p.status=$2) ORDER BY p.created_at DESC LIMIT 100`, [req.params.clinicId, req.query.status]);
  res.json({ data: r.rows });
}));
const cpid = validate(params('clinicId', 'paymentId'), 'params');
// Verify = the staff member has checked the money in the CLINIC's own account. The token is then issued by the server.
router.post('/clinics/:clinicId/consultation-payments/:paymentId/verify', cpid, STAFF, wrap(async (req, res) => {
  const after = []; const p = await withTx(async (tx) => {
    const x = (await tx.query('SELECT * FROM consultation_payments WHERE id=$1 AND clinic_id=$2 FOR UPDATE', [req.params.paymentId, req.params.clinicId])).rows[0]; if (!x) throw notFound('Payment not found');
    if (!(x.status === 'pending' || (x.status === 'verified' && !x.token_id))) throw conflict(`This payment is ${x.status.replace('_', ' ')} and cannot be verified.`);
    if (x.status === 'pending') { await tx.query(`UPDATE consultation_payments SET status='verified', decided_by=$2, decided_at=now() WHERE id=$1`, [x.id, req.user.id]);
      await audit(tx, { clinicId: x.clinic_id, actorId: req.user.id, action: 'consultation_payment.verified', resourceType: 'consultation_payment', resourceId: x.id, metadata: { amountPaise: x.amount_paise } }); }
    return x; });
  try {
    const t = await tokens.createToken({ user: { id: p.patient_user_id }, isStaffWalkIn: false, clinicId: p.clinic_id, doctorId: p.doctor_id, idempotencyKey: 'pay' + p.id.replace(/-/g, '') });
    await query('UPDATE consultation_payments SET token_id=$2 WHERE id=$1', [p.id, t.id]); res.json({ data: { status: 'verified', tokenId: t.id } });
  } catch (e) { // payment is real but no token could be issued: say so honestly and route to the refund workflow
    await query(`UPDATE consultation_payments SET status='refund_pending' WHERE id=$1 AND token_id IS NULL`, [p.id]);
    await withTx(async (tx) => { await notify(tx, after, { userId: p.patient_user_id, clinicId: p.clinic_id, type: 'payment_refund_pending', message: 'Your payment was verified but a token could not be issued. The clinic will arrange a refund; it has NOT been refunded yet.' }); }); await runAfter(after);
    throw conflict('Payment verified, but no token could be issued (' + e.message + '). It is now marked Refund Pending.'); }
}));
router.post('/clinics/:clinicId/consultation-payments/:paymentId/reject', cpid, STAFF, validate(z.object({ reason: z.string().trim().min(3).max(200) })), wrap(async (req, res) => {
  const after = []; await withTx(async (tx) => {
    const x = (await tx.query('SELECT * FROM consultation_payments WHERE id=$1 AND clinic_id=$2 FOR UPDATE', [req.params.paymentId, req.params.clinicId])).rows[0]; if (!x) throw notFound('Payment not found'); if (x.status !== 'pending') throw conflict('Only payments waiting for verification can be rejected.');
    await tx.query(`UPDATE consultation_payments SET status='rejected', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE id=$1`, [x.id, req.user.id, req.body.reason]);
    await audit(tx, { clinicId: x.clinic_id, actorId: req.user.id, action: 'consultation_payment.rejected', resourceType: 'consultation_payment', resourceId: x.id, metadata: { reason: req.body.reason } });
    await notify(tx, after, { userId: x.patient_user_id, clinicId: x.clinic_id, type: 'payment_rejected', message: `Your payment could not be verified: ${req.body.reason}` }); }); await runAfter(after); res.json({ data: { status: 'rejected' } });
}));
// Refund bookkeeping only: Q-FLOW never moves money. "refunded" is set by staff AFTER they have actually refunded the patient.
router.post('/clinics/:clinicId/consultation-payments/:paymentId/refund', cpid, STAFF, validate(z.object({ state: z.enum(['refund_pending', 'refunded']) })), wrap(async (req, res) => {
  const from = req.body.state === 'refunded' ? ['refund_pending'] : ['verified', 'cancelled', 'refund_pending'];
  const r = await query(`UPDATE consultation_payments SET status=$3, decided_by=$4, decided_at=now() WHERE id=$1 AND clinic_id=$2 AND status = ANY($5::text[]) AND ($3='refunded' OR token_id IS NULL) RETURNING id`, [req.params.paymentId, req.params.clinicId, req.body.state, req.user.id, from]);
  if (!r.rowCount) throw conflict('This payment cannot move to that refund state.');
  await audit({ query }, { clinicId: req.params.clinicId, actorId: req.user.id, action: 'consultation_payment.' + req.body.state, resourceType: 'consultation_payment', resourceId: req.params.paymentId }); res.json({ data: { status: req.body.state } });
}));
module.exports = router;
