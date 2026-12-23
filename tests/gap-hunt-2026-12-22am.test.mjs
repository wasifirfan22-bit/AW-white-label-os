// Gap-hunt 2026-12-22am (batch A): portal payment-links/chats load
// errors + Ava lead save confirmation.
// Confirmed gaps fixed:
//  1. listClientPaymentLinks (data.ts) and listClientChats
//     (chatPersist.ts) returned [] on any query error, so a failed
//     portal load looked exactly like "no payment links / no chats
//     yet" (the payment-links section did not even render). The
//     links loader also had no try/catch, so a rejected query only
//     reached a console.error in App. And the portal Try again
//     button never refetched these two sections (effect deps were
//     only [portalClientIds]).
//  2. Ava's lead reply could not confirm the save: App's
//     addPlatformLead was fire-and-forget void, so Ava said
//     "details noted here, confirm on WhatsApp" even when the
//     insert had actually succeeded — and the same words when it
//     had failed or was demo-only.
// Fix: both loaders resolve { data, failed } (raw error to console
// only; no Supabase / no client id = demo/local, not a failure),
// App tracks per-client failed flags, merges them into the
// portal's failed-sections notice, keeps last good rows on a
// failed refetch, and Try again refetches these sections too.
// addPlatformLead resolves 'saved' | 'demo' | 'failed' (no phantom
// local entry on failure) and Ava's reply matches the outcome.
// Run: node --test tests/gap-hunt-2026-12-22am.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dataTs = read('src/lib/data.ts');
const chatPersist = read('src/lib/chatPersist.ts');
const app = read('src/App.tsx');
const portal = read('src/views/ClientPortal.tsx');
const ava = read('src/components/LandingDemoAgent.tsx');
const landing = read('src/views/Landing.tsx');

// The lib modules use extensionless imports Node cannot resolve;
// extract the two loaders from the real source and run them against
// a fake Supabase client (types stripped, collaborators stubbed).
const linksSrc = dataTs
  .slice(
    dataTs.indexOf('export async function listClientPaymentLinks'),
    dataTs.indexOf('// ---------- Aggregate load'),
  )
  .replace(
    /export async function listClientPaymentLinks\(\s*clientId: string,\s*\): Promise<\{ links: PaymentLink\[\]; failed: boolean \}>/,
    'async function listClientPaymentLinks(clientId)',
  )
  .replace(' as PaymentLinkRow[]', '')
  .replace('rowList<PaymentLinkRow>(data)', 'rowList(data)');
assert.ok(!linksSrc.includes('Promise<{'), 'links loader signature stripped');
const makeLinksLoader = (supabase) =>
  new Function('supabase', 'paymentLinkRowToUi', 'rowList', `${linksSrc}\nreturn listClientPaymentLinks;`)(
    supabase,
    (r) => ({ id: r.id }),
    (rows) => (Array.isArray(rows) ? rows : []),
  );

const chatsSrc = chatPersist
  .slice(chatPersist.indexOf('export async function listClientChats'))
  .replace(
    /export async function listClientChats\(\s*clientId: string,\s*\): Promise<\{ chats: ChatMessage\[\]; failed: boolean \}>/,
    'async function listClientChats(clientId)',
  )
  .replace(' as ChatSessionRow[]', '');
assert.ok(!chatsSrc.includes('Promise<{'), 'chats loader signature stripped');
const makeChatsLoader = (supabase) =>
  new Function(
    'supabase',
    'MAX_CHAT_SESSIONS_LOADED',
    'chatRowsToRecord',
    `${chatsSrc}\nreturn listClientChats;`,
  )(supabase, 50, (rows) => ({ [rows[0]?.client_id]: rows.map((r) => r.messages).flat() }));

// Fake PostgREST chain: from().select().eq().order()[.limit()] resolves
// to the given result (or rejects).
function fakeSupabase(result) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return { from: () => chain };
}

async function quietly(fn) {
  const orig = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
}

// ---- 1. loader behaviour: failure is distinguishable from empty ----

test('payment links: query error and rejection report failed, empty does not', async () => {
  const errLoader = makeLinksLoader(fakeSupabase({ data: null, error: { message: 'boom' } }));
  assert.deepEqual(await quietly(() => errLoader('c1')), { links: [], failed: true });

  const rejectLoader = makeLinksLoader(fakeSupabase(Promise.reject(new Error('offline'))));
  assert.deepEqual(await quietly(() => rejectLoader('c1')), { links: [], failed: true });

  // Genuinely empty is NOT a failure — the empty state stays honest.
  const emptyLoader = makeLinksLoader(fakeSupabase({ data: [], error: null }));
  assert.deepEqual(await emptyLoader('c1'), { links: [], failed: false });

  const okLoader = makeLinksLoader(fakeSupabase({ data: [{ id: 'l1' }], error: null }));
  assert.deepEqual(await okLoader('c1'), { links: [{ id: 'l1' }], failed: false });
});

test('chats: query error and rejection report failed, empty does not', async () => {
  const errLoader = makeChatsLoader(fakeSupabase({ data: null, error: { message: 'boom' } }));
  assert.deepEqual(await quietly(() => errLoader('c1')), { chats: [], failed: true });

  const rejectLoader = makeChatsLoader(fakeSupabase(Promise.reject(new Error('offline'))));
  assert.deepEqual(await quietly(() => rejectLoader('c1')), { chats: [], failed: true });

  const emptyLoader = makeChatsLoader(fakeSupabase({ data: [], error: null }));
  assert.deepEqual(await emptyLoader('c1'), { chats: [], failed: false });

  const okLoader = makeChatsLoader(fakeSupabase({
    data: [{ client_id: 'c1', messages: [{ role: 'user', text: 'hi', at: '' }] }],
    error: null,
  }));
  assert.deepEqual(await okLoader('c1'), {
    chats: [{ role: 'user', text: 'hi', at: '' }],
    failed: false,
  });
});

test('demo/local mode is not a failure: no supabase or no client id', async () => {
  assert.deepEqual(await makeLinksLoader(null)('c1'), { links: [], failed: false });
  assert.deepEqual(await makeChatsLoader(null)('c1'), { chats: [], failed: false });
  const sb = fakeSupabase({ data: [{ id: 'l1' }], error: null });
  assert.deepEqual(await makeLinksLoader(sb)(''), { links: [], failed: false });
  assert.deepEqual(await makeChatsLoader(sb)(''), { chats: [], failed: false });
});

test('raw DB errors go to the console only, never into the result', () => {
  for (const src of [dataTs, chatPersist]) {
    assert.ok(src.includes("console.error('Portal"), 'loader logs raw error');
    assert.ok(!src.includes('failed: error'), 'error object not returned to UI');
  }
});

// ---- 2. App + portal surfacing ----

test('App tracks failed flags, keeps last good rows, retry refetches', () => {
  assert.ok(app.includes('const [portalLinksFailed, setPortalLinksFailed]'));
  assert.ok(app.includes('const [portalChatsFailed, setPortalChatsFailed]'));
  assert.ok(app.includes('listClientPaymentLinks(clientId).then(({ links, failed })'));
  assert.ok(app.includes('listClientChats(clientId).then(({ chats, failed })'));
  // A failed refetch does not blank rows already on screen.
  assert.ok(app.includes('if (!failed) setPortalLinks('));
  assert.ok(app.includes('if (!failed) setPortalChats('));
  // Try again (portal + preview retry counters) refetches these too.
  assert.ok(app.includes('}, [portalClientIds, portalRetry, previewRetry]);'));
  // Both portal renders merge the extra sections into the notice.
  assert.ok(app.includes('function portalFailedSections(bundle: PortalBundle)'));
  assert.ok(app.includes("portalChatsFailed[bundle.client.id] ? ['chats' as const] : []"));
  assert.ok(app.includes("portalLinksFailed[bundle.client.id] ? ['paymentLinks' as const] : []"));
  assert.ok(app.includes('failedSections={portalFailedSections(previewBundle)}'));
  assert.ok(app.includes('failedSections={portalFailedSections(portalBundle)}'));
});

test('portal copy: failed chats/payment-links never read as empty', () => {
  assert.ok(portal.includes("failedSections?: (PortalSection | 'chats' | 'paymentLinks')[];"));
  assert.ok(portal.includes("chats: 'chat transcripts',"));
  assert.ok(portal.includes("paymentLinks: 'payment links',"));
  assert.ok(portal.includes("failed.has('chats')"));
  assert.ok(portal.includes('Your chat transcripts could not be loaded. Please use Try again above.'));
  assert.ok(portal.includes("failed.has('paymentLinks')"));
  assert.ok(portal.includes('Your payment links could not be loaded. Please use Try again above'));
  // Genuine empty states unchanged for sections that loaded fine.
  assert.ok(portal.includes('No chats yet. When a visitor chats with your website chatbot'));
  // Demo/local portal passes no failedSections and is unchanged.
  assert.ok(portal.includes('onRetryLoad?: () => void;'));
});

// ---- 3. Ava lead save confirmation ----

test('addPlatformLead resolves saved/demo/failed, no phantom on failure', () => {
  assert.ok(app.includes("): Promise<'saved' | 'demo' | 'failed'> {"));
  assert.ok(app.includes('const { error } = await insertPlatformLead(name, phone, interest);'));
  // Failure returns before the local prepend — no phantom entry.
  const body = app.slice(app.indexOf('async function addPlatformLead'));
  assert.ok(body.indexOf("return 'failed';") < body.indexOf('setState((s) => ({'));
  assert.ok(body.includes("return isRealMode ? 'saved' : 'demo';"));
  assert.ok(app.includes("console.error('Platform lead insert failed:', error);"));
});

test('Ava reply matches the real outcome; old unconfirmed copy gone', () => {
  assert.ok(ava.includes(") => Promise<'saved' | 'demo' | 'failed'> | void;"));
  assert.ok(ava.includes('outcome = await onPlatformLead(leadName, text,'));
  assert.ok(ava.includes("if (outcome === 'saved')"));
  assert.ok(ava.includes('your details are saved and our team will contact you on this number.'));
  assert.ok(ava.includes("} else if (outcome === 'demo')"));
  assert.ok(ava.includes('only noted here as a sample and were not sent to our team.'));
  // Failed/unconfirmed: honest, retry stays armed, WhatsApp fallback.
  assert.ok(ava.includes('I could not save your details just now. Please try your number once more'));
  assert.ok(!ava.includes('your details are noted here. To confirm they reached us'));
  assert.ok(!ava.includes('Your details have reached Wasif'));
  // Landing passes App's handler through unchanged (runtime promise
  // reaches Ava even though Landing's prop type says void).
  assert.ok(landing.includes('onPlatformLead={onPlatformLead}'));
  // Name/phone are not persisted across navigation (Wasif decision);
  // the only localStorage write in Ava is the recognition language.
  assert.deepEqual(
    [...ava.matchAll(/localStorage\.setItem\('([^']+)'/g)].map((m) => m[1]),
    ['ava-rec-lang'],
  );
});
