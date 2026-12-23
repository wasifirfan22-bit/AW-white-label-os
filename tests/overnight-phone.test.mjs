// Overnight phone DB wiring + dashboard/app batch (2026-12-12).
// Run: node tests/overnight-phone.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isDuplicatePhoneSetup,
  isValidSipHost,
  normalizePhoneNumber,
  phoneSetupKindLabel,
  phoneSetupStatusLabel,
  phoneSetupSummary,
  validateInternationalNumber,
  validatePhoneSetup,
} from '../src/lib/phoneSetup.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---------- validation: numbers ----------
check('normalise strips spaces/brackets/dashes and 00 -> +', () => {
  assert.equal(normalizePhoneNumber('+44 (20) 7946-0958'), '+442079460958');
  assert.equal(normalizePhoneNumber('0044 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhoneNumber(' +1 555.000.1234 '), '+15550001234');
});

check('international format required (leading +)', () => {
  assert.equal(validateInternationalNumber('020 7946 0958', '+44').ok, false);
  assert.equal(validateInternationalNumber('442079460958', '+44').ok, false);
  assert.equal(validateInternationalNumber('+44 20 7123 4567', '+44').ok, true);
  assert.equal(validateInternationalNumber('0044 20 7123 4567', '+44').ok, true);
});

check('number must match selected country dial code when known', () => {
  assert.equal(validateInternationalNumber('+1 555 000 1234', '+44').ok, false);
  assert.equal(validateInternationalNumber('+1 555 000 1234', '+1').ok, true);
  // Unknown dial code: format alone decides.
  assert.equal(validateInternationalNumber('+999 1234567').ok, true);
});

check('letters, too short and too long numbers rejected', () => {
  assert.equal(validateInternationalNumber('+44 CALL-ME', '+44').ok, false);
  assert.equal(validateInternationalNumber('+44 123', '+44').ok, false);
  assert.equal(validateInternationalNumber('+44207946095812345', '+44').ok, false);
  assert.equal(validateInternationalNumber('', '+44').ok, false);
});

// ---------- validation: SIP ----------
check('SIP host hostname rules', () => {
  assert.equal(isValidSipHost('sip.yourprovider.com'), true);
  assert.equal(isValidSipHost('SIP.Provider.COM:5060'), true);
  assert.equal(isValidSipHost('https://sip.provider.com'), false);
  assert.equal(isValidSipHost('sip provider.com'), false);
  assert.equal(isValidSipHost('localhost'), false);
  assert.equal(isValidSipHost('sip.provider.com/path'), false);
  assert.equal(isValidSipHost('user@sip.provider.com'), false);
  assert.equal(isValidSipHost('sip.provider.com:99999'), false);
  assert.equal(isValidSipHost(''), false);
});

check('SIP username required and normalised for saving', () => {
  const base = {
    kind: 'sip', agentId: 'a1', agentType: 'both', country: 'United Kingdom',
    dialCode: '+44', existingNumber: '+44 20 7123 4567', sipHost: 'sip.provider.com',
  };
  assert.equal(validatePhoneSetup({ ...base, sipUsername: '' }).ok, false);
  assert.equal(validatePhoneSetup({ ...base, sipUsername: '  ' }).ok, false);
  const ok = validatePhoneSetup({ ...base, sipUsername: ' trunk-user ' });
  assert.equal(ok.ok, true);
  assert.equal(ok.normalized.sipUsername, 'trunk-user');
  assert.equal(ok.normalized.sipHost, 'sip.provider.com');
  assert.equal(ok.normalized.existingNumber, '+442071234567');
});

// ---------- validation: agent ----------
check('agent required; chat-only agent rejected', () => {
  const base = { kind: 'new', country: 'United States', dialCode: '+1' };
  assert.equal(validatePhoneSetup({ ...base, agentId: '' }).ok, false);
  assert.equal(validatePhoneSetup({ ...base, agentId: 'a1', agentType: 'chat' }).ok, false);
  assert.equal(validatePhoneSetup({ ...base, agentId: 'a1', agentType: 'voice' }).ok, true);
  assert.equal(validatePhoneSetup({ ...base, agentId: 'a1', agentType: 'both' }).ok, true);
});

check('forwarding validation end to end', () => {
  const ok = validatePhoneSetup({
    kind: 'forwarding', agentId: 'a1', agentType: 'both', country: 'United Kingdom',
    dialCode: '+44', existingNumber: '+44 (20) 7123-4567',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.normalized.existingNumber, '+442071234567');
});

// ---------- dedupe ----------
check('dedupe same kind+number+agent, cancelled/rejected ignored', () => {
  const existing = [{
    kind: 'forwarding', agentId: 'a1', country: 'United Kingdom',
    existingNumber: '+442071234567', status: 'setup_pending',
  }];
  const input = {
    kind: 'forwarding', agentId: 'a1', agentType: 'both', country: 'United Kingdom',
    dialCode: '+44', existingNumber: '+44 20 7123 4567',
  };
  assert.equal(isDuplicatePhoneSetup(input, '+442071234567', existing), true);
  assert.equal(validatePhoneSetup(input, existing).ok, false);
  assert.match(validatePhoneSetup(input, existing).errors[0], /already recorded/);
  // Different agent or different kind is not a duplicate.
  assert.equal(validatePhoneSetup({ ...input, agentId: 'a2' }, existing).ok, true);
  assert.equal(validatePhoneSetup({ ...input, kind: 'sip', sipHost: 'sip.p.com', sipUsername: 'u' }, existing).ok, true);
  // Cancelled request may be re-recorded.
  const cancelled = [{ ...existing[0], status: 'cancelled' }];
  assert.equal(validatePhoneSetup(input, cancelled).ok, true);
});

check('dedupe new-number request per agent+country', () => {
  const existing = [{ kind: 'new', agentId: 'a1', country: 'United States', status: 'setup_pending' }];
  const input = { kind: 'new', agentId: 'a1', agentType: 'voice', country: 'United States', dialCode: '+1' };
  assert.equal(validatePhoneSetup(input, existing).ok, false);
  assert.equal(validatePhoneSetup({ ...input, country: 'Canada' }, existing).ok, true);
});

// ---------- labels / summary ----------
check('only DB connected renders Connected', () => {
  assert.equal(phoneSetupStatusLabel('connected'), 'Connected');
  assert.equal(phoneSetupStatusLabel('setup_pending'), 'Setup pending');
  assert.equal(phoneSetupStatusLabel('in_progress'), 'Setup in progress');
  assert.equal(phoneSetupStatusLabel('rejected'), 'Rejected');
  assert.equal(phoneSetupStatusLabel('cancelled'), 'Cancelled');
  assert.equal(phoneSetupStatusLabel(undefined), 'Setup pending');
  assert.equal(phoneSetupStatusLabel('anything-else'), 'Setup pending');
});

check('structured summary carries kind/country/number/host/username/agent/status', () => {
  const line = phoneSetupSummary(
    {
      kind: 'sip', agentId: 'a1', country: 'United Kingdom',
      existingNumber: '+442071234567', sipHost: 'sip.provider.com',
      sipUsername: 'trunk-user', status: 'setup_pending',
    },
    'Glow Assistant',
  );
  for (const part of ['SIP / BYON', 'United Kingdom', '+442071234567', 'sip.provider.com', 'trunk-user', 'Glow Assistant', 'Setup pending']) {
    assert.ok(line.includes(part), part);
  }
  assert.equal(phoneSetupKindLabel('new'), 'New number request');
  assert.equal(phoneSetupKindLabel('forwarding'), 'Existing number (forwarding)');
  // Deleted agent shows honestly, never a stale name.
  assert.ok(phoneSetupSummary({ kind: 'new', agentId: 'x', country: 'Canada', status: 'setup_pending' }, '').includes('agent removed'));
});

// ---------- source wiring ----------
check('data.ts wires phone_setup_requests, status omitted on insert', () => {
  const data = read('src/lib/data.ts');
  assert.ok(data.includes("from('phone_setup_requests')"));
  assert.ok(data.includes('listPhoneSetupsSafe'));
  assert.ok(data.includes('phoneSetupsUnavailable'));
  const create = data.slice(data.indexOf('export async function createPhoneSetup'), data.indexOf('export async function deletePhoneSetup'));
  assert.ok(!/status\s*:/.test(create.replace(/\/\/.*$/gm, '')), 'client must not send status');
  assert.ok(create.includes('seller_id: sellerId'));
  assert.ok(create.includes('client_id: setup.clientId'));
  assert.ok(create.includes('sip_username'));
});

check('cachedSellerId is keyed by auth uid and cleared on sign-out', () => {
  const data = read('src/lib/data.ts');
  assert.ok(data.includes('cachedSellerUid'));
  assert.ok(data.includes('cachedSellerUid === uid'));
  assert.ok(data.includes('clearCachedSellerId'));
  assert.ok(read('src/App.tsx').includes('clearCachedSellerId()'));
});

check('dashboard: structured rows, no real-mode localStorage write, softened copy', () => {
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes('phoneSetupSummary'));
  assert.ok(dash.includes('validatePhoneSetup'));
  assert.ok(dash.includes('Request recorded'));
  assert.ok(!dash.includes('working number'));
  assert.ok(!/we reserve/i.test(dash));
  // The legacy key is only ever written inside the demo-only cleanup.
  const writes = [...dash.matchAll(/localStorage\.setItem\('aw_phone_setups'/g)];
  assert.equal(writes.length, 1);
  const before = dash.slice(Math.max(0, writes[0].index - 400), writes[0].index);
  assert.ok(before.includes('!p.realMode'), 'legacy write must be demo-guarded');
  assert.ok(dash.includes("window.localStorage.removeItem('aw_phone_setups')"));
});

check('dashboard misc: 499 default, waDigits, disabled Card/PayPal link methods', () => {
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(!dash.includes("'15000'"));
  assert.ok(dash.includes("setPrice('499')"));
  assert.ok(!dash.includes("replace(/^0/, '92')"));
  assert.ok(dash.includes('waDigits(b.phone)'));
  assert.ok(dash.includes('waDigits(l.phone)'));
  assert.ok(dash.includes('<option value="Card" disabled>'));
  assert.ok(dash.includes('<option value="PayPal" disabled>'));
  assert.ok(!dash.includes('no AI key reaches the browser'));
});

check('app: embed route, trailing slash, async confirm, portal links, clicked-agent toggle', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes("kind: 'embed'"));
  // Wave 5/7: routes go through parseHashRoute's param regex (join|pay|embed|test|portal|s).
  assert.ok(app.includes('(join|pay|embed|test|portal|s|demo-pay|demo-test)'));
  assert.ok(app.includes('loadPublicAgent'));
  assert.ok(app.includes('ChatWidget'));
  assert.ok(app.includes('async function confirmPaymentLinkPaid'));
  assert.ok(app.includes('Promise<boolean>'));
  assert.ok(app.includes('listClientPaymentLinks'));
  assert.ok(app.includes('paymentLinks: portalLinks'));
  assert.ok(app.includes('bundle?.agents.find((a) => a.id === agentId)'));
  // Trailing-slash normalisation present in parseHashRoute (Wave 5).
  const hashFn = app.slice(app.indexOf('export function parseHashRoute'), app.indexOf('function friendlyAuthError'));
  assert.ok(hashFn.includes('replace(/\\/+'));
});

check('types/store: PhoneSetup + phoneSetups default []', () => {
  assert.ok(read('src/lib/types.ts').includes('interface PhoneSetup'));
  assert.ok(read('src/lib/types.ts').includes('phoneSetups: PhoneSetup[]'));
  const store = read('src/lib/store.ts');
  assert.ok((store.match(/phoneSetups: \[\]/g) ?? []).length >= 2);
  // 2026-12-23z: stored phoneSetups now normalise in demoStoreGuard
  // (corrupt value falls back to [], unknown status stays pending).
  assert.ok(read('src/lib/demoStoreGuard.ts').includes('phoneSetups: rows(raw.phoneSetups, [],'));
});

check('delta12: sip_username, update revoked, insert pinned to setup_pending', () => {
  const sql = read('supabase/delta12_phone.sql');
  assert.ok(sql.includes('add column if not exists sip_username'));
  assert.ok(sql.includes('revoke update on public.phone_setup_requests from authenticated'));
  assert.ok(sql.includes("status = 'setup_pending'"));
  assert.ok(sql.includes('grant select, insert, delete'));
  assert.ok(/idempotent/i.test(sql));
});

check('dollar-only phone copy and no reference founder name in owned files', () => {
  const owned = [
    'src/views/Dashboard.tsx', 'src/App.tsx', 'src/lib/data.ts',
    'src/lib/types.ts', 'src/lib/store.ts', 'src/lib/phoneSetup.ts',
    'supabase/delta12_phone.sql',
  ];
  const founder = new RegExp('af' + 'aq', 'i');
  for (const path of owned) {
    assert.ok(!founder.test(read(path)), path);
  }
  const dash = read('src/views/Dashboard.tsx');
  const numbers = dash.slice(dash.indexOf('function NumbersTab'), dash.indexOf('function ProspectsTab'));
  assert.ok(numbers.includes('advanced-phone-billing'), 'rates behind Advanced details');
  assert.ok(!/PKR|Rs\.|rupee/i.test(numbers));
});

console.log(`\n${passed} tests passed`);
