// Gap-hunt 2026-12-22af (batch B): AI Home guided builder + phone
// billing/setup. Confirmed gaps fixed:
//  1. Draft restore: a 'done' guided draft resurrected a nameless
//     "is ready" screen; a form-step draft with no industry/business
//     could create an agent for nobody; corrupt non-string fields
//     crashed .trim() on restore; duplicate webLines broke list keys.
//  2. Guided builder: onCreate/saveDone throw stranded Create
//     disabled forever; website-read/paste throw stranded the Read
//     button disabled; same-tick double click could double-create;
//     Create during a website read silently dropped the knowledge;
//     industry change mid-read restored the old facts; read errors
//     rendered at the card bottom (offscreen on mobile).
//  3. AI Home: corrupt chat-history records crashed every mount; an
//     in-flight ask also blocked build/finder prompts submitted by
//     Enter (send buttons stay disabled while asking, per 22t).
//  4. Phone wallet: before load (and after load failure) it showed
//     $0.00 + "calls paused" and live top-up buttons; top-up/pricing
//     network throws failed silently; pricing feedback rendered at
//     the panel top, offscreen from the Save button; negative
//     balance warning claimed $0.00; owner rate save hid partial
//     success; SIP username accepted "user:password".
// Run: node --test tests/gap-hunt-2026-12-22af.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const drafts = await import('../src/lib/drafts.ts');
const { balanceWarning } = await import('../src/lib/phoneBilling.ts');
const { validatePhoneSetup } = await import('../src/lib/phoneSetup.ts');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const aiHome = read('src/views/AIHome.tsx');
const phoneBillingUi = read('src/components/PhoneBilling.tsx');

function seedGuided(id, obj) {
  store.set(drafts.guidedDraftKey(id), JSON.stringify(obj));
}
const base = {
  step: 'form', industry: 'Salon & Beauty', businessName: 'Glow', agentName: 'Sarah',
  website: '', goal: 'Book appointments', webLines: [], webSource: 'website', pasteText: '',
};

// ---- 1. draft restore ----

test('done guided draft is dropped, not resurrected', () => {
  seedGuided('a', { ...base, step: 'done' });
  assert.equal(drafts.loadGuidedDraft('a'), null);
  assert.equal(store.has(drafts.guidedDraftKey('a')), false);
});

test('inconsistent step downgrades to first unanswered step, fields kept', () => {
  seedGuided('b', { ...base, industry: '', businessName: '' });
  const b = drafts.loadGuidedDraft('b');
  assert.equal(b.step, 'industry');
  assert.equal(b.agentName, 'Sarah');
  seedGuided('c', { ...base, businessName: '  ' });
  assert.equal(drafts.loadGuidedDraft('c').step, 'business');
  seedGuided('d', { ...base, step: 'business', industry: '' });
  assert.equal(drafts.loadGuidedDraft('d').step, 'industry');
  seedGuided('e', base);
  assert.equal(drafts.loadGuidedDraft('e').step, 'form');
});

test('corrupt non-string draft fields coerce instead of crashing', () => {
  seedGuided('f', {
    step: 'form', industry: 42, businessName: 'Glow', agentName: { x: 1 },
    website: null, goal: ['g'], webLines: ['Fact one', 'Fact one', 7, 'Fact two'],
    webSource: 'website', pasteText: 7,
  });
  const f = drafts.loadGuidedDraft('f');
  assert.equal(f.industry, '');
  assert.equal(f.agentName, '');
  assert.equal(f.goal, '');
  assert.equal(f.pasteText, '');
  assert.deepEqual(f.webLines, ['Fact one', 'Fact two']);
  store.set(drafts.formDraftKey('g'), JSON.stringify({
    clientId: 9, name: 'Sarah', industry: null, agentType: 'voice',
    voiceGoal: ['x'], chatbotGoal: 'Chat', firstMessage: 3, knowledge: 'Facts',
  }));
  const g = drafts.loadFormDraft('g');
  assert.equal(g.clientId, '');
  assert.equal(g.industry, 'Other');
  assert.equal(g.voiceGoal, '');
  assert.equal(g.firstMessage, '');
});

// ---- 2. guided builder wiring ----

test('create/read throws cannot strand disabled buttons', () => {
  assert.ok(aiHome.includes('creatingRef.current = true;'));
  assert.ok(aiHome.includes('if (creatingRef.current) return;'));
  assert.ok(aiHome.includes('A throw/rejection used to strand creating=true'));
  assert.ok(aiHome.includes("note: 'The website could not be read just now."));
  assert.ok(aiHome.includes('could not be turned into knowledge just now'));
});

test('create validates industry/business and waits for website read', () => {
  assert.ok(aiHome.includes("if (!industry.trim()) { setErr('Choose your industry first.'); setErrField(null); setStep('industry'); return; }"));
  // 2026-12-24be: junk business names rejected + field focused/marked
  assert.ok(aiHome.includes("fieldError('business', 'Please enter the real business name.')"));
  assert.ok(aiHome.includes('Still reading the website'));
  assert.ok(aiHome.includes("disabled={creating || webStatus === 'reading'}"));
  assert.ok(aiHome.includes('guidedReadMetaMatches(entry.meta, latestRef.current)'));
});

test('website-read errors render next to the Read button', () => {
  assert.equal(aiHome.split('{webErr && <p className="err small" role="alert" id="guided-web-err">{webErr}</p>}').length - 1, 1);
  assert.ok(aiHome.includes("{step === 'business' && err &&"));
});

// ---- 3. AI Home shell ----

test('chat history deep-validates corrupt records', () => {
  assert.ok(aiHome.includes('export function loadChatHistory'));
  assert.ok(aiHome.includes("m.role === 'user' || m.role === 'agent'"));
  assert.ok(aiHome.includes('typeof x.businessName === \'string\''));
});

test('in-flight ask does not dead-end build/finder prompts', () => {
  assert.ok(aiHome.includes('else if (!asking) { setMicHint(\'\'); void startAsk(text); }'));
  assert.equal(aiHome.split('disabled={asking}').length - 1, 4);
  assert.ok(aiHome.includes('if (askingRef.current) return;'));
});

// ---- 4. phone billing / setup ----

test('wallet balance unknown while loading or after load failure', () => {
  assert.ok(phoneBillingUi.includes('const loading = realMode && !billing && !loadError;'));
  assert.ok(phoneBillingUi.includes("loading ? 'Loading…' : balanceUnknown ? '—'"));
  assert.ok(phoneBillingUi.includes('{warning && !unavailable && !balanceUnknown &&'));
  assert.ok(phoneBillingUi.includes('disabled={busy || unavailable || loading}'));
  assert.ok(phoneBillingUi.includes('>Retry</button>'));
});

test('top-up/pricing throws surface an error, double-submit guarded', () => {
  assert.ok(phoneBillingUi.includes('Card top-up could not be started — nothing was charged.'));
  assert.ok(phoneBillingUi.includes('Top-up request could not be recorded'));
  assert.ok(phoneBillingUi.includes('Client pricing could not be saved — check your connection'));
  assert.ok((phoneBillingUi.match(/if \(busyRef\.current( \|\| loadingRates)?\) return;/g) ?? []).length >= 4);
  assert.ok(phoneBillingUi.includes('{pricingErr && <p className="err feedback-banner" role="alert">{pricingErr}</p>}'));
  assert.ok(phoneBillingUi.includes('Rates partly saved (${saved} of ${rates.length})'));
});

test('negative balance warning shows the real figure', () => {
  assert.match(balanceWarning(-500), /Wallet balance is -\$5\.00/);
  assert.match(balanceWarning(0), /Wallet balance is \$0\.00/);
  assert.match(balanceWarning(300), /low \(\$3\.00\)/);
  assert.equal(balanceWarning(5000), null);
});

test('SIP username rejects user:password paste', () => {
  const bad = validatePhoneSetup({
    kind: 'sip', agentId: 'a1', agentType: 'voice', country: 'United Kingdom',
    dialCode: '+44', existingNumber: '+44 20 7123 4567',
    sipHost: 'sip.provider.com', sipUsername: 'user:secretpass',
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('never the password')));
  const good = validatePhoneSetup({
    kind: 'sip', agentId: 'a1', agentType: 'voice', country: 'United Kingdom',
    dialCode: '+44', existingNumber: '+44 20 7123 4567',
    sipHost: 'sip.provider.com', sipUsername: 'user@provider.com',
  });
  assert.equal(good.ok, true);
});
