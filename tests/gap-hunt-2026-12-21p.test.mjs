// Gap-hunt 2026-12-21 17:23 PKT — queue C+E (draft loss, last forms).
// C: Settings non-sensitive edits lost on tab switch/reload.
// E: Studio KB/contact/action sub-forms outside the studio draft.
// Security: payment details + own AI key must NEVER enter a draft.
// Run: node tests/gap-hunt-2026-12-21p.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  pickSettingsDraft, pickStudioSubformDraft, studioSubformDraftIsEmpty,
} from '../src/lib/drafts.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

check('settings picker is an allow-list — payment/key fields stripped', () => {
  const d = pickSettingsDraft({
    brandName: 'Glow', logoUrl: 'https://x/logo.png', accent: '#111111',
    calEmail: 'a@b.com', domain: 'agents.glow.com', waNumber: '+92 300 1',
    payAccountNumber: 'PK00SECRET', payJazzcash: '0300', payBankName: 'Bank',
    payAccountTitle: 'Glow', payEasypaisa: '0345', ownKey: 'AQ.secret',
  });
  assert.deepEqual(Object.keys(d).sort(),
    ['accent', 'brandName', 'calEmail', 'domain', 'logoUrl', 'waNumber']);
  assert.equal(JSON.stringify(d).includes('SECRET'), false);
  assert.equal(JSON.stringify(d).includes('AQ.'), false);
});

check('settings picker coerces junk and drops oversized logo only', () => {
  const d = pickSettingsDraft({ brandName: 42, logoUrl: 'x'.repeat(700_001), domain: 'a.com' });
  assert.equal(d.brandName, '');
  assert.equal(d.logoUrl, '');
  assert.equal(d.domain, 'a.com');
  assert.deepEqual(pickSettingsDraft(null),
    { brandName: '', logoUrl: '', accent: '', calEmail: '', domain: '', waNumber: '' });
});

check('subform picker validates kbMode and kbEditId', () => {
  const d = pickStudioSubformDraft({ kbMode: 'evil', kbEditId: 7, srcBody: 'Haircut Rs 800' });
  assert.equal(d.kbMode, 'list');
  assert.equal(d.kbEditId, null);
  assert.equal(d.srcBody, 'Haircut Rs 800');
  assert.equal(pickStudioSubformDraft({ kbMode: 'text' }).kbMode, 'text');
});

check('subform empty detection clears only a truly empty form', () => {
  assert.equal(studioSubformDraftIsEmpty(pickStudioSubformDraft(null)), true);
  assert.equal(studioSubformDraftIsEmpty(pickStudioSubformDraft({ contactName: 'Sara' })), false);
  assert.equal(studioSubformDraftIsEmpty(pickStudioSubformDraft({ kbMode: 'url' })), false);
  assert.equal(studioSubformDraftIsEmpty(pickStudioSubformDraft({ kbEditId: 's1' })), false);
});

check('SettingsTab restores/autosaves/clears the non-sensitive draft', () => {
  const d = src('src/views/Dashboard.tsx');
  assert.ok(d.includes("loadTabDraft<Record<string, unknown>>('settings', p.sellerId)"));
  assert.ok(d.includes("saveTabDraft('settings', p.sellerId,"));
  assert.ok(d.includes("pickSettingsDraft({ brandName, logoUrl, accent, calEmail, domain, waNumber })"));
  assert.ok(d.includes("if (ok !== false) clearTabDraft('settings', p.sellerId)"));
  // Payment + key state must not be in the autosaved object.
  const seg = d.slice(d.indexOf("saveTabDraft('settings'"), d.indexOf("saveTabDraft('settings'") + 300);
  for (const bad of ['payJazzcash', 'payAccountNumber', 'ownKey']) assert.ok(!seg.includes(bad), bad);
});

check('Studio sub-forms use their own scope, survive agent Save clear', () => {
  const s = src('src/components/AgentStudio.tsx');
  assert.ok(s.includes("loadTabDraft<Record<string, unknown>>('studio-subforms', a.id)"));
  assert.ok(s.includes("saveTabDraft('studio-subforms', a.id,"));
  assert.ok(s.includes('capStudioText(sub.srcBody'));
  assert.ok(s.includes('capStudioText(sub.contactName'));
  assert.ok(s.includes('capStudioText(sub.kbPaste'));
  // kb edit restore only when the source still exists.
  assert.ok(s.includes('p.sources.some((x) => x.id === sub.kbEditId)'));
  // Main Save still clears only the main studio draft.
  assert.ok(s.includes('clearStudioDraft(a.id)'));
  assert.ok(!s.includes("clearTabDraft('studio-subforms'"));
});

console.log(`gap-hunt-2026-12-21p: ${passed}/${passed} PASS`);
