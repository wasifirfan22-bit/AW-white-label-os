// Currency tests: seller fee PKR (Wasif 2026-12-18), client billing USD.
// Run: node tests/currency.test.mjs
import assert from 'node:assert/strict';
import { CURRENCIES, COUNTRIES, SEED_YEARLY_FEE_PKR, effectiveYearlyFee, formatMoney, formatPkr, sanePkrFee } from '../src/lib/config.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

check('seed seller fee is Rs 69,900/year PKR (2026-12-18)', () => assert.equal(SEED_YEARLY_FEE_PKR, 69900));
check('USD-era stored 249 never renders as Rs 249 — falls back to seed', () =>
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 249, foundingFeePkr: null }), 69900));
check('any USD-sized stored value <=5000 falls back to seed', () => {
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 5000, foundingFeePkr: null }), 69900);
  assert.equal(sanePkrFee(249), null);
  assert.equal(sanePkrFee(5001), 5001);
});
check('owner PKR fee is respected', () =>
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 85000, foundingFeePkr: null }), 85000));
check('founding PKR fee wins, USD-sized founding ignored', () => {
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 85000, foundingFeePkr: 49900 }), 49900);
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 85000, foundingFeePkr: 199 }), 85000);
});
check('formatPkr renders rupees', () => {
  assert.equal(formatPkr(69900), 'Rs 69,900');
  assert.equal(formatPkr(0), 'Rs 0');
});
check('USD is the only currency', () => {
  assert.deepEqual(CURRENCIES.map((c) => c.code), ['USD']);
  assert.equal(CURRENCIES[0].symbol, '$');
});
check('money always formats in dollars, old non-USD rows fall back to $', () => {
  assert.equal(formatMoney(249, 'USD'), '$249');
  assert.equal(formatMoney(1000, 'GBP'), '$1,000');
  assert.equal(formatMoney(500, 'AED'), '$500');
  assert.equal(formatMoney(1500, 'PKR'), '$1,500');
  assert.equal(formatMoney(99), '$99');
});
check('countries US/UK/UAE first with dial codes', () => {
  assert.deepEqual(COUNTRIES.slice(0, 3).map((c) => c.dial), ['+1', '+44', '+971']);
});

console.log(`\n${passed} tests passed`);
