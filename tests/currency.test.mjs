// Worldwide currency + yearly-fee guard tests.
// Run: node tests/currency.test.mjs
import assert from 'node:assert/strict';
import { CURRENCIES, COUNTRIES, SEED_YEARLY_FEE_USD, effectiveYearlyFee, formatMoney } from '../src/lib/config.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

check('seed fee is $249/year', () => assert.equal(SEED_YEARLY_FEE_USD, 249));
check('old PKR fee 69900 falls back to seed, never $69,900', () =>
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 69900, foundingFeePkr: null }), 249));
check('old test fee 10000 falls back to seed', () =>
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 10000, foundingFeePkr: null }), 249));
check('owner USD fee is respected', () =>
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 399, foundingFeePkr: null }), 399));
check('founding USD fee wins, insane founding ignored', () => {
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 399, foundingFeePkr: 199 }), 199);
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 399, foundingFeePkr: 49900 }), 399);
});
check('required currencies present, USD first', () => {
  const codes = CURRENCIES.map((c) => c.code);
  assert.equal(codes[0], 'USD');
  for (const c of ['GBP', 'EUR', 'AED', 'SAR', 'QAR', 'KWD', 'PKR', 'INR', 'CAD', 'AUD']) assert.ok(codes.includes(c), c);
});
check('money formats with symbol', () => {
  assert.equal(formatMoney(249, 'USD'), '$249');
  assert.equal(formatMoney(1000, 'GBP'), '£1,000');
  assert.equal(formatMoney(500, 'AED'), 'AED 500');
  assert.equal(formatMoney(1500, 'PKR'), 'Rs. 1,500');
});
check('countries US/UK/UAE first with dial codes', () => {
  assert.deepEqual(COUNTRIES.slice(0, 3).map((c) => c.dial), ['+1', '+44', '+971']);
});

console.log(`\n${passed} tests passed`);
