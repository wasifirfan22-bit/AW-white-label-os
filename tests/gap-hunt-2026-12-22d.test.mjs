// Gap-hunt 2026-12-22d (batch B: AI Home + landing Ava + marketing):
// seed-fee fallback presented as set price, Ava lead-capture hijacking
// plain questions + 3rd-exchange name trap, stale agentReply wiping
// newer messages, language toggle dead mid-listen, GuidedBuilder async
// read guards comparing frozen closure values, junk website accepted,
// finder dead rows (no/duplicate email, "Website" = Google search),
// AI Home prompt draft loss + mic en-US/aborted/unmount, calculator
// fractional clients / break-even 0 / NaN, signed-in Get Started CTA,
// landing topbar mobile squeeze, stale IBAN/forwarding/same-day claims.
// Run: node tests/gap-hunt-2026-12-22d.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveYearlyFee, yearlyFeeIsFallback } from '../src/lib/config.ts';
import { isAvaLeadIntent } from '../src/lib/text.ts';
import { buildFaq, incomeCalculator, MARKETING_PAGES } from '../src/lib/marketing.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const aiHome = read('../src/views/AIHome.tsx');
const ava = read('../src/components/LandingDemoAgent.tsx');
const landing = read('../src/views/Landing.tsx');
const pricing = read('../src/views/Pricing.tsx');
const marketing = read('../src/views/Marketing.tsx');
const chrome = read('../src/components/SiteChrome.tsx');
const styles = read('../src/styles.css');

// ---------- fee fallback honesty ----------
check('seed fallback fee is detectable, owner-set fee is not fallback', () => {
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 249, foundingFeePkr: null }), true);
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 0, foundingFeePkr: 199 }), true);
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 85000, foundingFeePkr: null }), false);
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 249, foundingFeePkr: 49900 }), false);
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 249, foundingFeePkr: null }), 69900);
});
check('public surfaces label the fallback fee indicative', () => {
  for (const src of [landing, pricing, marketing, ava]) {
    assert.ok(src.includes('yearlyFeeIsFallback'), 'surface checks fallback');
    assert.match(src, /indicative/i);
  }
});

// ---------- Ava lead intent ----------
check('plain questions mentioning demo/booking/contact are answered, not captured', () => {
  for (const q of [
    'What is a demo agent?', 'How does booking work?', 'What is your contact number?',
    'Demo agent kya karta hai?', 'Tell me about the trial', 'Can the agent take orders?',
  ]) assert.equal(isAvaLeadIntent(q), false, q);
});
check('real lead requests still capture', () => {
  for (const q of [
    'I want a demo', 'I want to book', 'Book a table please', 'Sign up',
    'I want to become a seller', 'demo chahiye', 'seller banna hai', 'call me',
  ]) assert.equal(isAvaLeadIntent(q), true, q);
  assert.ok(ava.includes('isAvaLeadIntent(text)'));
  assert.ok(!ava.includes('LEAD_INTENT'));
});
check('3rd-exchange offer does not arm name capture, offered once', () => {
  const offer = ava.slice(ava.indexOf('leadOfferedRef.current = true'));
  assert.ok(!offer.slice(0, 400).includes("setLeadStage('askName')"));
  assert.match(ava, /say "I want a demo"/);
});
check('agentReply appends to current messages, never rebuilds from stale base', () => {
  assert.ok(ava.includes('setMessages((m) => [...m, { role: \'agent\', text,'));
  assert.ok(!ava.includes('setMessages([...base,'));
});
check('language toggle restarts live recognition, old handlers detached', () => {
  assert.ok(ava.includes('function setRecLanguage'));
  assert.ok(ava.includes('old.onend = null'));
  assert.equal((ava.match(/setRecLanguage\('/g) ?? []).length, 4);
});
check('Ava knowledge: no live-call / start-right-away / IBAN-always claims', () => {
  assert.ok(!ava.includes('start right away'));
  assert.ok(!ava.includes('IBAN shown at checkout'));
  assert.match(ava, /real phone calls are Setup pending/);
  assert.match(ava, /once your payment is verified/);
});

// ---------- AI Home ----------
check('guided async read guards compare latest values, not frozen closure', () => {
  assert.ok(aiHome.includes('guidedReadMetaMatches(entry.meta, latestRef.current)'));
  assert.ok(!aiHome.includes('if (website.trim() !== site'));
  assert.ok(!aiHome.includes('if (businessName.trim() !== forBusiness)'));
});
check('guided website normalised/validated on read and submit', () => {
  assert.equal((aiHome.match(/normalizeWebsiteUrl\(website\)/g) ?? []).length, 2);
  assert.ok(!aiHome.includes("!site.includes('.')"));
});
check('finder returns only usable, deduped emails; web button labelled honestly', () => {
  assert.ok(aiHome.includes('seenEmails'));
  assert.match(aiHome, /\^\[\^\\s@\]\+@\[\^\\s@\]\+\\\.\[\^\\s@\]\+\$/);
  assert.ok(aiHome.includes('Search web'));
  assert.ok(!/>\s*Website\s*<\/a>/.test(aiHome));
});
check('AI Home prompt draft persists per seller with owner-switch guard', () => {
  assert.ok(aiHome.includes('aw-ai-home-prompt:'));
  assert.ok(aiHome.includes('promptOwnerRef'));
});
check('AI Home mic: saved Ava language, aborted is not an error, stops on unmount', () => {
  assert.ok(aiHome.includes("localStorage.getItem('ava-rec-lang')"));
  assert.ok(!aiHome.includes("rec.lang = 'en-US'"));
  assert.ok(aiHome.includes("e?.error === 'aborted'"));
  assert.match(aiHome, /useEffect\(\(\) => \(\) => \{ try \{ recogRef\.current\?\.stop\(\)/);
});
check('AI Home labels: CHATS not TODAY, failed status named, offline tag neutral', () => {
  assert.ok(!aiHome.includes('>CHATS</div>'), 'CHATS label off the empty first screen');
  assert.ok(!aiHome.includes('AI checking'), 'status pill off first screen');
  assert.ok(!aiHome.includes('Offline answer — AI not connected'));
});

// ---------- marketing / calculator ----------
check('calculator: fractional/NaN inputs sanitised, break-even never 0', () => {
  const r = incomeCalculator({ clients: 2.9, pricePerClient: 100, yearlyFeePkr: 69900, numberPerClientUsd: 5, usagePerClientUsd: 10, domainUsd: 0 });
  assert.equal(r.monthlyRevenue, 200);
  assert.equal(r.breakEvenClients, 1);
  const nan = incomeCalculator({ clients: NaN, pricePerClient: NaN, yearlyFeePkr: NaN, numberPerClientUsd: NaN, usagePerClientUsd: NaN, domainUsd: NaN });
  assert.deepEqual([nan.monthlyRevenue, nan.monthlyCosts, nan.monthlyProfit], [0, 0, 0]);
  assert.equal(nan.breakEvenClients, null);
  const loss = incomeCalculator({ clients: 3, pricePerClient: 10, yearlyFeePkr: 1, numberPerClientUsd: 5, usagePerClientUsd: 10, domainUsd: 1 });
  assert.equal(loss.breakEvenClients, null);
});
check('calculator inputs clamp to their max, clients integer', () => {
  assert.ok(marketing.includes('Math.min(10000'));
  assert.ok(marketing.includes('Math.floor(Number(e.target.value)'));
  assert.equal((marketing.match(/Math\.min\(100000/g) ?? []).length, 2);
});
check('FAQ/marketing copy: no IBAN-always, forwarding-live, or same-day claims', () => {
  const faq = buildFaq(69900, 5, 1).map((i) => `${i.q} ${i.a}`).join('\n');
  assert.ok(!faq.includes('IBAN shown at checkout'));
  assert.match(faq, /confirmed at checkout before you pay/);
  assert.match(faq, /Not yet\. Once telephony is connected/);
  const learn = JSON.stringify(MARKETING_PAGES['learn-more']);
  assert.ok(!learn.includes('ready the same day'));
  assert.match(learn, /once your payment is verified/);
});
check('signed-in visitors get Open Dashboard, not a second Get Started', () => {
  assert.ok(landing.includes('const showDashboard = signedIn && Boolean(onDashboard)'));
  assert.ok(landing.includes('{!showDashboard && <button type="button" className="cine-getstarted"'));
  assert.ok(landing.includes('Open Dashboard'));
  assert.ok(pricing.includes('signedIn && onDashboard'));
  assert.ok(marketing.includes('p.signedIn && p.onDashboard'));
});
check('footer honest status names Safepay, not Stripe/PayPal', () => {
  assert.ok(chrome.includes('Safepay card'));
  assert.ok(!chrome.includes('Stripe'));
});
check('landing topbar wraps on phones with nav on its own row', () => {
  assert.ok(landing.includes('cine-top-actions cine-nav'));
  assert.match(styles, /\.cine-topbar \{ flex-wrap: wrap; \}/);
  assert.match(styles, /\.cine-nav \{ order: 3; width: 100%;/);
});

console.log(`\n${passed} checks passed`);
