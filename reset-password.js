// Sets a NEW password for an existing normal (clinic/patient) account. Does not touch owner accounts.
// Usage (Render Build Command): ... && npm run reset-password   with env RESET_EMAIL and RESET_PASSWORD
const { pool } = require('../src/config/database'); const auth = require('../src/services/auth.service');
const { RESET_EMAIL: email, RESET_PASSWORD: pw } = process.env;
(async () => {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set RESET_EMAIL to a valid email');
  if (!pw || pw.length < 10) throw new Error('RESET_PASSWORD must be at least 10 characters');
  const e = email.trim().toLowerCase();
  const u = (await pool.query('SELECT id, platform_role FROM users WHERE email=$1', [e])).rows[0];
  if (!u) throw new Error('No account found with that email. Check the spelling (the email you used to register).');
  if (u.platform_role === 'owner') throw new Error('That is the owner account. Use create-owner with PROMOTE=true for it.');
  await pool.query(`UPDATE users SET password_hash=$2, account_status='active', updated_at=now() WHERE id=$1`, [u.id, await auth.hash(pw)]);
  await pool.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
  await pool.query(`INSERT INTO audit_logs(action,resource_type,metadata) VALUES('user.password_reset_by_admin','user',$1)`, [{ email: e }]);
  console.log('Password reset done. You can now log in with the new password.');
})().catch((x) => { console.error('Failed:', x.message); process.exitCode = 1; }).finally(() => pool.end());
