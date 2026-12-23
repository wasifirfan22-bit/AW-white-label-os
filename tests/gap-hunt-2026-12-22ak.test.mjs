// Gap-hunt 2026-12-22ak (batch A): client portal load errors.
// Confirmed gaps fixed:
//  1. loadPortalData never checked query errors: a failed section
//     became an empty list, so the portal showed false empty states
//     ("No agent created yet", "No leads yet", "No subscription
//     record yet"…) when the load had actually failed. Partial
//     failure (one table down, rest fine) was indistinguishable.
//  2. A rejected portal load (network drop) had no .catch in App:
//     "Loading your portal…" stayed up forever, no retry anywhere.
//  3. Seller preview: a failed clients read became null, i.e. a
//     false "Client portal not found".
// Fix: settlePortalSection per section + failedSections on the
// bundle, honest "could not be loaded" copy per failed section with
// a Try again that really refetches, error gates with retry in App,
// raw DB errors stay in the console (never on the client's screen).
// Demo/local portal passes no failedSections and is unchanged.
// Run: node --test tests/gap-hunt-2026-12-22ak.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const realData = read('src/lib/realData.ts');
const app = read('src/App.tsx');
const portal = read('src/views/ClientPortal.tsx');

// realData.ts has extensionless imports Node cannot resolve; extract
// the pure helper from the real source and run it (types stripped).
const helperSrc = realData.slice(
  realData.indexOf('export async function settlePortalSection'),
  realData.indexOf('interface CallRow'),
).replace(
  /export async function settlePortalSection<T>\(\s*section: PortalSection,\s*query: PromiseLike<\{ data: T; error: unknown \}>,\s*\): Promise<PortalSectionOutcome<T>>/,
  'async function settlePortalSection(section, query)',
);
assert.ok(!helperSrc.includes('PortalSectionOutcome'), 'helper signature stripped');
const settlePortalSection = new Function(`${helperSrc}\nreturn settlePortalSection;`)();

// ---- 1. settle logic (real behaviour, fake queries) ----

test('ok query passes data through, not failed (incl. genuinely empty)', async () => {
  assert.deepEqual(
    await settlePortalSection('leads', Promise.resolve({ data: [{ id: 1 }], error: null })),
    { section: 'leads', data: [{ id: 1 }], failed: false },
  );
  // A real empty result is NOT a failure — empty states stay honest.
  assert.deepEqual(
    await settlePortalSection('leads', Promise.resolve({ data: [], error: null })),
    { section: 'leads', data: [], failed: false },
  );
  assert.deepEqual(
    await settlePortalSection('subscription', Promise.resolve({ data: null, error: null })),
    { section: 'subscription', data: null, failed: false },
  );
});

test('query error marks the section failed, data dropped', async () => {
  const out = await settlePortalSection('agents', Promise.resolve({
    data: null,
    error: { message: 'relation "agents" does not exist', code: '42P01' },
  }));
  assert.deepEqual(out, { section: 'agents', data: null, failed: true });
});

test('rejected query (network drop) marks failed instead of throwing', async () => {
  const out = await settlePortalSection('calls', Promise.reject(new Error('Failed to fetch')));
  assert.deepEqual(out, { section: 'calls', data: null, failed: true });
});

test('partial failure: only the failed sections are reported', async () => {
  const outcomes = await Promise.all([
    settlePortalSection('agents', Promise.resolve({ data: [1], error: null })),
    settlePortalSection('leads', Promise.resolve({ data: null, error: { message: 'x' } })),
    settlePortalSection('bookings', Promise.reject(new Error('offline'))),
    settlePortalSection('support', Promise.resolve({ data: [], error: null })),
  ]);
  assert.deepEqual(
    outcomes.filter((r) => r.failed).map((r) => r.section),
    ['leads', 'bookings'],
  );
  // Sections that loaded keep their real data.
  assert.deepEqual(outcomes[0].data, [1]);
});

// ---- 2. loadPortalData wiring ----

test('all six portal queries settle with their section names', () => {
  for (const section of ['agents', 'leads', 'bookings', 'support', 'calls', 'subscription']) {
    assert.ok(realData.includes(`settlePortalSection('${section}',`), section);
  }
  assert.ok(realData.includes('failedSections: PortalSection[];'));
  assert.ok(realData.includes('.filter((r) => r.failed)'));
  // Optional sections stay best-effort (delta not run yet is not a
  // client-facing load failure): recordings + phone usage unchanged.
  assert.ok(realData.includes('/* column missing — recordings stay unavailable, calls unaffected */'));
  assert.ok(realData.includes('/* usage cost unavailable — portal unaffected */'));
});

test('seller preview: failed clients read throws, missing row is null', () => {
  const body = realData.slice(realData.indexOf('export async function loadSellerClientPortal'));
  assert.ok(body.includes('const { data: row, error } = await supabase'));
  assert.ok(body.indexOf('if (error) throw error;') < body.indexOf('if (!clientRow) return null;'));
});

// ---- 3. App: no stuck loading, retry really refetches ----

test('portal + preview loads catch rejection into an error gate', () => {
  assert.ok(app.includes("useState<'unknown' | 'ready' | 'none' | 'error'>('unknown')"));
  assert.ok(app.includes("console.error('Client portal load failed:', e);"));
  assert.ok(app.includes("setPortalGate('error');"));
  assert.ok(app.includes("console.error('Client portal preview load failed:', e);"));
  assert.ok(app.includes("setPreviewGate('error');"));
  assert.ok(app.includes('<h2>Your portal could not be loaded</h2>'));
  assert.ok(app.includes('<h2>Client portal could not be loaded</h2>'));
  // Raw error text is never rendered to the client.
  assert.ok(!app.includes('{portalError}'));
});

test('Try again bumps a retry counter in the load effect deps', () => {
  assert.ok(app.includes('onClick={() => setPortalRetry((n) => n + 1)}>Try again</button>'));
  assert.ok(app.includes('onClick={() => setPreviewRetry((n) => n + 1)}>Try again</button>'));
  assert.ok(app.includes('}, [screen.kind, session, clientGate, clientRow, portalRetry]);'));
  assert.ok(app.includes("session, role, previewRetry]);"));
  // Partial-failure retry inside the portal refetches the same way.
  assert.ok(app.includes('failedSections={portalFailedSections(portalBundle)}'));
  assert.ok(app.includes('onRetryLoad={() => setPortalRetry((n) => n + 1)}'));
  assert.ok(app.includes('failedSections={portalFailedSections(previewBundle)}'));
  assert.ok(app.includes('onRetryLoad={() => setPreviewRetry((n) => n + 1)}'));
});

// ---- 4. portal copy: failed section never reads as empty ----

test('failed sections say could-not-load, real empty copy kept', () => {
  for (const label of ['your agents', 'leads', 'bookings', 'support messages', 'calls', 'billing']) {
    assert.ok(portal.includes(`: '${label}',`) || portal.includes(`: '${label}'`), label);
  }
  assert.ok(portal.includes('<strong>Some of your portal information could not be loaded</strong>'));
  assert.ok(portal.includes('that does not mean your data is gone'));
  for (const section of ['agents', 'calls', 'bookings', 'subscription', 'leads', 'support']) {
    assert.ok(portal.includes(`failed.has('${section}')`), section);
  }
  assert.ok(portal.includes('Your agents could not be loaded.'));
  assert.ok(portal.includes('Your subscription could not be loaded.'));
  // Genuine empty states unchanged for sections that loaded fine.
  assert.ok(portal.includes('No agent created yet. Your seller will set one up for you.'));
  assert.ok(portal.includes('No leads yet.'));
  assert.ok(portal.includes('No subscription record yet'));
  // Setup-pending honesty untouched.
  assert.ok(portal.includes('Real phone calls are Setup pending'));
});

test('demo/local portal unaffected: props optional, banner gated', () => {
  assert.ok(portal.includes("failedSections?: (PortalSection | 'chats' | 'paymentLinks')[];"));
  assert.ok(portal.includes('onRetryLoad?: () => void;'));
  assert.ok(portal.includes("const failed = new Set<PortalSection | 'chats' | 'paymentLinks'>(failedSections ?? []);"));
  assert.ok(portal.includes('{failed.size > 0 && ('));
});
