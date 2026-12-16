// Webhook live-delivery tests: SSRF guard cases, event matching, payload
// shape, secret scrubbing, and the client helper's honest outcomes
// (demo no-op, no session, delivered / partial / failed / no match).
// The Edge Function itself is Deno-only, so its contract is pinned by
// reading its source: authenticated-user resolution, DB-loaded targets
// (never a client-supplied URL), HMAC header, no-redirect, timeout.
// Run: node tests/webhook-delivery.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Demo mode for the import: no Supabase env => supabase client is null.
delete process.env.VITE_SUPABASE_URL;
delete process.env.VITE_SUPABASE_ANON_KEY;

const {
  buildWebhookPayload, fireWebhookEvent, isSafeWebhookUrl,
  scrubWebhookData, webhookMatchesEvent, WEBHOOK_DELIVERY_EVENTS,
  MAX_WEBHOOK_DATA_JSON_CHARS,
} = await import('../src/lib/webhooks.ts');

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

// ---- SSRF guard: allowed public https endpoints ----
await check('SSRF guard allows public https webhook URLs', () => {
  for (const url of [
    'https://hooks.example.com/webhook/abc',
    'https://n8n.example.com:5678/webhook/xyz',
    'https://example.com./hook', // trailing-dot FQDN
    'https://8.8.8.8/hook', // public IP literal
    'https://[2606:4700:4700::1111]/hook', // public IPv6 literal
    'https://sub.domain.example.co.uk/path?q=1',
  ]) assert.equal(isSafeWebhookUrl(url), true, url);
});

// ---- SSRF guard: everything internal / non-https is refused ----
await check('SSRF guard blocks http, credentials, localhost and intranet names', () => {
  for (const url of [
    'http://hooks.example.com/hook', // not https
    'ftp://hooks.example.com/hook',
    'https://user:pass@hooks.example.com/hook', // embedded credentials
    'https://localhost/hook',
    'https://localhost:5678/hook',
    'https://app.localhost/hook',
    'https://printer.local/hook',
    'https://db.internal/hook',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://intranet/hook', // single-label host
    'https://metadata/hook',
    'https://instance-data/hook',
    'https://server.lan/hook',
    'https://hidden.onion/hook',
    'not a url',
    '',
    null,
    undefined,
    42,
  ]) assert.equal(isSafeWebhookUrl(url), false, String(url));
});

await check('SSRF guard blocks private / loopback / metadata IPv4 ranges', () => {
  for (const url of [
    'https://127.0.0.1/hook',
    'https://127.5.0.9/hook',
    'https://0.0.0.0/hook',
    'https://0.1.2.3/hook',
    'https://10.0.0.5/hook',
    'https://172.16.0.1/hook',
    'https://172.31.255.255/hook',
    'https://192.168.1.1/hook',
    'https://169.254.169.254/latest/meta-data/', // cloud metadata
    'https://100.64.0.1/hook', // CGNAT
    'https://100.127.0.1/hook',
    'https://192.0.0.1/hook',
    'https://192.0.2.10/hook', // TEST-NET-1
    'https://198.51.100.10/hook', // TEST-NET-2
    'https://203.0.113.10/hook', // TEST-NET-3
    'https://198.18.0.1/hook', // benchmarking
    'https://224.0.0.1/hook', // multicast
    'https://255.255.255.255/hook',
  ]) assert.equal(isSafeWebhookUrl(url), false, url);
  // Just outside the private ranges stays allowed.
  assert.equal(isSafeWebhookUrl('https://172.32.0.1/hook'), true);
  assert.equal(isSafeWebhookUrl('https://100.128.0.1/hook'), true);
  assert.equal(isSafeWebhookUrl('https://192.169.0.1/hook'), true);
});

await check('SSRF guard blocks exotic IPv4 spellings the URL parser normalises', () => {
  for (const url of [
    'https://0x7f000001/hook', // hex 127.0.0.1
    'https://2130706433/hook', // decimal 127.0.0.1
    'https://0177.0.0.1/hook', // octal
    'https://127.1/hook', // short form
  ]) assert.equal(isSafeWebhookUrl(url), false, url);
});

await check('SSRF guard blocks private / loopback / mapped IPv6 ranges', () => {
  for (const url of [
    'https://[::1]/hook',
    'https://[::]/hook',
    'https://[fe80::1]/hook', // link-local
    'https://[febf::1]/hook',
    'https://[fc00::1]/hook', // unique-local
    'https://[fd12:3456::1]/hook',
    'https://[ff02::1]/hook', // multicast
    'https://[2001:db8::1]/hook', // documentation
    'https://[::ffff:127.0.0.1]/hook', // IPv4-mapped loopback
    'https://[::ffff:7f00:1]/hook',
    'https://[::ffff:a9fe:a9fe]/hook', // mapped 169.254.169.254
    'https://[64:ff9b::a9fe:a9fe]/hook', // NAT64-embedded metadata IP
  ]) assert.equal(isSafeWebhookUrl(url), false, url);
  assert.equal(isSafeWebhookUrl('https://[::ffff:808:808]/hook'), true); // mapped 8.8.8.8
});

// ---- event matching ----
await check('event matching: active + subscribed only', () => {
  const hook = { active: true, events: ['lead_captured', 'payment_paid'] };
  assert.equal(webhookMatchesEvent(hook, 'lead_captured'), true);
  assert.equal(webhookMatchesEvent(hook, 'payment_paid'), true);
  assert.equal(webhookMatchesEvent(hook, 'call_ended'), false);
  assert.equal(webhookMatchesEvent(hook, 'booking_created'), false);
  assert.equal(webhookMatchesEvent({ ...hook, active: false }, 'lead_captured'), false);
  assert.equal(webhookMatchesEvent({ active: true, events: [] }, 'lead_captured'), false);
  assert.deepEqual(
    [...WEBHOOK_DELIVERY_EVENTS].sort(),
    ['booking_created', 'call_ended', 'lead_captured', 'payment_paid'],
  );
});

// ---- payload shape + secret scrubbing ----
await check('payload shape is exactly {event, created_at, data}', () => {
  const payload = buildWebhookPayload(
    'lead_captured',
    { leadId: 'l1', name: 'Ayesha', phone: '+14155550123' },
    new Date('2026-12-12T10:00:00.000Z'),
  );
  assert.deepEqual(Object.keys(payload).sort(), ['created_at', 'data', 'event']);
  assert.equal(payload.event, 'lead_captured');
  assert.equal(payload.created_at, '2026-12-12T10:00:00.000Z');
  assert.deepEqual(payload.data, { leadId: 'l1', name: 'Ayesha', phone: '+14155550123' });
});

await check('secret-looking keys are stripped at every level, data kept', () => {
  const scrubbed = scrubWebhookData({
    amountUsd: 249,
    token: 'pay-token',
    api_key: 'k',
    nested: { password: 'p', accessToken: 't', keep: 'yes' },
    list: [{ secret: 's', id: 1 }],
    authorization: 'Bearer x',
  });
  assert.deepEqual(scrubbed, {
    amountUsd: 249,
    nested: { keep: 'yes' },
    list: [{ id: 1 }],
  });
});

// ---- client helper honest outcomes ----
function fakeClient({ session = { user: { id: 'u1' } }, reply = null, error = null } = {}) {
  const calls = [];
  return {
    calls,
    auth: { getSession: async () => ({ data: { session } }) },
    functions: {
      invoke: async (name, options) => {
        calls.push({ name, body: options.body });
        return { data: reply, error };
      },
    },
  };
}

await check('demo mode is a no-op that says so (never a fake delivery)', async () => {
  const res = await fireWebhookEvent('lead_captured', { leadId: 'l1' });
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'demo_mode');
  assert.equal(res.attempted, 0);
  assert.equal(res.delivered, 0);
});

await check('no session: skipped, function never invoked', async () => {
  const client = fakeClient({ session: null });
  const res = await fireWebhookEvent('lead_captured', {}, { client });
  assert.equal(res.reason, 'not_signed_in');
  assert.equal(res.skipped, true);
  assert.equal(client.calls.length, 0);
});

await check('oversized data: skipped before any call', async () => {
  const client = fakeClient();
  const res = await fireWebhookEvent(
    'lead_captured',
    { blob: 'x'.repeat(MAX_WEBHOOK_DATA_JSON_CHARS + 1) },
    { client },
  );
  assert.equal(res.reason, 'data_too_large');
  assert.equal(client.calls.length, 0);
});

await check('delivered: invokes webhook-deliver with {event, scrubbed data} only', async () => {
  const client = fakeClient({
    reply: {
      event: 'payment_paid', attempted: 2, delivered: 2, failed: 0,
      results: [
        { webhook_id: 'w1', delivered: true, status: 200 },
        { webhook_id: 'w2', delivered: true, status: 204 },
      ],
    },
  });
  const res = await fireWebhookEvent(
    'payment_paid',
    { paymentLinkId: 'p1', amountUsd: 249, token: 'must-not-send' },
    { client },
  );
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'delivered');
  assert.equal(res.attempted, 2);
  assert.equal(res.delivered, 2);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].name, 'webhook-deliver');
  // No URL is ever sent from the client — destinations are DB-loaded.
  assert.deepEqual(Object.keys(client.calls[0].body).sort(), ['data', 'event']);
  assert.deepEqual(client.calls[0].body.data, { paymentLinkId: 'p1', amountUsd: 249 });
});

await check('no matching webhooks: honest attempted 0, not a success', async () => {
  const client = fakeClient({
    reply: { event: 'booking_created', attempted: 0, delivered: 0, failed: 0, results: [] },
  });
  const res = await fireWebhookEvent('booking_created', { bookingId: 'b1' }, { client });
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'no_matching_webhooks');
});

await check('partial and total failure are reported as failures', async () => {
  const partial = fakeClient({
    reply: {
      attempted: 2, delivered: 1, failed: 1,
      results: [
        { webhook_id: 'w1', delivered: true, status: 200 },
        { webhook_id: 'w2', delivered: false, status: 500, error: 'http_error' },
      ],
    },
  });
  const resP = await fireWebhookEvent('call_ended', {}, { client: partial });
  assert.equal(resP.ok, false);
  assert.equal(resP.reason, 'partial_failure');
  assert.equal(resP.results[1].status, 500);

  const failed = fakeClient({
    reply: {
      attempted: 1, delivered: 0, failed: 1,
      results: [{ webhook_id: 'w1', delivered: false, status: null, error: 'timeout' }],
    },
  });
  const resF = await fireWebhookEvent('call_ended', {}, { client: failed });
  assert.equal(resF.ok, false);
  assert.equal(resF.reason, 'all_failed');
});

await check('function error / thrown invoke never throws to the caller', async () => {
  const errClient = fakeClient({ error: { message: 'Function not found' } });
  const res = await fireWebhookEvent('lead_captured', {}, { client: errClient });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'function_error');
  assert.match(res.message, /Function not found/);

  const throwClient = {
    auth: { getSession: async () => ({ data: { session: {} } }) },
    functions: { invoke: async () => { throw new Error('network down'); } },
  };
  const res2 = await fireWebhookEvent('lead_captured', {}, { client: throwClient });
  assert.equal(res2.reason, 'function_error');
  assert.match(res2.message, /network down/);
});

// ---- Edge Function contract (source-pinned, Deno runtime) ----
await check('edge function: auth, DB-loaded targets, SSRF, HMAC, honest summary', () => {
  const src = readFileSync(
    new URL('../supabase/functions/webhook-deliver/index.ts', import.meta.url),
    'utf8',
  );
  // Authenticated user JWT resolved server-side; anon rejected.
  assert.match(src, /\/auth\/v1\/user/);
  assert.match(src, /role === 'anon'/);
  assert.match(src, /status=eq\.active/); // active seller only
  assert.match(src, /code: 'no_seller'/);
  // Targets come from the seller's DB rows via the service role.
  assert.match(src, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(src, /webhooks\?select=id,url,events,active&seller_id=eq\./);
  assert.match(src, /active=is\.true/);
  // A client-supplied URL is never read as a destination.
  assert.doesNotMatch(src, /body\.(url|urls|webhooks|destination)/);
  // Event allowlist + active/event filter.
  for (const event of WEBHOOK_DELIVERY_EVENTS) assert.ok(src.includes(`'${event}'`), event);
  assert.match(src, /row\.events\.includes\(event\)/);
  // Payload shape + signing.
  assert.match(src, /\{ event, test: isTest, created_at: new Date\(\)\.toISOString\(\), data \}/); // gapwave test flag
  assert.match(src, /WEBHOOK_SIGNING_SECRET/);
  assert.match(src, /X-AW-Signature.*sha256=/);
  assert.match(src, /HMAC.*SHA-256|name: 'HMAC', hash: 'SHA-256'/);
  // SSRF + delivery hardening.
  assert.match(src, /url\.protocol !== 'https:'/);
  assert.match(src, /169 && b === 254/); // metadata range in the guard
  assert.match(src, /redirect: 'manual'/);
  assert.match(src, /AbortController/);
  assert.match(src, /DELIVERY_TIMEOUT_MS = 8000/);
  // Honest summary; secrets and URLs never echoed in results.
  assert.match(src, /attempted: results\.length/);
  assert.doesNotMatch(src, /results\.push\([^)]*url/);
  assert.doesNotMatch(src, /console\.(log|warn|error)\([^)]*(signingSecret|serviceKey|authorization)/i);
});

console.log(`\nwebhook-delivery: ${passed} checks passed`);
