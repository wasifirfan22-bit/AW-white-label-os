// Regression 2026-12-16: deployed gemini-proxy crashed 500
// "Cannot read properties of null (reading 'kind')" on demo anon path.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const fn = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
const m = fn.match(/function normalizeSellerResolution[\s\S]*?\n}\n/);
assert.ok(m, 'normalizeSellerResolution exists');
const normalize = eval(`(${m[0].replace('function normalizeSellerResolution', 'function')})`);
assert.deepEqual(normalize(null), { kind: 'none' });
assert.deepEqual(normalize(undefined), { kind: 'none' });
assert.deepEqual(normalize({}), { kind: 'none' });
assert.deepEqual(normalize({ kind: 'bogus' }), { kind: 'none' });
assert.deepEqual(normalize({ kind: 'key' }), { kind: 'none' });
assert.deepEqual(normalize({ kind: 'key', key: 'AQ.x' }), { kind: 'key', key: 'AQ.x' });
assert.deepEqual(normalize({ kind: 'failed' }), { kind: 'failed' });
assert.deepEqual(normalize({ kind: 'expired' }), { kind: 'expired' });
assert.match(fn, /normalizeSellerResolution\(\s*await resolveSellerGeminiKey\(authorization\)/);
console.log('gemini-proxy-null-kind: pass');
