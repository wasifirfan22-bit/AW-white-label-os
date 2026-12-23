// Overnight wave 3 checkout integrity (2026-12-12): DELTA #15 derives
// payment amount/discount server-side, blocks duplicate pending requests,
// lets signed-in buyers check out, and guards cross-tenant client_id on
// agents/leads/bookings. Client maps guard errors to readable text.
// Run: node tests/overnight-wave3-checkout.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const checkout = read('src/views/Checkout.tsx');
const real = read('src/lib/realData.ts');
const delta = read('supabase/delta15_checkout.sql');
const schema = read('supabase/schema.sql');

check('schema.sql mirrors delta15 verbatim (append-only)', () => {
  assert.ok(schema.includes(delta.trim()), 'delta15 body must appear in schema.sql');
  assert.ok(schema.indexOf('DELTA #15') > schema.indexOf('DELTA #14'), 'delta15 after delta14');
});

check('amount derived server-side from settings, Rs 69,900 seed, sane PKR range', () => {
  assert.ok(delta.includes('founding_fee_pkr between 1 and 5000'));
  assert.ok(delta.includes('yearly_fee_pkr between 1 and 5000'));
  assert.ok(read('supabase/delta23_pkr_safepay_wallet.sql').includes('else 69900'));
  assert.ok(delta.includes('new.amount_pkr := round(v_fee * (100 - coalesce(v_pct, 0)) / 100.0)::int'));
});

check('promo snapshot comes from the real active promo row, invalid promo rejected', () => {
  assert.ok(delta.includes("where upper(code) = upper(trim(new.promo_code)) and active = true"));
  assert.ok(delta.includes('new.discount_percent := v_pct'));
  assert.ok(delta.includes("raise exception 'This promo code is not valid.'"));
  assert.ok(delta.includes('new.discount_percent := null'), 'no promo = no discount, client value dropped');
});

check('public insert forced pending, note/notify cleared, identity validated', () => {
  assert.ok(delta.includes("new.status := 'pending'"));
  assert.ok(delta.includes('new.whatsapp_notified_at := null'));
  assert.ok(delta.includes("v_email := lower(trim(coalesce(new.email, '')))"));
  assert.ok(delta.includes("length(regexp_replace(new.phone, '\\D', '', 'g')) < 10"));
});

check('duplicate pending per email blocked (advisory lock + partial unique index)', () => {
  assert.ok(delta.includes("pg_advisory_xact_lock(hashtext('payment_request:' || v_email))"));
  assert.ok(delta.includes("where lower(email) = v_email and status = 'pending'"));
  assert.ok(delta.includes('already pending verification'));
  assert.ok(delta.includes('create unique index if not exists payment_requests_one_pending_per_email'));
  assert.ok(delta.includes("where status = 'pending'"));
  assert.ok(delta.includes('exception when unique_violation'), 'old dupes must not fail whole delta');
});

check('receipt must exist in bucket and back exactly one request', () => {
  assert.ok(delta.includes("new.receipt_path not like 'receipts/%'"));
  assert.ok(delta.includes("o.bucket_id = 'payment-proofs' and o.name = new.receipt_path"));
  assert.ok(delta.includes('where receipt_path = new.receipt_path'));
  assert.ok(delta.includes('receipt has already been submitted'));
});

check('referrer must be active seller and not the buyer, else dropped not fatal', () => {
  assert.ok(delta.includes("s.status = 'active'"));
  assert.ok(delta.includes('lower(s.email) <> v_email'));
  assert.ok(delta.includes('new.referrer_seller_id := null'));
});

check('signed-in buyers can insert request + upload receipt (was anon-only)', () => {
  assert.ok(delta.includes('create policy payment_requests_auth_insert'));
  assert.ok(delta.includes('create policy payment_proofs_auth_insert'));
  assert.ok(delta.includes('file_size_limit = 10485760'), '10 MB bucket cap');
});

check('cross-tenant client guard on agents, leads and bookings', () => {
  assert.ok(delta.includes('c.id = new.client_id and c.seller_id = new.seller_id'));
  assert.ok(delta.includes('a.seller_id = new.seller_id'));
  assert.ok(delta.includes('a.client_id = new.client_id'));
  assert.ok(delta.includes('l.seller_id = new.seller_id'));
  for (const t of ['agents', 'leads', 'bookings']) {
    assert.ok(delta.includes(`create trigger ${t}_client_ownership_guard`), `${t} trigger`);
    assert.ok(delta.includes(`before insert or update on public.${t}`), `${t} insert+update`);
  }
});

check('delta is idempotent (create or replace / drop if exists / if not exists)', () => {
  assert.ok(!/create trigger (?!.*\n.*drop)/.test(delta.replace(/drop trigger if exists[^\n]*\ncreate trigger/g, '')));
  assert.ok((delta.match(/create or replace function/g) || []).length >= 2);
});

check('client validates before upload and uses unguessable receipt path', () => {
  const fn = real.slice(real.indexOf('export async function submitPaymentRequest'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.ok(body.indexOf('valid name, email and phone') < body.indexOf('.upload('), 'validate before upload');
  assert.ok(body.includes('crypto.randomUUID()'));
  assert.ok(body.includes('friendlyPaymentRequestError(error.message)'));
});

check('guard errors mapped to buyer-readable text', () => {
  assert.ok(real.includes('export function friendlyPaymentRequestError'));
  assert.ok(real.includes('payment_requests_one_pending_per_email'));
  assert.ok(real.includes('already pending verification'));
});

check('checkout shows already-pending as notice, not retry error', () => {
  assert.ok(checkout.includes("error.includes('already pending verification')"));
  assert.ok(checkout.includes('setSubmitNotice(error)'));
});

check('checkout still revalidates promo at submit and latches double-submit', () => {
  assert.ok(checkout.includes('liveValidate(appliedPromo.code)'));
  assert.ok(checkout.includes('submittingRef.current = true'));
});

check('PKR checkout copy, honest setup-pending wording kept', () => {
  assert.ok(checkout.includes('formatPkr(total)}/year'));
  assert.ok(!checkout.includes('Card (Stripe)'), 'seller subscription is bank transfer only');
  assert.ok(checkout.includes('Bank transfer (PKR)') && checkout.includes('checkoutSendInstruction'));
  assert.ok(checkout.includes('payment screenshot') && checkout.includes('Pending owner verification'));
  assert.ok(!delta.includes('Rs '));
});

console.log(`\n${passed} checks passed`);
