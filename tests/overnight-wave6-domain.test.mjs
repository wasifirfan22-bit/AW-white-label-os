// Overnight Wave 6 batch 3: server-side domain verification.
// domain-verify Edge Function (JWT identity, saved domain only, exact
// TXT match -> service-role domain_status='verified'), delta17c
// last-checked timestamp, Settings wiring with honest browser fallback.
// Pure helpers are extracted from the actual Edge Function source and
// evaluated; the rest is static source checks in the existing style.
// Run: node tests/overnight-wave6-domain.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  parseServerDomainCheck,
  serverDomainCheckLabel,
} from '../src/lib/domainVerify.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const fnSrc = read('supabase/functions/domain-verify/index.ts');
const clientSrc = read('src/lib/domainVerifyClient.ts');
const dashSrc = read('src/views/Dashboard.tsx');
const deltaSrc = read('supabase/delta17c_domain.sql');
const readmeSrc = read('supabase/functions/README.md');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

function extract(src, startMarker, endMarker, returnExpr) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker);
  assert.ok(start !== -1 && end > start, `markers present: ${startMarker}`);
  return new Function(`${src.slice(start, end)}\nreturn ${returnExpr};`)();
}

const pure = extract(
  fnSrc,
  '// --- domain verification (pure helpers; tests extract this) ---',
  '// --- end domain verification ---',
  '{ DOH_ENDPOINTS, MIN_CHECK_INTERVAL_MS, normalizeDomainValue, expectedTxtValue, dohUrlsForHost, parseTxtAnswers, txtValuesMatch, classifyDohAnswer, minIntervalDecision, clientIp, checkRateLimit, payloadTooLarge, MAX_BODY_BYTES }',
);

const SELLER = '11111111-1111-4111-8111-111111111111';

// ---------- pure: domain validation mirrors the client ----------
check('server normalize: strips scheme/www/path, rejects IP/localhost/junk', () => {
  assert.deepEqual(pure.normalizeDomainValue('https://www.Example.com/x?y=1'), { ok: true, domain: 'example.com' });
  assert.deepEqual(pure.normalizeDomainValue('portal.example.co.uk.'), { ok: true, domain: 'portal.example.co.uk' });
  for (const bad of ['192.168.1.1', '[::1]', 'localhost', 'app.localhost', 'my domain.com',
    'example', 'exa_mple.com', 'example.com:8080', 'user@example.com', '', null, 42]) {
    assert.equal(pure.normalizeDomainValue(bad).ok, false, String(bad));
  }
  assert.equal(pure.expectedTxtValue(SELLER), `aw-verify=${SELLER}`);
  assert.equal(pure.expectedTxtValue(''), '');
});

// ---------- pure: fixed DoH endpoints, no SSRF surface ----------
check('DoH URLs: fixed endpoints only, host is encoded query data', () => {
  assert.deepEqual(pure.DOH_ENDPOINTS, [
    'https://dns.google/resolve',
    'https://cloudflare-dns.com/dns-query',
  ]);
  const urls = pure.dohUrlsForHost('_aw-verify.example.com');
  assert.equal(urls[0], 'https://dns.google/resolve?name=_aw-verify.example.com&type=TXT');
  assert.equal(urls[1], 'https://cloudflare-dns.com/dns-query?name=_aw-verify.example.com&type=TXT');
  // Even a hostile host string cannot change the authority.
  for (const u of pure.dohUrlsForHost('evil.com@attacker.example/x?y')) {
    const parsed = new URL(u);
    assert.ok(['dns.google', 'cloudflare-dns.com'].includes(parsed.hostname), u);
    assert.equal(parsed.protocol, 'https:');
  }
});

// ---------- pure: TXT parse + exact match + classification ----------
check('classify: exact match found; NXDOMAIN/wrong/empty not_found; SERVFAIL error', () => {
  const expected = `aw-verify=${SELLER}`;
  const found = pure.classifyDohAnswer(
    { Status: 0, Answer: [{ type: 16, data: `"aw-verify=${SELLER}"` }] }, expected);
  assert.equal(found.state, 'found');
  const chunked = pure.classifyDohAnswer(
    { Status: 0, Answer: [{ type: 16, data: '"aw-verify=11111111-1111-4111-8111-" "111111111111"' }] }, expected);
  assert.equal(chunked.state, 'found');
  assert.equal(pure.classifyDohAnswer({ Status: 3 }, expected).state, 'not_found');
  assert.equal(pure.classifyDohAnswer({ Status: 0 }, expected).state, 'not_found');
  const wrong = pure.classifyDohAnswer(
    { Status: 0, Answer: [{ type: 16, data: '"aw-verify=someone-else"' }] }, expected);
  assert.equal(wrong.state, 'not_found');
  assert.deepEqual(wrong.foundValues, ['aw-verify=someone-else']);
  // Case-sensitive: a differently-cased token never verifies.
  assert.equal(pure.classifyDohAnswer(
    { Status: 0, Answer: [{ type: 16, data: `"AW-VERIFY=${SELLER}"` }] }, expected).state, 'not_found');
  assert.equal(pure.classifyDohAnswer({ Status: 2 }, expected).state, 'error');
  assert.equal(pure.classifyDohAnswer(null, expected).state, 'not_found');
  assert.deepEqual(pure.parseTxtAnswers({ Answer: [{ type: 5, data: 'x.example.' }] }), []);
  assert.equal(pure.txtValuesMatch([expected], ''), false);
});

// ---------- pure: rate guards ----------
check('min interval: recent check blocked with retry-after, old/missing allowed', () => {
  const now = Date.parse('2026-12-13T12:00:00Z');
  assert.equal(pure.MIN_CHECK_INTERVAL_MS, 30_000);
  assert.deepEqual(pure.minIntervalDecision(null, now), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(pure.minIntervalDecision('not-a-date', now), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(pure.minIntervalDecision('2026-12-13T11:59:00Z', now), { allowed: true, retryAfterSeconds: 0 });
  const blocked = pure.minIntervalDecision('2026-12-13T11:59:50Z', now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 20);
});

check('in-memory IP limit + body cap behave like the other functions', () => {
  const store = new Map();
  const now = 1_000_000;
  for (let i = 0; i < 20; i += 1) assert.equal(pure.checkRateLimit(store, '1.2.3.4', now).allowed, true);
  const over = pure.checkRateLimit(store, '1.2.3.4', now);
  assert.equal(over.allowed, false);
  assert.ok(over.retryAfterSeconds >= 1);
  assert.equal(pure.checkRateLimit(store, '5.6.7.8', now).allowed, true);
  assert.equal(pure.payloadTooLarge(String(pure.MAX_BODY_BYTES + 1), null), true);
  assert.equal(pure.payloadTooLarge(null, 10), false);
  const headers = new Map([['x-forwarded-for', '1.2.3.4:5678, 9.9.9.9']]);
  assert.equal(pure.clientIp({ get: (k) => headers.get(k) ?? null }), '1.2.3.4');
});

// ---------- pure: client reply parsing never fakes Verified ----------
check('parseServerDomainCheck: verified only with server domainStatus verified', () => {
  const ok = parseServerDomainCheck({
    state: 'verified', domain: 'example.com', host: '_aw-verify.example.com',
    domainStatus: 'verified', detail: 'done', checkedAt: '2026-12-13T12:00:00Z',
  });
  assert.equal(ok.domainStatus, 'verified');
  assert.match(serverDomainCheckLabel(ok), /^Verified/);
  // Spoofed/inconsistent shapes are rejected outright.
  assert.equal(parseServerDomainCheck({ state: 'verified', domainStatus: 'pending' }), null);
  assert.equal(parseServerDomainCheck({ state: 'not_found', domainStatus: 'verified' }), null);
  assert.equal(parseServerDomainCheck({ state: 'live', domainStatus: 'verified' }), null);
  assert.equal(parseServerDomainCheck(null), null);
  assert.equal(parseServerDomainCheck('verified'), null);
  const nf = parseServerDomainCheck({ state: 'not_found', domainStatus: 'pending' });
  assert.match(serverDomainCheckLabel(nf), /Pending/);
  assert.match(nf.detail, /stays Pending/);
});

// ---------- static: identity + target come from JWT + saved row ----------
check('function: JWT identity, saved domain only, body seller/domain ignored', () => {
  assert.ok(fnSrc.includes('/auth/v1/user'), 'resolves JWT to a real user');
  assert.ok(fnSrc.includes("user.role === 'anon'"), 'anon key rejected');
  assert.ok(fnSrc.includes('sellers?select=id,expires_at&user_id=eq.'), 'seller from JWT uid');
  assert.ok(fnSrc.includes('status=eq.active'), 'active seller only');
  assert.ok(fnSrc.includes('seller_branding?select=custom_domain,domain_status'), 'saved domain read');
  // No body field is ever read for identity or target.
  assert.ok(!/body\.(seller|sellerId|seller_id|domain|customDomain|custom_domain|user)/.test(fnSrc));
  assert.ok(fnSrc.includes('Any seller_id / domain in the request body is'));
  assert.ok(!fnSrc.includes('console.log'), 'no logging of headers/tokens');
});

// ---------- static: verified write only after exact match ----------
check('function: service-role verified write guarded, after the DNS match', () => {
  const lookupAt = fnSrc.indexOf('await lookupTxt(host, expected)');
  const notFoundAt = fnSrc.indexOf("lookup.state === 'not_found'");
  const writeAt = fnSrc.indexOf("domain_status: 'verified'");
  assert.ok(lookupAt !== -1 && notFoundAt > lookupAt && writeAt > notFoundAt,
    'match check precedes the verified write');
  assert.equal(fnSrc.split("domain_status: 'verified'").length - 1, 1, 'exactly one verified write');
  assert.ok(fnSrc.includes('custom_domain=eq.${encodeURIComponent(savedDomainRaw)}'),
    'write guarded on the exact saved domain (mid-check change cannot inherit)');
  assert.ok(fnSrc.includes("code: 'domain_changed'"), 'mid-check change is a 409, nothing written');
  assert.ok(fnSrc.includes('SUPABASE_SERVICE_ROLE_KEY'), 'service role server-side only');
  assert.ok(fnSrc.includes("state: 'already_verified'"), 'already-verified short-circuit');
  assert.ok(fnSrc.includes('minIntervalDecision('), 'durable interval guard wired');
  assert.ok(fnSrc.includes('domain_last_checked_at'), 'delta17c timestamp used');
  assert.ok(fnSrc.includes('hasCheckedAtColumn = false'), 'works before delta17c runs');
  // No caller-supplied URL is fetched: every fetch target is the fixed
  // DoH list, the Supabase auth endpoint, or the REST helper.
  assert.ok(!/fetch\(\s*(body|req\.|url\s*[,)])/.test(fnSrc.replace('fetch(url, {', 'fetch(DOH, {')));
});

// ---------- static: client wrapper + Settings wiring ----------
check('client: no seller/domain in body; fallback only when not deployed', () => {
  assert.ok(clientSrc.includes('/functions/v1/domain-verify'));
  assert.ok(clientSrc.includes("body: JSON.stringify({ action: 'verify' })"));
  assert.ok(!/sellerId|customDomain/.test(clientSrc.split('verifyDomainOnServer')[1] ?? ''));
  assert.ok(clientSrc.includes('res.status === 404'), 'not-deployed -> unavailable');
  assert.ok(clientSrc.includes("reply.code === 'not_configured'"));
  assert.ok(clientSrc.includes('pending platform activation'), 'honest fallback copy');
  assert.ok(clientSrc.includes("kind: 'error'"), 'structured errors surfaced, not bypassed');
});

check('Settings: server first, browser fallback, verified survives save', () => {
  const serverAt = dashSrc.indexOf('await verifyDomainOnServer()');
  const fallbackAt = dashSrc.indexOf('await checkDomainTxt(dnsInstructions.domain, p.sellerId)');
  assert.ok(serverAt !== -1 && fallbackAt > serverAt, 'server check before browser fallback');
  assert.ok(dashSrc.includes('setDomainVerifiedNow(true)'));
  assert.ok(dashSrc.includes("domainVerifiedNow ? 'verified'"), 'save cannot un-verify');
  assert.ok(dashSrc.includes('Pending platform activation'), 'honest pending copy kept');
  assert.ok(!/domain is (now )?live/i.test(dashSrc), 'never claims the domain is live');
});

// ---------- static: delta17c + README deploy notes ----------
check('delta17c: timestamp column + seller cannot backdate it; idempotent', () => {
  assert.ok(deltaSrc.includes('add column if not exists domain_last_checked_at timestamptz'));
  assert.ok(deltaSrc.includes('guard_domain_last_checked'));
  assert.ok(deltaSrc.includes('new.domain_last_checked_at := old.domain_last_checked_at'));
  assert.ok(deltaSrc.includes("current_user not in ('anon', 'authenticated')"), 'service role passes');
  assert.ok(!/drop table|delete from/i.test(deltaSrc), 'deletes nothing');
});

check('README: domain-verify deploy notes (JWT ON, no extra secrets, delta17c)', () => {
  assert.ok(readmeSrc.includes('### domain-verify'));
  assert.ok(readmeSrc.includes('supabase functions deploy domain-verify'));
  assert.ok(/JWT verification per function: \*\*ON\*\*[^]*domain-verify/.test(readmeSrc));
  assert.ok(readmeSrc.includes('delta17c_domain.sql'));
  assert.ok(readmeSrc.includes('auto-injected'));
});

// ---------- honesty sweep ----------
check('owned files: no founder name, no live-domain claim', () => {
  const founder = new RegExp('af' + 'aq', 'i');
  for (const [name, src] of [['function', fnSrc], ['client', clientSrc], ['delta', deltaSrc], ['readme section', readmeSrc]]) {
    assert.ok(!founder.test(src), name);
  }
  assert.ok(!/domain is (now )?live/i.test(fnSrc.replace(/not claimed live/g, '')));
  assert.ok(fnSrc.includes('does NOT route the domain'));
});

console.log(`\n${passed} tests passed`);
