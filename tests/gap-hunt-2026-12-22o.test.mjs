// Gap-hunt 2026-12-22o (batch A): owner dashboard deep audit.
// Confirmed gaps: legacy USD-era payment request warned "do not
// verify" but Verify still activated the seller; Send WhatsApp
// claimed "opened" + marked notified when the popup was blocked,
// with a UTC stamp; reactivating an expired announcement claimed
// sellers see it again; settings accepted sub-cent phone/domain
// prices, fractional affiliate %, junk support email and unbounded
// landing copy that nothing renders (copy claimed it was shown);
// Add seller accepted junk emails; promo/seller validation errors
// rendered in the green success banner; promo "Times used" counted
// rejected/pending requests instead of the enforcement count; demo
// owner actions had no busy latch (double-click duplicates); CSV
// formula guard missed leading-space cells; audit log hid its
// 100-row truncation and showed the raw actor UUID; renewing a
// suspended seller never warned access stays blocked; 100% promo
// had no confirm; demo renew success message rendered nowhere.
// Run: node --test tests/gap-hunt-2026-12-22o.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  announcementToggleMessage,
  auditActorLabel,
  createActionLatch,
  escapeCsvCell,
  isLegacyAmountPkr,
  legacyVerifyIssue,
  localStamp,
  ownerSettingsExtrasIssue,
  renewSuspendedWarning,
  sellerInviteExtraIssue,
} from '../src/lib/ownerGuard.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const owner = read('src/views/OwnerDashboard.tsx');

test('legacy amount: verify blocked for USD-era amounts only', () => {
  assert.equal(isLegacyAmountPkr(249), true);
  assert.equal(isLegacyAmountPkr(5000), true);
  assert.equal(isLegacyAmountPkr(0), false); // 100% promo
  assert.equal(isLegacyAmountPkr(69900), false);
  assert.ok(legacyVerifyIssue(249).includes('Nothing was verified'));
  assert.equal(legacyVerifyIssue(69900), null);
  assert.ok(owner.includes('const legacyIssue = legacyVerifyIssue(r.amountPkr);'));
});

test('whatsapp/receipt: popup-blocked is honest, stamp is local', () => {
  assert.ok(owner.includes("if (!window.open(waLink(r.phone, text), '_blank', 'noopener,noreferrer'))"));
  assert.ok(owner.includes('nothing was opened or marked as notified'));
  assert.ok(owner.includes("if (!window.open(url, '_blank', 'noopener,noreferrer'))"));
  assert.ok(owner.includes('const stamp = localStamp();'));
  assert.ok(!owner.includes("new Date().toISOString().slice(0, 16)"));
  const d = new Date(2026, 11, 22, 7, 23);
  assert.equal(localStamp(d), '2026-12-22 07:23');
});

test('announcement toggle message matches resulting state', () => {
  assert.ok(announcementToggleMessage('active').includes('see the banner again'));
  assert.ok(announcementToggleMessage('expired').includes('still do not see it'));
  assert.ok(announcementToggleMessage('inactive').includes('deactivated'));
  assert.ok(owner.includes('announcementToggleMessage(announcementState(data))'));
});

test('settings extras: sub-cent, fractional affiliate, caps, junk email', () => {
  const base = {
    phonePrice: '5', domainPrice: '1', affiliatePercent: '10',
    foundingLabel: 'Founding', landingHeadline: '', landingFeatures: '',
    landingFaq: '', supportEmail: '',
  };
  assert.equal(ownerSettingsExtrasIssue(base), null);
  assert.ok(ownerSettingsExtrasIssue({ ...base, phonePrice: '0.001' }).includes('2 decimal'));
  assert.ok(ownerSettingsExtrasIssue({ ...base, domainPrice: '1.999' }).includes('2 decimal'));
  assert.equal(ownerSettingsExtrasIssue({ ...base, phonePrice: '4.99' }), null);
  assert.ok(ownerSettingsExtrasIssue({ ...base, affiliatePercent: '12.5' }).includes('whole percent'));
  assert.ok(ownerSettingsExtrasIssue({ ...base, foundingLabel: 'x'.repeat(81) }).includes('too long'));
  assert.ok(ownerSettingsExtrasIssue({ ...base, landingHeadline: 'x'.repeat(121) }).includes('too long'));
  assert.ok(ownerSettingsExtrasIssue({ ...base, supportEmail: 'a@b..' }).includes('Support email'));
  assert.equal(ownerSettingsExtrasIssue({ ...base, supportEmail: 'help@awtech.example.com' }), null);
  assert.ok(owner.includes('ownerSettingsExtrasIssue({ phonePrice'));
});

test('landing copy fields: honest not-displayed copy + maxLength', () => {
  assert.ok(owner.includes('does not display these fields yet'));
  assert.ok(!owner.includes('Shown on the public landing page below the main cards'));
  assert.ok(owner.includes('maxLength={LANDING_HEADLINE_MAX}'));
  assert.ok(owner.includes('maxLength={FOUNDING_LABEL_MAX}'));
});

test('add seller: strict email + name cap, red error banner', () => {
  assert.ok(sellerInviteExtraIssue('Agency', 'a@b..').includes('locks them out'));
  assert.ok(sellerInviteExtraIssue('x'.repeat(81), 'a@b.com').includes('too long'));
  assert.equal(sellerInviteExtraIssue('Agency', 'owner@agency.com'), null);
  assert.ok(owner.includes('setSellerError(inviteIssue)'));
  assert.ok(owner.includes('{sellerError && <p className="err feedback-banner"'));
});

test('promo: validation red, 100% confirm, enforcement usage count', () => {
  assert.ok(owner.includes("setPromoError('Please enter a promo code"));
  assert.ok(owner.includes('{promoError && <p className="err feedback-banner"'));
  assert.ok(owner.includes('percent === 100 && !window.confirm'));
  assert.ok(owner.includes('p.percentOff !== 100 && !window.confirm'));
  assert.ok(owner.includes('Times used: {p.usedCount ?? usageFor(p.code)}'));
});

test('action latch: single-flight, releases for next action', () => {
  const latch = createActionLatch();
  assert.equal(latch.tryAcquire(), true);
  assert.equal(latch.tryAcquire(), false);
  latch.release();
  assert.equal(latch.tryAcquire(), true);
  for (const site of ['runGuarded(submitAnnouncement)', 'runGuarded(save)',
    'runGuarded(submitPromo)', 'runGuarded(submitSeller)',
    'runGuarded(() => verifyRequest(r))', 'runGuarded(() => notifyWhatsApp(r))',
    'runGuarded(() => renewSeller(s))', 'runGuarded(() => toggleSellerById(s))']) {
    assert.ok(owner.includes(site), site);
  }
});

test('csv escape: formula guard incl leading spaces, quotes doubled', () => {
  assert.equal(escapeCsvCell('=2+2'), `"'=2+2"`);
  assert.equal(escapeCsvCell(' =2+2'), `"' =2+2"`);
  assert.equal(escapeCsvCell('+92 300'), `"'+92 300"`);
  assert.equal(escapeCsvCell('a"b'), '"a""b"');
  assert.equal(escapeCsvCell(69900), '"69900"');
  assert.ok(owner.includes('window.setTimeout(() => URL.revokeObjectURL(url), 1000)'));
});

test('audit: truncation shown, UUID actor labelled', () => {
  assert.equal(auditActorLabel('123e4567-e89b-12d3-a456-426614174000'), 'Platform owner');
  assert.equal(auditActorLabel(''), 'Platform owner');
  assert.equal(auditActorLabel('Owner'), 'Owner');
  assert.ok(owner.includes('Showing the latest 100 of {auditEntries.length}'));
  assert.ok(owner.includes('{auditActorLabel(e.actor)}'));
});

test('renew suspended warning + suspended tag in expiring list', () => {
  assert.ok(renewSuspendedWarning('suspended').includes('does NOT restore access'));
  assert.equal(renewSuspendedWarning('active'), '');
  assert.ok(owner.includes('${renewSuspendedWarning(s.status)}'));
  assert.ok(owner.includes("{s.status !== 'active' && <span className=\"tag\">Suspended</span>}"));
});

test('misc: usage load error surfaced, reject note capped, demo renew msg', () => {
  assert.ok(owner.includes('promosRes.error || usageRes.error || requestsRes.error'));
  assert.ok(owner.includes('note.trim().slice(0, 500)'));
  assert.ok(owner.includes('{!realMode && sellerMsg &&'));
});
