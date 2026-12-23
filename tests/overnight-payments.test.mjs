// Overnight payments/owner/public batch (2026-12-12): status-guarded
// payment verify/reject, honest PayPage confirm, test-link booking +
// save-failure surfacing, paused-agent OR, CSV formula neutralise, fee
// range validation, ClientSignup recovery, DELTA #11 contents, and
// dollar-only / no-reference-name copy in the owned files.
// Run: node tests/overnight-payments.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const real = read('src/lib/realData.ts');
const pay = read('src/views/PayPage.tsx');
const owner = read('src/views/OwnerDashboard.tsx');
const pricing = read('src/views/Pricing.tsx');
const testLink = read('src/views/TestLinkPage.tsx');
const signup = read('src/views/ClientSignup.tsx');
const delta = read('supabase/delta11_overnight.sql');
const owned = [real, pay, owner, pricing, testLink, signup, delta];

check('verify claims pending request BEFORE extending the seller', () => {
  const fn = real.slice(real.indexOf('export async function verifyPaymentRequest'), real.indexOf('export async function rejectPaymentRequest'));
  const claim = fn.indexOf(".eq('status', 'pending')");
  const extend = fn.indexOf("from('sellers')");
  assert.ok(claim > -1 && extend > -1 && claim < extend, 'claim must come first');
  assert.ok(fn.includes("update({ status: 'verified' })"));
  assert.ok(fn.includes('claimed.length === 0'), 'affected-row check');
  assert.ok(fn.includes('no longer pending'), 'clear already-processed error');
  assert.ok(fn.includes('releaseClaim'), 'failed extension hands claim back for retry');
});

check('reject cannot flip a verified request', () => {
  const fn = real.slice(real.indexOf('export async function rejectPaymentRequest'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.ok(body.includes("update({ status: 'rejected'"));
  assert.ok(body.includes(".eq('status', 'pending')"));
  assert.ok(body.includes('rejected.length === 0'));
  // Demo path in the owner UI is guarded the same way.
  assert.ok(owner.includes("if (r.status !== 'pending')"));
});

check('PayPage awaits confirm and only shows success on success', () => {
  assert.ok(pay.includes('Promise<boolean> | boolean | void'));
  assert.ok(pay.includes('const ok = await onConfirmPaid(token, reference.trim())'));
  assert.ok(pay.includes('if (ok === false)'));
  assert.ok(pay.includes('confirmError'), 'honest error + retry');
  assert.ok(pay.includes('disabled={!hasPayDetails || gatewayPending || submitting || (referenceRequired && !reference.trim())}'), 'button re-enabled after failure; gapwave gateway/reference gates');
  assert.ok(!/onConfirmPaid\(token, reference\.trim\(\)\);\s*setDone\(true\)/.test(pay), 'no fire-and-forget success');
});

check('test link inserts booking and surfaces save failures', () => {
  assert.ok(testLink.includes('insertPublicBooking({'));
  assert.ok(testLink.includes('appointmentFromCollected(data)'));
  assert.ok(testLink.includes("source: 'test_call'"));
  assert.ok(testLink.includes('Promise.allSettled'));
  assert.ok(testLink.includes('we could not save'), 'visitor sees failure, not console-only');
  assert.ok(testLink.includes('saveNotice'));
});

check('public agent paused = agent draft/paused OR seller RPC paused', () => {
  assert.ok(real.includes("const agentPaused = row.status !== 'active'"));
  assert.ok(real.includes('const sellerPaused = agentPaused || rpcPaused'));
  assert.ok(!real.includes("sellerPaused = paused"), 'RPC must not un-pause a draft/paused agent');
});

check('public agent select is narrowed to mapped columns', () => {
  const fn = real.slice(real.indexOf('export async function loadPublicAgent'), real.indexOf('export async function insertPublicLead'));
  assert.ok(!fn.includes("select('*')"), 'no select(*) to anon visitors');
  assert.ok(fn.includes("select('id, agent_id, kind, title, content, url, enabled')"));
});

check('owner CSV neutralises formula-injection cells', () => {
  const guard = read('src/lib/ownerGuard.ts');
  assert.ok(owner.includes('escapeCsvCell'), 'owner CSV uses shared escapeCsvCell');
  assert.ok(guard.includes(String.raw`/^\s*[=+\-@\t\r]/.test(raw)`), 'guard incl. leading-space cells');
  assert.ok(guard.includes("`'${raw}`"), 'prefix with single quote');
});

check('owner fee validation is PKR range before save', () => {
  assert.ok(owner.includes('MIN_YEARLY_FEE_PKR') && owner.includes('MAX_YEARLY_FEE_PKR'));
  assert.ok(owner.includes('whole PKR amount between'));
  assert.ok(owner.includes('Nothing was saved'));
  assert.ok(owner.includes('min={MIN_YEARLY_FEE_PKR} max={MAX_YEARLY_FEE_PKR}'));
});

check('owner waLink uses waDigits, no hardcoded country code; sign-out exits', () => {
  assert.ok(owner.includes("import { waDigits } from '../lib/clientShare'"));
  assert.ok(owner.includes('const intl = waDigits(phone)'));
  assert.ok(!owner.includes('92${'), 'no hardcoded 92 prefix');
  assert.ok(owner.includes('onClick={onSignOut ?? onBack}'), 'demo sign-out actually leaves');
});

check('pricing copy is honest: bank details conditional, platform AI + own key', () => {
  assert.ok(pricing.includes('hasBankDetails'));
  assert.ok(pricing.includes('Payment details are confirmed with you at checkout'));
  assert.ok(pricing.includes('Setup pending')); assert.ok(pricing.includes('Platform AI included'));
  assert.ok(pricing.includes('stored encrypted on the server'), 'seller key storage described honestly');
  assert.ok(!pricing.includes('bank transfer (USD) is available now.</p>'), 'no unconditional bank promise');
});

check('client signup recovers an existing login instead of dead-ending', () => {
  assert.ok(signup.includes('signInWithPassword'));
  assert.ok(signup.includes('identities?.length'), 'obfuscated already-exists response handled');
  assert.ok(signup.includes('Finish registration'));
  assert.ok(signup.includes('submit again with the same email and password to finish'));
});

check('delta11 is idempotent and complete', () => {
  assert.ok(/safe to re-run/i.test(delta));
  assert.ok(delta.includes('drop constraint if exists payment_links_method_check'));
  assert.ok(delta.includes("check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card'))"));
  assert.ok(delta.includes('add column if not exists link_id uuid'));
  assert.ok(delta.includes('add column if not exists label text'));
  assert.ok(delta.includes('create unique index if not exists invoices_link_id_unique'));
  assert.ok(delta.includes('where link_id is not null'));
});

check('PKR seller fee copy and no reference founder name in owned files', () => {
  const founder = new RegExp(['af', 'aq'].join(''), 'i');
  for (const src of owned) {
    assert.ok(!founder.test(src), 'reference name must never appear');
    assert.ok(!/Rs 249\b/.test(src), 'never Rs 249');
  }
  assert.ok(pricing.includes('formatPkr(fee)') && owner.includes('Yearly platform fee (PKR Rs)'), 'PKR seller fee shown');
});

console.log(`\n${passed} checks passed`);
