// Regression 2026-12-13: gemini-2.5-flash / -lite / gemini-2.0-flash return
// provider 404 ("no longer available to new users") for the AQ. key.
// Live-verified 200: gemini-3.5-flash-lite, gemini-3.1-flash-lite,
// gemini-flash-lite-latest. No retired model may remain callable anywhere.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const retired = ['gemini-2.5-flash', 'gemini-2.0-flash'];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|sql)$/.test(name)) {
      const src = readFileSync(p, 'utf8');
      for (const m of retired) assert.ok(!src.includes(m), `${p} still references retired ${m}`);
    }
  }
}
walk(join(root, 'src'));
walk(join(root, 'supabase'));

const proxy = readFileSync(join(root, 'supabase/functions/gemini-proxy/index.ts'), 'utf8');
assert.ok(proxy.includes("const DEFAULT_MODEL = 'gemini-3.5-flash-lite'"));
assert.ok(proxy.includes("'gemini-3.1-flash-lite'"));
const client = readFileSync(join(root, 'src/lib/gemini.ts'), 'utf8');
assert.ok(client.includes("DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-3.5-flash-lite'"));
console.log('model-404 regression: PASS');
