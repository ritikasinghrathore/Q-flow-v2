// Central, database-backed platform configuration. Nothing (price, trial length, colours...) is hardcoded elsewhere.
const { z } = require('zod'); const { query, withTx } = require('../config/database');
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #E9BBA7');
const img = z.string().max(260000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Image must be PNG, JPEG or WebP').refine((s) => Buffer.from(s.split(',')[1] || '', 'base64').length <= 150 * 1024, 'Image must be 150 KB or smaller').or(z.literal(''));
const text = (n) => z.string().trim().max(n);
const https = z.string().trim().max(300).refine((u) => u === '' || /^https:\/\/[^\s]+$/.test(u), 'Must start with https://');
const NAVP = ['home', 'family', 'alerts', 'profile'], NAVS = ['queue', 'insights', 'admin', 'account'];
const navBlock = (keys) => z.object({ labels: z.record(z.enum(keys), text(20).min(1)).partial(), order: z.array(z.enum(keys)).max(keys.length) }).partial();

const DEFAULTS = {
  pricing: { defaultMonthlyPaise: 49900, subscriptionDays: 30, trialDays: 30, trialReminderDays: [15, 25, 29], renewalReminderDays: [7, 3, 1], autoRenew: false },
  payment: { upiId: '', qrImage: '', instructions: '', supportInfo: '' },
  branding: { platformName: 'Q-FLOW', tagline: 'Your clinic journey, in sync.', logo: '', buttonRadius: 14, cardRadius: 20, mode: 'light',
    colors: { primary: '#E9BBA7', secondary: '#F7E5DF', accent: '#F5D5C5', background: '#FFF9F6', card: '#FFFFFF', text: '#674B46', text2: '#8A6F67', button: '#E9BBA7', buttonText: '#674B46', border: '#F0E2DC' } },
  features: { family: true, insights: true, nav: { patient: { labels: { home: 'Home', family: 'Family', alerts: 'Alerts', profile: 'Account' }, order: NAVP }, staff: { labels: { queue: 'Queue', insights: 'Insights', admin: 'Admin', account: 'Account' }, order: NAVS } } },
  patient_experience: { welcomeMessage: '', helpText: '', supportContact: '', instructions: '', registrationOpen: true },
  general: { supportEmail: '', supportPhone: '', termsUrl: '', privacyUrl: '' },
  emergency: { maintenance: false, maintenanceMessage: '', registrationsOpen: true, subscriptionPaymentsOpen: true, tokenRequestsOpen: true },
};
const SCHEMAS = { // every field optional on update; unknown fields rejected (no arbitrary CSS/JS can be stored)
  pricing: z.object({ defaultMonthlyPaise: z.number().int().min(0).max(100000000), subscriptionDays: z.number().int().min(1).max(3660), trialDays: z.number().int().min(0).max(365),
    trialReminderDays: z.array(z.number().int().min(0).max(365)).max(6), renewalReminderDays: z.array(z.number().int().min(0).max(365)).max(6), autoRenew: z.literal(false) }),
  payment: z.object({ upiId: z.string().trim().regex(/^([A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,32})?$/, 'Enter a valid UPI ID like name@bank'), qrImage: img, instructions: text(500), supportInfo: text(300) }),
  branding: z.object({ platformName: text(40).min(1), tagline: text(120), logo: img, buttonRadius: z.number().int().min(0).max(32), cardRadius: z.number().int().min(0).max(32), mode: z.enum(['light', 'dark']),
    colors: z.object(Object.fromEntries(Object.keys(DEFAULTS.branding.colors).map((k) => [k, hex]))).partial().strict() }),
  features: z.object({ family: z.boolean(), insights: z.boolean(), nav: z.object({ patient: navBlock(NAVP).strict(), staff: navBlock(NAVS).strict() }).partial().strict() }),
  patient_experience: z.object({ welcomeMessage: text(300), helpText: text(500), supportContact: text(200), instructions: text(500), registrationOpen: z.boolean() }),
  general: z.object({ supportEmail: z.string().trim().max(120).refine((e) => e === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e), 'Invalid email'), supportPhone: text(30), termsUrl: https, privacyUrl: https }),
  emergency: z.object({ maintenance: z.boolean(), maintenanceMessage: text(300), registrationsOpen: z.boolean(), subscriptionPaymentsOpen: z.boolean(), tokenRequestsOpen: z.boolean() }),
};
const merge = (a, b) => { const o = { ...a }; for (const k of Object.keys(b || {})) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k]; return o; };
let cache = null, cacheAt = 0; const TTL = 15000;
async function all() {
  if (cache && Date.now() - cacheAt < TTL) return cache;
  const rows = (await query('SELECT grp, value, version FROM platform_settings')).rows; const out = {};
  for (const g of Object.keys(DEFAULTS)) { const r = rows.find((x) => x.grp === g); out[g] = merge(DEFAULTS[g], r ? r.value : {}); out[g].__version = r ? r.version : 0; }
  cache = out; cacheAt = Date.now(); return out;
}
const get = async (g) => { const { __version, ...v } = (await all())[g]; return v; };
const clear = () => { cache = null; };
// Validates a partial update, stores the merged value, records history. Returns {old, next, version}. `db` is a transaction client.
async function update(db, group, patch, userId) {
  if (!SCHEMAS[group]) throw Object.assign(new Error('Unknown settings group'), { status: 404 });
  const clean = SCHEMAS[group].partial().parse(patch);
  const cur = (await db.query('SELECT value, version FROM platform_settings WHERE grp=$1 FOR UPDATE', [group])).rows[0];
  const old = merge(DEFAULTS[group], cur ? cur.value : {}), next = merge(old, clean), version = (cur ? cur.version : 0) + 1;
  await db.query(`INSERT INTO platform_settings(grp,value,version,updated_by,updated_at) VALUES($1,$2,$3,$4,now()) ON CONFLICT (grp) DO UPDATE SET value=$2, version=$3, updated_by=$4, updated_at=now()`, [group, next, version, userId]);
  await db.query('INSERT INTO platform_settings_history(grp,version,old_value,new_value,changed_by) VALUES($1,$2,$3,$4,$5)', [group, version, old, next, userId]);
  clear(); return { old, next, version };
}
// Safe subset for the public app (no payment details, no prices).
async function publicConfig() {
  const s = await all(); const b = s.branding;
  return { branding: { platformName: b.platformName, tagline: b.tagline, logo: b.logo, colors: b.colors, buttonRadius: b.buttonRadius, cardRadius: b.cardRadius, mode: b.mode },
    features: { family: s.features.family, insights: s.features.insights, nav: s.features.nav }, patientExperience: s.patient_experience,
    general: s.general, status: { maintenance: s.emergency.maintenance, message: s.emergency.maintenanceMessage, registrationsOpen: s.emergency.registrationsOpen && s.patient_experience.registrationOpen, tokenRequestsOpen: s.emergency.tokenRequestsOpen } };
}
module.exports = { DEFAULTS, SCHEMAS, all, get, update, clear, publicConfig, merge, withTx };
