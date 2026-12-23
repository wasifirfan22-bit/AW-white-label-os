// Gap-hunt 2026-12-22al (batch B): landing + Ava + marketing honesty.
// Confirmed gaps fixed:
//  1. Landing "Learn more" (white-label card) went to Pricing; blank
//     founding label rendered a trailing "· " (same bug Pricing fixed
//     17:23, still live on Landing and in Ava's fee answer); signed-in
//     Dashboard buttons were dead when no dashboard handler was passed.
//  2. Mic-unsupported browsers: orb/Talk stayed enabled promising
//     "Ready — tap the orb to talk" with no hint until after the tap;
//     the same mic error rendered twice (hero + Ava bubble area).
//  3. Ava send(): double tap / Enter+chip ran two sends off a stale
//     message list and wiped the first exchange; a thrown answer left
//     silence; chips/Send stayed live while answering.
//  4. Ava lead capture claimed "Your details have reached Wasif" while
//     the save callback is fire-and-forget (insert error only logged,
//     demo mode local-only); business-demo copy promised the lead goes
//     to "the seller"; phone check accepted 7 identical digits / >15.
//  5. Mic double-start: a fast second tap started a second recognition
//     session and orphaned the first (kept listening after stop);
//     language-toggle restart timer could reopen the mic after a manual
//     stop; auto-resume timer ignored a stop during Ava's reply.
//  6. Marketing: FAQ fee answer dropped the indicative qualifier;
//     "Keep exploring" on the playbook linked to itself; footer showed
//     Seller Login to signed-in sellers and a mailto for any string;
//     learn-more claimed Ava demos salon/clinic modes the hero does not
//     have; Ava knowledge pointed at "demo modes above"; voice library
//     promised pace control that does not exist; call-agent intro read
//     as live phone calls; cookie policy claimed stored sound pref.
// Run: node --test tests/gap-hunt-2026-12-22al.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildFaq, resolveMarketingSlug, MARKETING_PAGES, LEGAL_PAGES } from '../src/lib/marketing.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const landing = read('src/views/Landing.tsx');
const ava = read('src/components/LandingDemoAgent.tsx');
const marketingView = read('src/views/Marketing.tsx');
const marketingLib = read('src/lib/marketing.ts');
const chrome = read('src/components/SiteChrome.tsx');

// ---- 6. FAQ fee honesty (real logic) ----

test('FAQ fee answer carries the indicative qualifier when the fee is a fallback', () => {
  const indicative = buildFaq(69900, 5, 1, true).find((i) => i.q === 'How much does it cost?');
  assert.match(indicative.a, /Rs 69,900 Pakistani rupees per year \(indicative/);
  const firm = buildFaq(69900, 5, 1).find((i) => i.q === 'How much does it cost?');
  assert.match(firm.a, /Rs 69,900 Pakistani rupees per year\. That is the only platform fee/);
  assert.ok(marketingView.includes('buildFaq(fee, effectivePhonePriceUsd(settings), effectiveDomainPriceUsd(settings), yearlyFeeIsFallback(settings))'));
});

test('every footer/header marketing link resolves to a real page', () => {
  const hrefs = [...chrome.matchAll(/'#\/([a-z-]+)'/g)].map((m) => m[1]);
  assert.ok(hrefs.length >= 20);
  for (const slug of hrefs) {
    if (slug === 'pricing') continue; // own route, not a marketing page
    const canonical = resolveMarketingSlug(slug);
    assert.ok(canonical, `unresolved link #/${slug}`);
    assert.ok(
      MARKETING_PAGES[canonical] || LEGAL_PAGES[canonical] || ['faq', 'income-calculator'].includes(canonical),
      `no page body for #/${slug}`,
    );
  }
});

// ---- 1/2. landing ----

test('landing Learn more goes to white-label; founding label never blank; dashboard not dead', () => {
  assert.ok(landing.includes('<a className="cine-link" href="#/white-label">'));
  assert.ok(!landing.includes('onClick={goPricing}'));
  assert.ok(landing.includes("settings.foundingLabel?.trim() || 'Founding seller offer'"));
  assert.ok(ava.includes("settings.foundingLabel?.trim() || 'Founding seller offer'"));
  assert.ok(landing.includes('const showDashboard = signedIn && Boolean(onDashboard);'));
  assert.equal((landing.match(/\{showDashboard/g) ?? []).length, 2);
});

test('mic-unsupported browsers get a disabled orb/Talk and an up-front hint', () => {
  assert.ok(landing.includes('const [micSupported] = useState('));
  assert.ok(landing.includes('disabled={!micSupported}'));
  assert.ok(landing.includes('Voice input needs Chrome or Edge — Get Started or WhatsApp below still work'));
  // one mic-error line only: hero shows it, Ava suppresses its copy
  assert.ok(landing.includes('{orbError && <p className="voice-error" role="alert">{orbError}</p>}'));
  assert.ok(ava.includes('{micError && !onMicError && <p className="voice-error" role="alert">{micError}</p>}'));
});

// ---- 3/4. Ava send + lead ----

test('Ava send is single-flight, appends functionally, and answers a throw honestly', () => {
  assert.ok(ava.includes('if (!text || sendBusyRef.current) return;'));
  assert.ok(ava.includes('sendBusyRef.current = true;'));
  assert.ok(ava.includes('setMessages((m) => [...m, userMsg]);'));
  assert.ok(!ava.includes('setMessages(withUser);'));
  assert.ok(ava.includes('sendBusyRef.current = false;'));
  assert.ok(ava.includes('Sorry, I could not answer just now.'));
  assert.ok(ava.includes('disabled={typing} onClick={() => send(c)}'));
  assert.ok(ava.includes('disabled={typing} onClick={() => send()}'));
});

test('Ava lead capture never claims delivery it cannot confirm', () => {
  assert.ok(!ava.includes('Your details have reached Wasif'));
  assert.ok(ava.includes('your details are saved and our team will contact you'));
  assert.ok(ava.includes('only noted here as a sample and were not sent to our team'));
  assert.ok(ava.includes('I could not save your details just now.'));
  assert.ok(!ava.includes('this lead will go to the seller'));
  assert.ok(ava.includes('not sent to a real business'));
  // phone: 7-15 digits, not all the same digit
  assert.ok(ava.includes('digits.length < 7 || digits.length > 15'));
  assert.ok(ava.includes('/^(\\d)\\1+$/.test(digits)'));
});

// ---- 5. mic session safety ----

test('mic cannot double-start; stop cancels pending restarts and auto-resume', () => {
  assert.ok(ava.includes('if (recognitionRef.current) return;'));
  assert.ok(ava.includes('listeningRef.current = true;\n      setListening(true);'));
  assert.ok(ava.includes('if (recognitionRef.current === rec) recognitionRef.current = null;'));
  assert.ok(ava.includes('window.clearTimeout(micRestartTimerRef.current);'));
  assert.ok(ava.includes('micRestartTimerRef.current = window.setTimeout(() => startListeningRef.current(), 300);'));
  assert.equal((ava.match(/if \(!resumeMicRef\.current\) return;/g) ?? []).length, 2);
});

// ---- 6. marketing copy / chrome ----

test('marketing copy matches what actually exists; no self-link; footer state honest', () => {
  assert.ok(!marketingLib.includes('demos a salon, clinic, restaurant or gym agent'));
  assert.ok(!ava.includes('demo modes above'));
  assert.ok(!marketingLib.includes('adjust tone and pace'));
  assert.ok(marketingLib.includes('Browser test calls work today; real phone calls are Setup pending'));
  assert.ok(!marketingLib.includes('basic preferences such as sound on/off'));
  assert.ok(marketingView.includes("{slug !== 'playbook' && <a className=\"pill-btn outline\" href=\"#/playbook\">Seller playbook</a>}"));
  assert.ok(chrome.includes('signedIn && onDashboard'));
  assert.ok(chrome.includes('Open Dashboard'));
  assert.ok(chrome.includes('email-shaped'));
  assert.ok(landing.includes('signedIn={signedIn} onDashboard={onDashboard}'));
  assert.ok(marketingView.includes('signedIn={p.signedIn} onDashboard={p.onDashboard}'));
});
