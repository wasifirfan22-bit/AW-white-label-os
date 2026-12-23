// Gap-wave workflow fixes (2026-12-16): booking lead_id uuid, public
// knowledge plain facts + channel separation, prospect/client reuse,
// exact agentId, notification ISO dates, test-link chat, webhooks,
// studio, signup, pay page, AI Home, portal counts, billing totals,
// phone wallet masking/dedupe.
// Run: node tests/gapwave-2026-12-16-workflow.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatKnowledgeItems, knowledgeForChannel } from '../src/lib/knowledge.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const app = src('src/App.tsx');
const dash = src('src/views/Dashboard.tsx');
const real = src('src/lib/realData.ts');
const data = src('src/lib/data.ts');
const testLink = src('src/views/TestLinkPage.tsx');
const studio = src('src/components/AgentStudio.tsx');
const signup = src('src/views/ClientSignup.tsx');
const pay = src('src/views/PayPage.tsx');
const aiHome = src('src/views/AIHome.tsx');
const portal = src('src/views/ClientPortal.tsx');
const phone = src('src/lib/phoneBillingData.ts');

// 1. Booking lead_id: DB id returned and used; local ids omitted.
check('insertPublicLead returns the DB lead id', () => {
  assert.match(real, /leadId: error \? null : leadId/);
  assert.match(real, /id: leadId,/);
});
check('insertPublicBooking omits non-uuid lead ids', () => {
  assert.match(real, /lead_id: isUuid\(args\.leadId\) \? args\.leadId : null/);
  assert.match(data, /lead_id: isUuid\(booking\.leadId\) \? booking\.leadId : null/);
  assert.match(data, /export function isUuid/);
});
check('addLead/callDone book only with the DB lead id', () => {
  // Demo mode may book with the local id; real mode must insert first.
  assert.ok(app.indexOf('insertPublicLead({') < app.indexOf("maybeBookFromCollected(clientId, agentId, leadId"));
  assert.match(app, /maybeBookFromCollected\(clientId, agentId, leadId, name, phone, collectedData, 'chat_widget'\)/);
  assert.match(app, /maybeBookFromCollected\(clientId, agentId, leadId, name, phone, collectedData, 'test_call'\)/);
  assert.ok(!app.includes("leadId: ''"));
});

// 2. Public knowledge: plain facts kept, channels separated.
check('plain facts survive format + channel filtering', () => {
  const text = formatKnowledgeItems([
    { question: '', answer: 'Open 9am-5pm', channel: 'both' },
    { question: 'Price?', answer: '$50', channel: 'voice' },
    { question: '', answer: 'Chat-only offer', channel: 'chat' },
  ]);
  assert.ok(knowledgeForChannel(text, 'voice').includes('Open 9am-5pm'));
  assert.ok(knowledgeForChannel(text, 'voice').includes('$50'));
  assert.ok(!knowledgeForChannel(text, 'voice').includes('Chat-only'));
  assert.ok(knowledgeForChannel(text, 'chat').includes('Chat-only'));
  assert.ok(!knowledgeForChannel(text, 'chat').includes('$50'));
});
check('public bundle keeps plain facts with channel tags', () => {
  assert.ok(!real.includes('k.question && k.answer'));
  assert.match(real, /const knowledge = formatKnowledgeItems\(items\);/);
  assert.match(real, /select\('id, agent_id, question, answer, channel'\)/);
});

// 3. Prospect convert + client reuse by email/phone, not name only.
check('reuse matches email/phone, name only with website', () => {
  assert.match(dash, /export function findReusableClient/);
  assert.match(dash, /contactEmail.*toLowerCase\(\) === email/);
  assert.match(dash, /site\(c\.website\) === website/);
  assert.ok(!dash.includes('c.businessName.toLowerCase() === prospect.businessName.toLowerCase()'));
  assert.ok(!dash.includes('c.businessName.toLowerCase() === pr.businessName.toLowerCase()'));
  assert.ok(!app.includes('c.businessName.toLowerCase() === prospect.businessName.toLowerCase()'));
});

// 4. Call Now / widget / dialer exact agentId.
check('exact agentId flows to call/widget/dialer screens', () => {
  assert.match(app, /kind: 'widget'; clientId: string; agentId\?: string/);
  assert.match(app, /findClientAgent\(screen\.clientId, screen\.agentId\)/);
  assert.match(studio, /p\.onOpenCall\(a\.clientId, a\.id\)/);
  assert.match(studio, /p\.onOpenWidget\(a\.clientId, a\.id\)/);
  assert.match(dash, /p\.onOpenCall\(a\.clientId, a\.id\)/);
  assert.match(dash, /dialerTarget/);
  assert.ok(!dash.includes('onOpenCall(a.clientId)'));
  assert.ok(!studio.includes('onOpenCall(a.clientId)'));
});

// 5. Notification dates ISO + legacy parse + seen on open.
check('lead/support/call stamps are ISO', () => {
  assert.match(data, /at: rowText\(r\.created_at\),/);
  assert.ok(!app.includes("at: new Date().toLocaleString('en-GB')"));
  assert.match(dash, /function nowStr\(\): string \{\n  return new Date\(\)\.toISOString\(\);/);
  assert.match(dash, /export function parseNotificationAt/);
  assert.match(dash, /setNotifSnapshot\(\{ leads: newLeads, support: newSupport \}\);\s+markNotificationsSeen\(\);/);
});

// 6. Test-link chat booking/count/transcript + honest success.
check('test-link chat saves booking, counts, persists transcript', () => {
  assert.match(testLink, /buildBookingFromCollected/);
  assert.match(testLink, /incrementAgentChats\(bundle\.agent\.id\)/);
  assert.match(testLink, /persistChatSession\(bundle\.agent\.id/);
  assert.match(testLink, /onLead=\{handleChatLead\}/);
  assert.match(testLink, /return false;/);
});

// 7. Webhook events where client-side possible (signed-in seller).
for (const ev of ['call_ended', 'lead_captured', 'booking_created', 'payment_paid']) {
  check(`webhook ${ev} is fired`, () => {
    assert.ok(app.includes(`fireWebhookEvent('${ev}'`) || dash.includes(`fireWebhookEvent('${ev}'`), ev);
  });
}
check('payment_paid fires on verify paths in Dashboard', () => {
  assert.ok((dash.match(/fireWebhookEvent\('payment_paid'/g) ?? []).length >= 3);
});

// 8. Studio fixes.
check('studio model/publish/draft/SMS/WhatsApp', () => {
  assert.match(studio, /GEMINI_MODELS\.map/);
  assert.match(studio, /a\.botLlmModel \|\| a\.llmModel/);
  // 2026-12-22at: client identity patch is awaited, never fire-and-forget.
  assert.match(studio, /async function applyClientEdits\(\): Promise<boolean>/);
  assert.ok((studio.match(/await applyClientEdits\(\);/g) ?? []).length >= 2);
  assert.match(studio, /resolveInitialStudioTab\(\s*p\.entryTab,\s*savedDraft\?\.studioTab,/);
  assert.match(studio, /botBusinessName, botWebsite, botTab,/);
  assert.match(studio, /useState\(\(\) => dv\('smsEnabled', a\.smsEnabled \?\? false\) === true\)/);
  assert.match(studio, /waDigits\(p\.client\.contactPhone \|\| p\.client\.phone\)\.length >= 7/);
});

// 9. Signup country dial + draft + phone validate.
check('signup normalizes phone with dial code and validates', () => {
  assert.match(signup, /export function normalizeSignupPhone/);
  assert.match(signup, /export function isValidSignupPhone/);
  assert.match(signup, /Country \(phone dial code\)/);
  assert.match(signup, /aw-client-signup-draft:/);
  assert.ok(!signup.includes('password, country') && !signup.includes('draft: SignupDraft = { businessName, type, contactName, email, phone, country, city, website, password'));
});

// 10. Pay page method details + reference + token state.
check('pay page is method-specific with required reference', () => {
  assert.match(pay, /export const payMethodKey = guardPayMethodKey/); // 2026-12-21: single source lib/paymentGuard
  assert.match(pay, /export function payReferenceRequired/);
  assert.match(pay, /methodKey === 'jazzcash'/);
  assert.match(pay, /referenceRequired && !reference\.trim\(\)/);
  assert.match(pay, /tokenRef\.current !== token/);
  assert.match(pay, /gatewayPending/);
});

// 11. AI Home stale webLines + agent type persist.
check('AI Home clears stale facts and persists agent type', () => {
  assert.match(aiHome, /function changeWebsite/);
  assert.match(aiHome, /A failed re-read must not keep/);
  assert.match(aiHome, /aw-guided-agent-type:/);
  assert.match(aiHome, /agentType: type/);
});

// 12. Portal counts sessions/cancelled.
check('portal counts chat sessions and excludes cancelled bookings', () => {
  assert.match(portal, /chatSessions/);
  assert.ok(!portal.includes("chats.filter((m) => m.role === 'user').length"));
  assert.match(portal, /activeBookings/);
  assert.match(portal, /cancelledBookings/);
});

// 13. Billing totals active only.
check('billing totals exclude pending/suspended clients', () => {
  assert.match(dash, /export function isActiveClient/);
  assert.match(dash, /clients\.filter\(isActiveClient\)\.reduce/);
  assert.ok((dash.match(/filter\(isActiveClient\)/g) ?? []).length >= 2);
});

// 14. Phone wallet masking + topup dedupe.
check('phone wallet errors are masked, top-ups deduped', () => {
  assert.match(phone, /export function maskPhoneBillingError/);
  assert.ok(!phone.includes('error: error ? error.message : null'));
  assert.match(phone, /topupInFlight/);
  assert.match(phone, /\.eq\('status', 'pending'\)/);
  assert.match(phone, /if \(walletRes\.error \|\| txnRes\.error \|\| balanceRead === null\)/);
});

console.log(`\n${passed} checks passed`);
