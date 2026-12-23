// Gap-hunt 2026-12-22y (Part A): public test-link loading states.
// Confirmed gap: loadPublicAgent returned null for BOTH a genuinely
// missing/paused-away agent and a temporary load failure (RPC/table
// error, knowledge/source sub-load error, unconfigured real mode),
// and a rejected load left the page on "Loading demo…" forever — so
// a visitor with a valid link was told "Demo not found" (or waited
// forever) on a network/DB hiccup, with no retry.
// Fix: loadPublicAgentResult distinguishes {bundle} / {missing:
// bundle+error both null} / {error}; TestLinkPage shows an honest
// "could not load, link may still be valid" card with Try again
// re-running the load. loadPublicAgent stays as the bundle-only
// wrapper so other callers (embed) keep their exact behaviour.
// Run: node --test tests/gap-hunt-2026-12-22y.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const real = read('src/lib/realData.ts');
const page = read('src/views/TestLinkPage.tsx');
const fn = real.slice(
  real.indexOf('export async function loadPublicAgentResult'),
  real.indexOf('export async function insertPublicLead'),
);

test('loader distinguishes load error from genuinely missing', () => {
  assert.match(fn, /export interface PublicAgentLoadResult/);
  // Unconfigured real mode is an error, not a missing link.
  assert.match(fn, /if \(!supabase\) return \{ bundle: null, error: 'Real mode is not configured\.' \}/);
  // RPC failure (other than pre-delta missing function) is an error.
  assert.match(fn, /if \(rpc\.error && !isMissingFunctionError\(rpc\.error\.message\)\) return \{ bundle: null, error: rpc\.error\.message \}/);
  // Fallback table read: error vs no row stay apart.
  assert.match(fn, /if \(error\) return \{ bundle: null, error: error\.message \};\s*\n\s*if \(!rawRow\) return \{ bundle: null, error: null \};/);
  // A thrown/rejected load becomes an error result, never a hang.
  assert.match(fn, /catch \(e\) \{\s*\n\s*return \{ bundle: null, error:/);
  // No path in the loader still collapses failure into plain null.
  assert.doesNotMatch(fn, /return null;/);
});

test('partial sub-load failures are errors, not a silently empty agent', () => {
  // Knowledge/sources: plain-retry failure propagates.
  assert.match(fn, /error: plain\.error \? plain\.error\.message : null/);
  assert.match(fn, /if \(knowledgeLoad\.error \|\| sourceLoad\.error\)/);
  // Seller pause check: real failure errors instead of showing a
  // possibly-paused seller live; pre-delta missing function ignored.
  assert.match(fn, /pauseCheck\.error && !isMissingFunctionError\(pauseCheck\.error\.message\)/);
});

test('paused and ready bundles still return as bundles, wrapper unchanged', () => {
  assert.match(fn, /sellerPaused: true,/);
  assert.match(fn, /sellerPaused: false,/);
  assert.match(
    fn,
    /export async function loadPublicAgent\(agentId: string\): Promise<PublicAgentBundle \| null> \{\s*\n\s*const \{ bundle \} = await loadPublicAgentResult\(agentId\);\s*\n\s*return bundle;/,
  );
});

test('test-link page: error card is honest and retry re-runs the load', () => {
  assert.match(page, /'loading' \| 'ready' \| 'missing' \| 'error'/);
  assert.match(page, /loadPublicAgentResult\(agentId\)/);
  assert.match(page, /\} else if \(error\) \{/);
  assert.match(page, /\.catch\(\(e\) => \{/);
  // Retry increments the attempt counter the effect depends on.
  assert.match(page, /\[agentId, demoSnapshot, loadAttempt\]/);
  assert.match(page, /onClick=\{\(\) => setLoadAttempt\(\(n\) => n \+ 1\)\}>Try again<\/button>/);
  // Error copy never claims the link is invalid; raw DB error is
  // logged for the seller/dev, never rendered to the visitor.
  const card = page.slice(page.indexOf("loadState === 'error'"), page.indexOf('Demo not found'));
  assert.match(card, /Demo could not load/);
  assert.match(card, /your link may still be valid/);
  assert.doesNotMatch(card, /not available|may be paused|link may be incorrect/);
  assert.doesNotMatch(card, /\{error\}/);
});

test('missing and paused cards keep their honest copy', () => {
  assert.match(page, /<h1>Demo not found<\/h1>/);
  assert.match(page, /The agent may be paused, or the link may be incorrect/);
  assert.match(page, /<h1>This demo is paused<\/h1>/);
  // Error branch renders before the missing card.
  assert.ok(page.indexOf("loadState === 'error'") < page.indexOf('Demo not found'));
});

test('embed page: same error vs missing split with retry (parent)', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /loadPublicAgentResult\(agentId\)/);
  assert.match(app, /setLoadState\(b \? 'ready' : error \? 'error' : 'missing'\)/);
  assert.match(app, /\[agentId, loadAttempt\]/);
  const card = app.slice(app.indexOf("loadState === 'error'"), app.indexOf('Chat unavailable'));
  assert.match(card, /Chat could not load/);
  assert.match(card, /your link may still be valid/);
  assert.match(card, /Try again/);
  assert.doesNotMatch(card, /link may be incorrect/);
});
