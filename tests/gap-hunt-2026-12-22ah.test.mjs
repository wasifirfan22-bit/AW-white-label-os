// Gap-hunt 2026-12-22ah (Part B): seller Settings / integrations.
// Confirmed gaps fixed:
//  1. Settings guard: a valid 0092… JazzCash/Easypaisa number was
//     rejected; placeholder WhatsApp numbers the form itself suggests
//     (+92 300 0000000, +1 555 000 0000) saved as a real channel; an
//     IBAN-shaped account number with a typo (bad mod-97) saved, so
//     client money could go to a non-existent account; calendar email
//     accepted a@b..com / a@-b.com.
//  2. Webhook URL client guard lagged the server guard it claims to
//     mirror: IPv4-compatible / NAT64-local / 6to4 IPv6 spellings and
//     foo.local.. saved as "Active" but could never deliver; dead
//     hostnames (example..com, -bad.example.com, example.c) and
//     fragment URLs (fragment never reaches the endpoint) also saved.
//  3. Dashboard Settings: own-key status load failure silently read
//     as "paste your key"; Save key stayed enabled while server
//     saving was Setup pending; Remove key had no confirm; error
//     messages rendered with success styling (own key, domain check,
//     webhooks); currency feedback rendered at the bottom Save row,
//     far from the select; seller-facing copy told sellers to set a
//     server secret they cannot touch; no unsaved-changes indicator
//     (draft-restored fields look saved, payment details vanish on
//     tab switch unwarned); WhatsApp showed Connected with no number.
//  4. Domain check verified the SAVED domain while its record/Check
//     button stayed visible for a changed typed domain, so an old
//     domain's verdict could read as the new one's; editing mid-check
//     had the same effect. Status also called https://saved-domain/
//     "Changed" although it normalises to the saved domain.
//  5. Webhooks: test ping had no timeout (button stuck on Pinging…)
//     and fetched legacy unsafe URLs from the browser; pause/resume/
//     delete had no busy guard (double-click = pause-then-resume) and
//     reported at the top of the card, far from the row; the URL box
//     stayed editable during Add and success cleared a newly typed URL.
// Run: node --test tests/gap-hunt-2026-12-22ah.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { settingsDetailsIssue } from '../src/lib/settingsGuard.ts';
import { isSafeWebhookUrl } from '../src/lib/webhooks.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');

// ---- 1. settings guard ----

test('0092 wallet numbers accepted, placeholders still refused', () => {
  assert.equal(settingsDetailsIssue({ payJazzcash: '0092 321 9876543' }), null);
  assert.equal(settingsDetailsIssue({ payEasypaisa: '00923219876543' }), null);
  assert.match(settingsDetailsIssue({ payJazzcash: '0092 300 0000000' }) ?? '', /placeholder/);
  assert.equal(settingsDetailsIssue({ payJazzcash: '+92 321 9876543' }), null);
  assert.equal(settingsDetailsIssue({ payJazzcash: '0321 9876543' }), null);
});

test('placeholder WhatsApp numbers do not save as a real channel', () => {
  for (const bad of ['+92 300 0000000', '+1 555 000 0000', '+11111111111', '+44 20 0000 0000']) {
    assert.match(settingsDetailsIssue({ whatsappNumber: bad }) ?? '', /placeholder/, bad);
  }
  assert.equal(settingsDetailsIssue({ whatsappNumber: '+92 321 9876543' }), null);
  assert.equal(settingsDetailsIssue({ whatsappNumber: '+44 20 7123 4567' }), null);
});

test('IBAN-shaped account numbers must pass the checksum', () => {
  assert.equal(settingsDetailsIssue({ payAccountNumber: 'PK09SCBL0000001123456703' }), null);
  assert.equal(settingsDetailsIssue({ payAccountNumber: 'GB29 NWBK 6016 1331 9268 19' }), null);
  assert.match(settingsDetailsIssue({ payAccountNumber: 'PK00SCBL0000001123456703' }) ?? '', /IBAN/);
  assert.match(settingsDetailsIssue({ payAccountNumber: 'GB00NWBK60161331926819' }) ?? '', /IBAN/);
  // Plain account numbers / sort codes are not IBAN-shaped: unaffected.
  assert.equal(settingsDetailsIssue({ payAccountNumber: '40293847' }), null);
  assert.equal(settingsDetailsIssue({ payBankName: 'Barclays', payAccountNumber: '20-00-00 12345678' }), null);
});

test('calendar email rejects dead shapes, accepts real ones', () => {
  for (const bad of ['a@b..com', 'a@-b.com', 'a@b-.com', '.a@b.com', 'a.@b.com', 'a@b.c']) {
    assert.match(settingsDetailsIssue({ googleCalendarEmail: bad }) ?? '', /Calendar email/, bad);
  }
  assert.equal(settingsDetailsIssue({ googleCalendarEmail: 'you+bookings@gmail.com' }), null);
  assert.equal(settingsDetailsIssue({ googleCalendarEmail: 'a.b@sub.example.co.uk' }), null);
});

// ---- 2. webhook URL guard mirrors the server ----

test('IPv6 spellings the server refuses are refused before saving', () => {
  for (const url of [
    'https://[::7f00:1]/hook', // IPv4-compatible loopback
    'https://[64:ff9b:1:7f00:1::]/hook', // NAT64 local-use
    'https://[2002:7f00:1::]/hook', // 6to4 loopback
    'https://foo.local../hook', // trailing dots
    'https://example..com/hook',
    'https://-bad.example.com/hook',
    'https://bad-.example.com/hook',
    'https://example.c/hook',
    'https://hooks.example.com/hook#frag',
  ]) assert.equal(isSafeWebhookUrl(url), false, url);
  for (const url of [
    'https://hooks.example.com/hook',
    'https://example.com./hook',
    'https://sub.domain.example.co.uk/path?q=1',
    'https://8.8.8.8/hook',
    'https://[2606:4700:4700::1111]/hook',
    'https://[2002:808:808::]/hook', // 6to4 wrapping public 8.8.8.8
  ]) assert.equal(isSafeWebhookUrl(url), true, url);
});

// ---- 3. Settings feedback / honesty ----

test('own-key status failure is shown, Setup pending disables saving', () => {
  assert.ok(dash.includes('Your saved-key status could not be checked.'));
  assert.ok(dash.includes('ownKeyStatus !== null && !ownKeyStatus.configured'));
  assert.ok(dash.includes("window.confirm('Remove your saved AI key?"));
  assert.ok(dash.includes("className={ownKeyFailed ? 'err' : 'ok'}"));
});

test('currency feedback sits by the select; no server-secret copy for sellers', () => {
  assert.ok(dash.includes('setCurrencyMsg(`Billing currency set to ${c}.`)'));
  assert.ok(!dash.includes('setSaved(`Billing currency'));
  assert.ok(!dash.includes('GEMINI_API_KEY'));
  assert.ok(dash.includes('platform AI is not switched on yet'));
});

test('unsaved Settings changes are flagged before leaving the tab', () => {
  assert.ok(dash.includes('const settingsDirty ='));
  assert.ok(dash.includes('You have unsaved Settings changes'));
  assert.ok(dash.includes('Payment details are not kept if you leave this tab before saving.'));
});

test('WhatsApp never shows Connected without a number', () => {
  assert.ok(dash.includes("p.state.brand.whatsappStatus === 'connected' && p.state.brand.whatsappNumber"));
  assert.ok(dash.includes("brand.whatsappStatus === 'connected' && brand.whatsappNumber"));
});

// ---- 4. domain check targets the saved domain only ----

test('changed typed domain hides the saved-domain record and check', () => {
  assert.ok(dash.includes('const domainChanged ='));
  assert.ok(dash.includes('const dnsInstructions = !domainChanged &&'));
  assert.ok(dash.includes("domainChanged ? 'Changed — save to record it as Pending verification'"));
  // Editing mid-check invalidates the in-flight verdict.
  assert.ok(dash.includes('domainCheckSeqRef.current += 1;'));
  assert.ok(dash.includes('if (seq !== domainCheckSeqRef.current)'));
  assert.ok(dash.includes("className={domainMsgFailed ? 'err' : 'ok'}"));
});

// ---- 5. webhook row actions ----

test('test ping times out and refuses unsafe saved URLs', () => {
  assert.ok(dash.includes('if (!isSafeWebhookUrl(w.url))'));
  assert.ok(dash.includes('setTimeout(() => controller.abort(), 15000)'));
  assert.ok(dash.includes('Test ping timed out after 15 seconds'));
});

test('pause/resume/delete are busy-guarded and report beside the row', () => {
  assert.ok(dash.includes('const rowBusyRef = useRef<string | null>(null);'));
  assert.ok(dash.includes('if (rowBusyRef.current) return;'));
  assert.ok(dash.includes('rowMsg[w.id].failed'));
  assert.ok(dash.includes("className={msgFailed ? 'err' : 'ok'}"));
  // URL/events locked while adding, so success cannot clear a new URL.
  assert.ok(dash.includes('<input value={url} disabled={addingWebhook}'));
});
