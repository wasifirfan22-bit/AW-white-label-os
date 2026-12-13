// Screen-test fails 2026-12-13: AI Home offline, seller landing link,
// brand draft restore. Pure helpers extracted from real source.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const proxy = readFileSync(join(root, 'supabase/functions/gemini-proxy/index.ts'), 'utf8');
const gemini = readFileSync(join(root, 'src/lib/gemini.ts'), 'utf8');
const dash = readFileSync(join(root, 'src/views/Dashboard.tsx'), 'utf8');
const drafts = readFileSync(join(root, 'src/lib/drafts.ts'), 'utf8');
let passed = 0;
const check = (n, fn) => { fn(); passed += 1; console.log(`ok - ${n}`); };

const start = proxy.indexOf('// --- abuse protections');
const end = proxy.indexOf('// --- end abuse protections ---');
const helpers = new Function(`${proxy.slice(start, end)}\nreturn { sanitizeHistoryTurns };`)();
check('history: leading agent greeting dropped, alternates', () => {
  const out = helpers.sanitizeHistoryTurns([
    { role: 'agent', text: 'Hello' }, { role: 'user', text: 'Hi' },
    { role: 'agent', text: 'Offline reply' }, { role: 'agent', text: 'again' },
    { role: 'user', text: 'next' },
  ]);
  assert.deepEqual(out.map(t => t.role), ['user', 'model', 'user']);
  assert.ok(out[1].text.includes('again'));
});
check('history: trailing model dropped so question merges clean', () => {
  const out = helpers.sanitizeHistoryTurns([{ role: 'user', text: 'a' }, { role: 'agent', text: 'b' }]);
  assert.deepEqual(out, [{ role: 'user', text: 'a' }]);
});
check('proxy: thinking budget 0, output budget raised', () => {
  assert.ok(proxy.includes('thinkingBudget: 0'));
  assert.ok(proxy.includes('maxOutputTokens: 1024'));
});
check('client: session lookup time-boxed, 401 anon retry, status recomputes', () => {
  assert.ok(gemini.includes('Promise.race'));
  assert.ok(gemini.includes('res.status === 401 && bearer !== config.anonKey'));
  assert.ok(gemini.includes("cachedGeminiStatus = 'failed'"));
  assert.ok(!gemini.includes('return cachedGeminiStatus ?? geminiConnectionStatus()'));
});
check('landing tab uses seller link, preview opens it in new tab', () => {
  assert.ok(dash.includes('const landingUrl = p.landingLink'));
  assert.ok(!dash.includes('const landingUrl = `${window.location.origin}'));
  assert.ok(dash.includes('href={landingUrl} target="_blank"'));
  assert.ok(dash.includes('landingLink={landingLink}'));
  assert.ok(!dash.includes('landingLink={signupLink}'));
});
check('brand draft helpers + LandingTab autosave/restore/clear', () => {
  for (const n of ['loadBrandDraft', 'saveBrandDraft', 'clearBrandDraft', 'BRAND_DRAFT_PREFIX']) assert.ok(drafts.includes(n), n);
  assert.ok(dash.includes('loadBrandDraft(draftId)'));
  assert.ok(dash.includes('saveBrandDraft(draftId, { name, shade, logoUrl })'));
  assert.ok(dash.includes('clearBrandDraft(draftId); setMsg'));
});
console.log(`${passed} checks passed`);
