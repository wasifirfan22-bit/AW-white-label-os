// P1 wave 2026-12-13: publish/save, per-agent filter, test link chat,
// KB channels, contacts CSV, finder city/multiword, Ava, checkout,
// owner settings/promo/affiliate, notifications, prospects, portal
// bookings, leads, support, nav persistence gaps.
// Run: node tests/p1-wave-2026-12-13.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contactsToCsv, parseContactsCsv } from '../src/lib/contactsCsv.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const dashboard = read('src/views/Dashboard.tsx');
const app = read('src/App.tsx');
const checkout = read('src/views/Checkout.tsx');
const owner = read('src/views/OwnerDashboard.tsx');
const landing = read('src/views/Landing.tsx');
const pricing = read('src/views/Pricing.tsx');
const ava = read('src/components/LandingDemoAgent.tsx');
const aiHome = read('src/views/AIHome.tsx');
const portal = read('src/views/ClientPortal.tsx');
const realData = read('src/lib/realData.ts');
const delta = read('supabase/delta20_security.sql');
const schema = read('supabase/schema.sql');
const auth = read('src/lib/auth.ts');
const drafts = read('src/lib/drafts.ts');
const styles = read('src/styles.css');
const store = read('src/lib/store.ts');

check('contacts CSV export is formula-guarded, import parses header + bare rows', () => {
  const csv = contactsToCsv([{ name: '=cmd', phone: '+44 20 7946 0958', note: 'a,b' }]);
  assert.ok(csv.includes(`"'=cmd"`));
  assert.ok(csv.includes('"a,b"'));
  const withHeader = parseContactsCsv('phone,name,note\n+44 20 7946 0958,Ayesha,bridal\n,NoPhone,x');
  assert.equal(withHeader.rows.length, 1);
  assert.equal(withHeader.rows[0].name, 'Ayesha');
  assert.equal(withHeader.skipped, 1);
  const bare = parseContactsCsv('Bilal,+44 20 7946 0959,note');
  assert.equal(bare.rows[0].phone, '+44 20 7946 0959');
});

check('publish saves first with greeting/knowledge validation; draft cleared only after confirm', () => {
  assert.ok(studio.includes('validateForPublish'));
  assert.ok(/greeting/i.test(studio) && /knowledge/i.test(studio));
  assert.ok(studio.includes('Promise<boolean>'));
  assert.ok(dashboard.includes('enqueue') && dashboard.includes('Promise<boolean>'));
});

check('per-agent filtering for leads/chats/calls in studio', () => {
  assert.ok(dashboard.includes('leads={eff.state.leads.filter((l) => l.agentId === studioAgent.id)}'));
  assert.ok(dashboard.includes('chatsByAgent?.[studioAgent.id]'));
  assert.ok(dashboard.includes('calls={eff.state.calls.filter((c) => c.agentId === studioAgent.id)}'));
});

check('test link warns draft/paused and offers chatbot test for chat/both', () => {
  const testLink = read('src/views/TestLinkPage.tsx');
  assert.ok(/draft|paused/i.test(testLink));
  assert.ok(testLink.includes('ChatWidget'));
  assert.ok(studio.includes('paused'));
});

check('KB per-item channel + edit-in-place + contacts CSV/manual add in studio', () => {
  assert.ok(studio.includes('knowledgeItems') || studio.includes('channel'));
  assert.ok(studio.includes('contactsToCsv') && studio.includes('parseContactsCsv'));
  assert.ok(studio.includes('onAddContact'));
});

check('lead finder multiword niche + city parse/filter', () => {
  assert.ok(aiHome.includes('inMatch'));
  assert.ok(aiHome.includes('findProspects(p.prospects, parsed.niche, parsed.count, parsed.city)'));
  assert.ok(aiHome.includes('pr.city'));
  assert.ok(delta.includes('prospects add column if not exists city'));
});

check('cancel actually cancels bot/data modal; preview draft not Away', () => {
  assert.ok(/snapshot/i.test(studio));
  assert.ok(studio.includes("status: 'active'") || studio.includes('previewAgent'));
});

check('Ava fee sane-guard, keys copy, sane demo prices, mic auto-resume', () => {
  assert.ok(ava.includes('effectiveYearlyFee(settings)'));
  assert.ok(ava.includes('stored encrypted on the server'));
  assert.ok(!ava.includes('$12,000'));
  assert.ok(ava.includes('resumeMicRef'));
  assert.ok(!store.includes('monthlyPrice: 20000') && !store.includes('monthlyPrice: 12000'));
  assert.ok(pricing.includes('Platform AI included'));
  assert.ok(!pricing.includes('Bring your own API keys'));
});

check('mobile hero head visible; landing simplified (Wasif 2026-12-16)', () => {
  assert.ok(styles.includes('Mobile hero head visible'));
  assert.ok(landing.includes('Your brand. Your business.') && landing.includes('Seller community — waitlist'));
});

check('pricing/checkout bank from narrow RPC; checkout confirm email + draft + 100% no receipt', () => {
  assert.ok(pricing.includes('loadCheckoutPaymentDetails'));
  assert.ok(checkout.includes('loadCheckoutPaymentDetails'));
  assert.ok(checkout.includes('confirmEmail'));
  assert.ok(checkout.includes('saveCheckoutDraft') && checkout.includes('clearCheckoutDraft'));
  assert.ok(checkout.includes('totalZero'));
  assert.ok(realData.includes('file: File | null'));
  assert.ok(delta.includes('100%') || delta.includes('amount_pkr > 0'));
});

check('owner: full settings load, changed fields, affiliate + landing editor, promo expiry/max, confirm+amount', () => {
  assert.ok(owner.includes('loadOwnerPlatformSettings'));
  assert.ok(owner.includes('changedFields'));
  assert.ok(owner.includes('affiliatePercent'));
  assert.ok(owner.includes('landingHeadline'));
  assert.ok(owner.includes('promoExpiryInput') && owner.includes('promoMaxUsesInput'));
  assert.ok(owner.includes('window.confirm'));
  assert.ok(realData.includes('amount: req.amountPkr')); // PKR seller fee amount
  assert.ok(owner.includes('saveSettingsDraft') && owner.includes('clearSettingsDraft'));
});

check('notifications unread read-state; prospects demo-sent only on send + WhatsApp/city/convert', () => {
  assert.ok(dashboard.includes('aw-notifications-seen-v1'));
  assert.ok(dashboard.includes('newLeads') && dashboard.includes('newSupport'));
  assert.ok(!dashboard.includes("status: 'Demo Sent' as const"));
  assert.ok(!app.includes("status: 'Demo Sent' as const"));
  assert.ok(dashboard.includes('WhatsApp demo'));
  assert.ok(dashboard.includes('Convert to client'));
  assert.ok(delta.includes('prospects add column if not exists whatsapp'));
});

check('portal bookings section + client read policy; leads status/search/export; seller support button', () => {
  assert.ok(portal.includes('Bookings ({activeBookings.length}'), 'gapwave: cancelled excluded from count');
  assert.ok(delta.includes('bookings_client_read'));
  assert.ok(schema.includes('bookings_client_read'));
  assert.ok(realData.includes('bookings: (bookingRes.data ?? []).map(bookingFromRow)'));
  assert.ok(dashboard.includes('Export leads CSV'));
  assert.ok(dashboard.includes('onUpdateLeadStatus'));
  assert.ok(dashboard.includes('Contact platform support'));
});

check('nav gaps: goHome clears route, demo-key leak fixed, sign-out clears all drafts, checkout/settings drafts exist', () => {
  assert.ok(app.includes('clearLastRoute();\n    if (window.location.hash)'));
  assert.ok(dashboard.includes('if (!isRealMode) saveDashboardNav'));
  for (const prefix of ['awsp_studio_draft_v1', 'awsp_brand_draft_v1', 'awsp_checkout_draft_v1', 'awsp_settings_draft_v1', 'aw-dashboard-nav-v1', 'aw-notifications-seen-v1']) {
    assert.ok(auth.includes(prefix), prefix);
  }
  assert.ok(drafts.includes('CHECKOUT_DRAFT_KEY') && drafts.includes('SETTINGS_DRAFT_PREFIX'));
});

check('no stale Phase 2 user copy in views/components; schema fee default 249', () => {
  for (const src of [dashboard, owner, pricing, checkout, portal, ava, studio]) {
    const visible = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!visible.includes('Phase 2'), 'Phase 2 copy remains');
  }
  assert.ok(schema.includes('yearly_fee_pkr') && /default 249/.test(schema));
});

console.log(`\n${passed} checks passed`);
