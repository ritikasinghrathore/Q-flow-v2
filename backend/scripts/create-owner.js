
// Creates the platform owner account. There is NO public owner registration.
// Usage (run once, on your own computer or in the Render shell):
//   OWNER_EMAIL=you@example.com OWNER_PASSWORD='a-long-password' OWNER_NAME='Your Name' npm run create-owner
// To make an EXISTING account the owner: add PROMOTE=true. The password is never printed or stored in plain text.
const { pool } = require('../src/config/database'); const auth = require('../src/services/auth.service');
const { OWNER_EMAIL: email, OWNER_PASSWORD: pw, OWNER_NAME: name = 'Platform Owner', PROMOTE } = process.env;
(async () => {
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Set OWNER_EMAIL to a valid email');
  if (!pw || pw.length < 12) throw new Error('OWNER_PASSWORD must be at least 12 characters');
  const e = email.trim().toLowerCase(), ex = (await pool.query('SELECT id, platform_role FROM users WHERE email=$1', [e])).rows[0];
  if (ex && ex.platform_role === 'owner' && PROMOTE !== 'true') throw new Error('That account is already an owner. To set a NEW password for it, also set PROMOTE=true.');
  if (ex && PROMOTE !== 'true') throw new Error('That email already has an account. Set PROMOTE=true to make it the owner (its password will be replaced).');
  const h = await auth.hash(pw);
  if (ex) await pool.query(`UPDATE users SET platform_role='owner', password_hash=$2, updated_at=now() WHERE id=$1`, [ex.id, h]);
  else await pool.query(`INSERT INTO users(email,password_hash,full_name,platform_role) VALUES($1,$2,$3,'owner')`, [e, h, name.slice(0, 80)]);
  await pool.query(`INSERT INTO audit_logs(action,resource_type,metadata) VALUES('owner.account_provisioned','user',$1)`, [{ email: e }]);
  console.log('Owner account ready. Log in at your site with #owner in the address.');
})().catch((x) => { console.error('Failed:', x.message); process.exitCode = 1; }).finally(() => pool.end());
