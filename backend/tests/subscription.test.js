// Pure-rule tests: no database or network needed. Run: node --test tests/subscription.test.js
const test = require('node:test'); const assert = require('node:assert');
const Module = require('module'); const orig = Module._load; // the pure rules do not need zod/pg, so load them with light stubs
Module._load = function (req, ...a) { if (['zod', '../config/database', './settings.service', './audit.service'].includes(req)) return new Proxy(function () {}, { get: () => () => ({}) }); return orig.call(this, req, ...a); };
const { effectiveStatus, isOperational, priceFromHistory, nextPeriod } = require('../src/services/subscription.service'); Module._load = orig;
const d = (s) => new Date(s), now = d('2026-06-15T00:00:00Z');
test('trial is operational until it ends, then expired', () => {
  const sub = { status: 'trial', trial_ends_at: '2026-06-20T00:00:00Z' };
  assert.equal(effectiveStatus(sub, now), 'trial'); assert.equal(effectiveStatus(sub, d('2026-06-21T00:00:00Z')), 'expired');
});
test('active subscription expires at period end; pending payment alone never activates', () => {
  const sub = { status: 'active', current_period_end: '2026-06-10T00:00:00Z' };
  assert.equal(effectiveStatus(sub, now), 'expired'); assert.equal(effectiveStatus(sub, now, true), 'payment_pending');
  assert.equal(isOperational(effectiveStatus(sub, now, true)), false);
});
test('suspended stays suspended even if dates are valid', () => {
  assert.equal(effectiveStatus({ status: 'suspended', trial_ends_at: '2030-01-01' }, now), 'suspended');
});
test('clinic price overrides global; removal returns to global; future price waits for its date', () => {
  const rows = [{ price_paise: 99900, effective_from: '2026-01-01', changed_at: '2026-01-01' }];
  assert.deepEqual(priceFromHistory([], 49900, now), { paise: 49900, source: 'global' });
  assert.deepEqual(priceFromHistory(rows, 49900, now), { paise: 99900, source: 'clinic' });
  rows.push({ price_paise: 29900, effective_from: '2026-07-01', changed_at: '2026-06-01' });
  assert.equal(priceFromHistory(rows, 49900, now).paise, 99900, 'future price not applied yet');
  assert.equal(priceFromHistory(rows, 49900, d('2026-07-02')).paise, 29900);
  rows.push({ price_paise: null, effective_from: '2026-08-01', changed_at: '2026-06-02' });
  assert.deepEqual(priceFromHistory(rows, 49900, d('2026-08-02')), { paise: 49900, source: 'global' });
});
test('renewal extends from the old end date; expired starts now', () => {
  const active = { status: 'active', current_period_end: '2026-06-25T00:00:00Z' };
  assert.equal(nextPeriod(active, now, 30).start.toISOString(), '2026-06-25T00:00:00.000Z');
  assert.equal(nextPeriod({ status: 'expired' }, now, 30).start.toISOString(), now.toISOString());
  assert.equal(nextPeriod(active, now, 30).end.toISOString(), '2026-07-25T00:00:00.000Z');
});
