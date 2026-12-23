// Gap-hunt 2026-12-21 11:23 PKT — Owner / Phone wallet / Earnings wallet
// feedback placement. Results triggered deep in a long list must stay
// visible (sticky banner + alert/status role), never offscreen at the
// top or buried below the usage history; a stale error must not survive
// a later success, and promo toggle/delete must confirm what happened.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const owner = read('../src/views/OwnerDashboard.tsx');
const phone = read('../src/components/PhoneBilling.tsx');
const wallet = read('../src/components/SellerEarningsWallet.tsx');
const css = read('../src/styles.css');
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

ok(css.includes('.feedback-banner { position: sticky; top: 12px; z-index: 40;'), 'feedback banner sticks while scrolling');
ok(css.includes('.feedback-banner.err { border: 1px solid #b91c1c; }'), 'error banner red border');
ok(css.includes('.feedback-banner.ok { border: 1px solid #15803d;'), 'success banner green border');

// Owner: error renders below the tab bar as a sticky alert, not above it.
ok(owner.indexOf('</nav>') < owner.indexOf('{error && <p className="err feedback-banner" role="alert">{error}</p>}'), 'owner error below tabs, sticky alert');
ok(!owner.includes('{error && <p className="err">{error}</p>}'), 'no plain offscreen owner error left');
for (const v of ['annError', 'annMsg', 'msg', 'promoMsg', 'sellerMsg', 'requestMsg']) {
  ok(owner.includes(`{${v} && <p className="`), `owner ${v} rendered`);
  ok(!owner.includes(`{${v} && <p className="err">{${v}}</p>}`) && !owner.includes(`{${v} && <p className="ok">{${v}}</p>}`), `owner ${v} uses feedback banner`);
}
ok((owner.match(/sellerMsg && <p className="ok feedback-banner" role="status"/g) ?? []).length === 3, 'all sellerMsg spots are banners (incl. demo sellers-list)');

// Stale error cleared before actions that can succeed afterwards.
for (const fn of ['toggleRealSeller', 'togglePromo', 'removePromo', 'viewReceipt']) {
  const start = owner.indexOf(`async function ${fn}`);
  ok(start >= 0 && owner.slice(start, start + 220).includes("setError('');"), `${fn} clears stale error first`);
}
ok(owner.includes('checkout no longer accepts it') && owner.includes('checkout accepts it now'), 'promo toggle confirms result');
ok(owner.includes('setPromoMsg(`${p.code} deleted.`);'), 'promo delete confirms result');

// Phone wallet: feedback under the intro (sticky), not after usage history.
const intro = phone.indexOf('{warning && !unavailable');
const feedback = phone.indexOf('{err && <p className="err feedback-banner" role="alert">{err}</p>}');
const usage = phone.indexOf('Usage &amp; wallet history');
ok(intro >= 0 && feedback > intro && feedback < usage, 'phone wallet feedback before usage history');
ok(!phone.includes('{err && <p className="err">{err}</p>}'), 'no plain phone error left');
ok((phone.match(/feedback-banner/g) ?? []).length === 6, 'phone seller card + owner rates both bannered');

// Earnings wallet (seller + owner queue): sticky banner feedback.
ok((wallet.match(/err feedback-banner" role="alert"/g) ?? []).length === 3, 'wallet errors are sticky alerts');
ok((wallet.match(/ok feedback-banner" role="status"/g) ?? []).length === 2, 'wallet successes are sticky status');

console.log(`gap-hunt-2026-12-21j: ${n}/${n} PASS`);
