import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
assert.ok(css.includes('.ava-hero-voice .bubble.agent{background:#fff;color:#111'), 'Ava hero agent bubble dark text on white');
assert.ok(css.includes('.ava-hero-voice .bubble.user{background:#111;color:#fff}'), 'Ava hero user bubble white text on dark');
console.log('ava hero contrast ok');
