// Gap audit 2026-12-12: phone attach + chatbot editability fixes.
// Run: node tests/gap-audit-2026-12-12.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('forwarding code targets agent number, never own number', () => {
  const d = read('src/views/Dashboard.tsx');
  assert.ok(d.includes("'*72<agent-number>'"));
  assert.ok(d.includes("'**21*<agent-number>#'"));
  assert.ok(!d.includes('fwdTarget'));
});

check('saved phone setups are deletable', () => {
  assert.ok(read('src/views/Dashboard.tsx').includes('aw_phone_setups'));
  assert.ok(read('src/views/Dashboard.tsx').includes('>Delete</button>'));
});

check('bot builder fields persist in widget_settings jsonb (real mode)', () => {
  const data = read('src/lib/data.ts');
  assert.ok(data.includes('bot: {'));
  assert.ok(data.includes('botPersonality: parseWidget'));
  const real = read('src/lib/realData.ts');
  assert.ok(real.includes('botGoal: parseWidget'));
});

check('chatbot brain uses personality/additional info/answer style', () => {
  const c = read('src/lib/chatbot.ts');
  assert.ok(c.includes('Chatbot personality:'));
  assert.ok(c.includes('Additional business information:'));
  assert.ok(c.includes('Answer style:'));
});

check('no reference name in product code', () => {
  for (const p of ['src/views/Dashboard.tsx', 'src/lib/chatbot.ts', 'src/lib/data.ts']) {
    assert.ok(!/afaq/i.test(read(p)), p);
  }
});

console.log(`\n${passed}/5 PASS`);
