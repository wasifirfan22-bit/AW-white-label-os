// Gap-hunt 2026-12-23aw (batch B): guard/helper libs fresh audit —
// publicFlowGuard, sellerFlowGuard, agentStudioGuard, callGuard,
// demoLinks. Every bug below was probe-confirmed before the fix:
// - normalizeWebsiteUrl saved example..com / my_site.com / example.c /
//   user:pass@ URLs (password leaked into stored/shown links) and
//   rejected the valid trailing-dot FQDN www.example.com.
// - pendingClientDuplicateNote missed local trunk form (0300…) vs the
//   international form signup stores (+92300…) — the main duplicate.
// - duplicateProspectEmailIssue crashed on a row with no email;
//   duplicate messages printed "used by undefined".
// - botLeadCaptureField: "False"/" FALSE "/"0" read as ON, so capture
//   could not be turned off (same in demo snapshot decode, where a
//   field enabled:"false" also came back on, and Name/name duplicate
//   keys both survived).
// - sortNewestFirst: impossible dates (2026-02-31, 2026-13-01) rolled
//   over and sorted as Mar 3 / next January instead of last.
// - playableRecordingUrl accepted bare "https://" / "data:audio/".
// - copyTextWithFallback left its helper textarea in the page when
//   execCommand threw.
// - isValidPublicEmail accepted a >63-char DNS label; sequential
//   placeholder phones passed signup/checkout; contact phone accepted
//   1111111; logo data URL accepted empty/non-base64 payload;
//   saveContactsBounded with a NaN limit imported nothing and
//   reported 0/0; callGuard helpers crashed on non-string input;
//   demoTestLinkFor crashed on a corrupt null data-field row.
// Run: node --test tests/gap-hunt-2026-12-23aw.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const pub = await import('../src/lib/publicFlowGuard.ts');
const sel = await import('../src/lib/sellerFlowGuard.ts');
const stu = await import('../src/lib/agentStudioGuard.ts');
const call = await import('../src/lib/callGuard.ts');
const demo = await import('../src/lib/demoLinks.ts');

// ---- sellerFlowGuard: website URL ----

test('website URL rejects unresolvable hosts, credentials and port 0', () => {
  for (const u of ['example..com', 'my_site.com', 'https://exa_mple.co.uk', 'https://example.c', 'example.com:0']) {
    assert.equal(sel.normalizeWebsiteUrl(u).ok, false, u);
  }
  const cred = sel.normalizeWebsiteUrl('https://user:pass@example.com');
  assert.equal(cred.ok, false);
  assert.match(cred.error, /username or password/);
});

test('website URL accepts normal, punycode, port and trailing-dot FQDN', () => {
  assert.deepEqual(sel.normalizeWebsiteUrl('www.bright.com'), { ok: true, value: 'https://www.bright.com' });
  assert.deepEqual(sel.normalizeWebsiteUrl('https://g.page/abc/review'), { ok: true, value: 'https://g.page/abc/review' });
  assert.equal(sel.normalizeWebsiteUrl('https://example.com:8080/x?y=1').ok, true);
  assert.equal(sel.normalizeWebsiteUrl('https://xn--nxasmq6b.example.com').ok, true);
  assert.deepEqual(sel.normalizeWebsiteUrl('https://www.example.com./'), { ok: true, value: 'https://www.example.com' });
  assert.equal(sel.normalizeWebsiteUrl('https://127.0.0.1/admin').ok, true);
});

test('logo data URL needs a real base64 payload', () => {
  assert.ok(sel.logoUrlIssue('data:image/png;base64,'));
  assert.ok(sel.logoUrlIssue('data:image/png;base64,!!!notbase64!!!'));
  assert.equal(sel.logoUrlIssue('data:image/png;base64,AAAA'), null);
  assert.equal(sel.logoUrlIssue('https://cdn.example.com/logo.png'), null);
});

// ---- sellerFlowGuard: duplicates ----

test('pending duplicate: local trunk form matches international signup form', () => {
  const pk = sel.pendingClientDuplicateNote(
    [{ id: '1', businessName: 'Old Salon', contactEmail: 'old@x.com', phone: '0300 1234567', status: 'active' }],
    { id: '2', contactEmail: 'new@x.com', contactPhone: '+923001234567' },
  );
  assert.match(pk ?? '', /Old Salon \(active\) already uses this phone number/);
  const uk = sel.pendingClientDuplicateNote(
    [{ id: '1', businessName: 'Old Salon', phone: '020 7946 0958' }],
    { id: '2', contactPhone: '+442079460958' },
  );
  assert.match(uk ?? '', /phone number/);
  // No false positive for a genuinely different number.
  assert.equal(sel.pendingClientDuplicateNote(
    [{ id: '1', businessName: 'Old Salon', phone: '0300 1234567' }],
    { id: '2', contactPhone: '+92 321 9998887' },
  ), null);
});

test('duplicate guards survive corrupt rows without "undefined" copy', () => {
  assert.equal(sel.duplicateProspectEmailIssue([{ businessName: 'A' }], 'a@b.com'), null);
  const msg = sel.duplicateClientEmailIssue([{ id: '1', contactEmail: 'a@b.com' }], 'a@b.com');
  assert.match(msg ?? '', /already used by another client/);
  assert.doesNotMatch(msg ?? '', /undefined/);
});

test('checkout phone rejects full sequential placeholder runs', () => {
  assert.equal(sel.checkoutPhoneValid('12345678901'), false);
  assert.equal(sel.checkoutPhoneValid('98765432109'), false);
  assert.equal(sel.checkoutPhoneValid('+92 300 1234567'), true);
  assert.equal(sel.checkoutPhoneValid('0300 9876543'), true);
});

// ---- publicFlowGuard ----

test('public email rejects a DNS label over 63 chars, keeps normal mail', () => {
  assert.equal(pub.isValidPublicEmail(`a@${'b'.repeat(64)}.com`), false);
  assert.equal(pub.isValidPublicEmail(`a@${'b'.repeat(63)}.com`), true);
  assert.equal(pub.isValidPublicEmail('first.last+tag@sub.example.co.uk'), true);
});

test('signup phone rejects sequential placeholder, keeps real numbers', () => {
  assert.equal(pub.isValidSignupPhone('123456789', '+92'), false);
  assert.equal(pub.isValidSignupPhone('987654321', '+92'), false);
  assert.equal(pub.isValidSignupPhone('0300 1234567', '+92'), true);
  assert.equal(pub.isValidSignupPhone('+44 20 7946 0958', '+44'), true);
});

test('copy fallback removes its textarea even when execCommand throws', async () => {
  let appended = false;
  let removed = false;
  const doc = {
    createElement: () => ({ value: '', select() {} }),
    body: { appendChild() { appended = true; }, removeChild() { removed = true; } },
    execCommand() { throw new Error('denied'); },
  };
  assert.equal(await pub.copyTextWithFallback('x', { clipboard: null, doc }), false);
  assert.equal(appended, true);
  assert.equal(removed, true);
});

// ---- agentStudioGuard ----

test('lead capture honours False / " FALSE " / "0" spellings', () => {
  for (const v of [false, 0, 'false', 'False', 'FALSE', ' false ', '0']) {
    assert.equal(stu.botLeadCaptureField(v), false, JSON.stringify(v));
  }
  for (const v of [true, 1, 'true', 'True', '1', undefined, null, 'junk']) {
    assert.equal(stu.botLeadCaptureField(v), true, JSON.stringify(v));
  }
});

test('sortNewestFirst: impossible calendar dates keep end position', () => {
  const rows = [
    { at: '2026-02-31', id: 'feb31' },
    { at: '2026-03-01', id: 'mar1' },
    { at: '2026-13-01', id: 'm13' },
    { at: '2027-01-01', id: 'jan27' },
    { at: 'garbage', id: 'junk' },
  ];
  assert.deepEqual(stu.sortNewestFirst(rows).map((r) => r.id), ['jan27', 'mar1', 'feb31', 'm13', 'junk']);
  // Leap day is real; a non-leap Feb 29 and bad datetime are not.
  const leap = stu.sortNewestFirst([
    { at: '2024-02-29', id: 'leap' },
    { at: '2024-03-01', id: 'mar' },
    { at: '2023-02-29', id: 'badleap' },
    { at: '2026-02-31T10:00:00Z', id: 'baddt' },
    { at: '2026-01-15T10:00:00Z', id: 'dt' },
  ]);
  assert.deepEqual(leap.map((r) => r.id), ['dt', 'mar', 'leap', 'badleap', 'baddt']);
});

test('playable recording URL needs more than a bare scheme', () => {
  assert.equal(stu.playableRecordingUrl('https://'), '');
  assert.equal(stu.playableRecordingUrl('data:audio/'), '');
  assert.equal(stu.playableRecordingUrl('https://x.test/a.mp3'), 'https://x.test/a.mp3');
  assert.equal(stu.playableRecordingUrl('blob:https://x.test/1'), 'blob:https://x.test/1');
  assert.equal(stu.playableRecordingUrl('data:audio/mpeg;base64,AAAA'), 'data:audio/mpeg;base64,AAAA');
});

test('contact phone rejects all-same-digit placeholder', () => {
  assert.match(stu.contactPhoneIssue('1111111') ?? '', /placeholder/);
  assert.equal(stu.contactPhoneIssue('+92 300 1234567'), null);
  assert.equal(stu.contactPhoneIssue('(555) 000-1234'), null);
});

test('bounded import with NaN limit still saves every row', async () => {
  const saved = [];
  const res = await stu.saveContactsBounded([1, 2, 3], async (r) => { saved.push(r); return true; }, NaN);
  assert.deepEqual(res, { imported: 3, failed: 0 });
  assert.deepEqual(saved.sort(), [1, 2, 3]);
});

// ---- callGuard ----

test('call helpers tolerate non-string corrupt input', () => {
  assert.equal(call.speechLangFor(123), 'en-US');
  assert.equal(call.speechLangFor('Urdu'), 'ur-PK');
  assert.equal(call.dialledNumberLabel(923001234567), '');
  assert.equal(call.dialledNumberLabel('+92 300 1234567'), '+923001234567');
  assert.equal(call.sanitizeDialNumber(null), '');
  assert.equal(call.canDial(undefined), false);
  assert.equal(call.canDial('+923001234567'), true);
});

// ---- demoLinks ----

test('demo snapshot decode: "false" stays off, case-variant field keys dedupe', () => {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const snap = demo.decodeDemoTestSnapshot(enc({
    v: 1, kind: 'demo-test', business: 'Biz',
    agent: {
      name: 'Ava', botLeadCapture: 'false',
      fields: [
        { key: 'Name', label: 'Name', enabled: 'false' },
        { key: 'name', label: 'Name again', enabled: true },
        { key: 'phone', label: 'Phone', enabled: true },
      ],
    },
  }));
  assert.equal(snap.agent.botLeadCapture, false);
  assert.deepEqual(snap.agent.dataFields, [
    { key: 'Name', label: 'Name', enabled: false },
    { key: 'phone', label: 'Phone', enabled: true },
  ]);
});

test('demo test link survives a corrupt null data-field row', () => {
  globalThis.window = { location: { origin: 'https://x.test', pathname: '/' } };
  const link = demo.demoTestLinkFor({ name: 'Ava', dataFields: [null, { key: 'name', label: 'Name', enabled: true }] }, undefined);
  const snap = demo.decodeDemoTestSnapshot(link.split('#/demo-test/')[1]);
  assert.equal(snap.agent.name, 'Ava');
  assert.deepEqual(snap.agent.dataFields, [{ key: 'name', label: 'Name', enabled: true }]);
});
