// Gap-hunt 2026-12-21q — chatbot booking-collection integrity +
// widget mobile clipping. Audit found: "I am interested in a haircut"
// saved name "interested in a", an ISO date saved as a phone number,
// junk field values accepted (call-me phone, 0000000, party 4.5 /
// "2 adults 3 kids", name "cancel", service "?"), collection trapping
// the visitor (abandon/correction/multi-field answers stored polluted
// or swallowed), name/phone re-asked after capture in the same chat,
// and the Builder preview widget clipping left at 360px.
// Run: node tests/gap-hunt-2026-12-21q.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  abandonReply, alreadyCapturedReply, extractGivenDetails,
  isAbandonPhrase, isSideQuestion,
} from '../src/lib/brain.ts';
import { applyCollectionAnswer, validateField } from '../src/lib/chatbot.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const field = (key) => ({ key, label: key, enabled: true });
const OPTS = { timezone: 'Asia/Karachi', now: new Date('2026-12-21T09:00:00Z') };

// ---- FIX A: false prefill ----

check('name extraction: sentence after "I am" is never a name', () => {
  for (const msg of [
    'I am interested in a haircut, please book',
    'I am looking for a haircut',
    'I am here to book an appointment',
    'I am calling about my booking',
    "I'm happy with the service",
    'I am just checking prices',
    'I am not sure yet',
  ]) {
    assert.equal(extractGivenDetails(msg).name, undefined, msg);
  }
});

check('name extraction: legit names still work (EN / Roman Urdu / Urdu)', () => {
  const cases = [
    ['I am Ali Khan', 'Ali Khan'],
    ['I am Sara, book tomorrow at 4 pm', 'Sara'],
    ['My name is Sara, book tomorrow at 4 pm, my number is +44 20 7946 0958', 'Sara'],
    ['mera naam Ali hai', 'Ali'],
    ['Mera naam Ahmed hai, kal 4 baje haircut book karna hai', 'Ahmed'],
    ['mera naam ali khan hai', 'ali khan'],
    ['میرا نام علی خان ہے', 'علی خان'],
  ];
  for (const [msg, name] of cases) assert.equal(extractGivenDetails(msg).name, name, msg);
});

check('phone extraction: dates are never a phone, real phone still found', () => {
  assert.equal(extractGivenDetails('Book me on 2026-12-25 at 4 pm').phone, undefined);
  assert.equal(extractGivenDetails('Book me on 25/12/2026 at 4 pm').phone, undefined);
  assert.equal(extractGivenDetails('Book me on 25 December 2026 at 4 pm').phone, undefined);
  const withPhone = extractGivenDetails('Book me on 2026-12-25 at 4 pm, phone 0300 1234567');
  assert.equal(withPhone.phone, '0300 1234567');
  assert.equal(withPhone.appointment, '2026-12-25 at 4 pm');
  assert.equal(extractGivenDetails('my number is +44 20 7946 0958').phone, '+44 20 7946 0958');
  assert.equal(extractGivenDetails('call 0000000').phone, undefined);
});

check('party extraction: time is not a party, decimal is not rounded', () => {
  assert.equal(extractGivenDetails('book for 4 pm tomorrow').partySize, undefined);
  assert.equal(extractGivenDetails('4.5 guests').partySize, undefined);
  assert.equal(extractGivenDetails('table for 4 tomorrow at 8 pm').partySize, '4');
  assert.equal(extractGivenDetails('4 guests').partySize, '4');
});

// ---- FIX A: junk validation (table-driven) ----

check('validateField phone: phone characters only, no placeholders', () => {
  for (const ok of ['+44 20 7946 0958', '(020) 7946 0958', '0300-1234567', '+92 300 1234567', '1234567']) {
    assert.equal(validateField(field('phone'), ok), null, ok);
  }
  for (const bad of ['call me 1234567', '0000000', '1111111', '2026-12-25', '12345', 'phone 03001234567', '+44 20 7946 0958 x9']) {
    assert.ok(validateField(field('phone'), bad), bad);
  }
});

check('validateField partySize: one integer + optional guest word only', () => {
  for (const ok of ['4', '4 guests', '2 people', '6 log', '1']) {
    assert.equal(validateField(field('partySize'), ok), null, ok);
  }
  for (const bad of ['4.5', '2 adults 3 kids', 'four', '0', '101', '4 guests please', '-2']) {
    assert.ok(validateField(field('partySize'), bad), bad);
  }
});

check('validateField name: control words rejected, legit short/intl names pass', () => {
  for (const ok of ['Ali', 'Jo', 'Ali Khan', 'José García', 'علی خان', "Mary-Jane O'Brien"]) {
    assert.equal(validateField(field('name'), ok), null, ok);
  }
  for (const bad of ['cancel', 'ok', 'yes', 'no', 'stop', 'test', '?', 'Ali123', 'never mind']) {
    assert.ok(validateField(field('name'), bad), bad);
  }
});

check('validateField free fields: pure punctuation / control rejected', () => {
  for (const key of ['service', 'order']) {
    assert.ok(validateField(field(key), '?'), key);
    assert.ok(validateField(field(key), '???'), key);
    assert.ok(validateField(field(key), 'cancel'), key);
  }
  assert.equal(validateField(field('service'), 'haircut'), null);
  assert.equal(validateField(field('order'), '2 naan'), null);
  assert.equal(validateField(field('notes'), 'no'), null);
});

// ---- FIX B: abandon / correction / multi-field / side question ----

const FIELDS = ['name', 'service', 'appointment', 'partySize', 'phone'].map(field);
const turn = (collected, idx, text) => applyCollectionAnswer(FIELDS, collected, idx, text, OPTS);

check('abandon phrases exit collection, nothing stored as a field', () => {
  for (const msg of ['cancel', 'stop', 'never mind', 'no thanks', 'rehne do', 'choro', 'cancel it please', 'band karo']) {
    assert.equal(isAbandonPhrase(msg), true, msg);
    const t = turn({ name: 'Sara' }, 1, msg);
    assert.equal(t.kind, 'abandon', msg);
    assert.deepEqual(t.data, { name: 'Sara' }, msg);
    assert.deepEqual(t.applied, [], msg);
  }
  assert.match(abandonReply('english'), /haven't saved anything/);
  assert.match(abandonReply('roman-urdu'), /kuch save nahi kiya/);
});

check('cancel-with-details is NOT abandon (change flow preserved)', () => {
  for (const msg of [
    'cancel my booking',
    'cancel my booking for tomorrow and book Friday instead',
    'cancel the booking on Friday at 8 pm, my number is 03001234567',
  ]) {
    assert.equal(isAbandonPhrase(msg), false, msg);
  }
  // During collection it is answered as a side question, never stored.
  const t = turn({}, 0, 'cancel my booking');
  assert.equal(t.kind, 'question');
  assert.deepEqual(t.data, {});
});

check('corrections during collection apply and resume next missing', () => {
  const base = { name: 'Sara', service: 'haircut', appointment: 'tomorrow at 4 pm', partySize: '2' };
  const nameFix = turn(base, 4, 'actually my name is Ali');
  assert.equal(nameFix.kind, 'merged');
  assert.equal(nameFix.data.name, 'Ali');
  assert.equal(FIELDS[nameFix.nextIndex].key, 'phone');
  const phoneFix = turn(base, 4, 'sorry, number is 0300 1234567');
  assert.equal(phoneFix.kind, 'merged');
  assert.equal(phoneFix.data.phone, '0300 1234567');
  assert.equal(phoneFix.nextIndex, -1);
});

check('multi-field answer merges valid fields, asks only next missing', () => {
  const t = turn({}, 0, 'Ali, 03001234567, tomorrow 4 pm');
  assert.equal(t.kind, 'merged');
  assert.equal(t.data.name, 'Ali');
  assert.equal(t.data.phone, '03001234567');
  assert.equal(t.data.appointment, 'tomorrow 4 pm');
  assert.equal(FIELDS[t.nextIndex].key, 'service');
  const done = turn({ service: 'haircut', partySize: '2' }, 0, 'Ali, 03001234567, tomorrow 4 pm');
  assert.equal(done.nextIndex, -1);
  // No polluted combined text stored as one field.
  assert.ok(!Object.values(t.data).some((v) => v.includes(',')));
});

check('side question mid-collection still answered, value not stored', () => {
  const t = turn({ name: 'Sara' }, 1, 'Wait, haircut price kitna hai?');
  assert.equal(t.kind, 'question');
  assert.deepEqual(t.data, { name: 'Sara' });
  assert.equal(isSideQuestion('actually my name is Ali'), false);
  assert.equal(isSideQuestion('12 Price Street'), false);
  const pause = turn({}, 0, 'wait');
  assert.equal(pause.kind, 'pause');
  assert.deepEqual(pause.data, {});
});

check('junk at a field step is re-asked, not stored', () => {
  assert.equal(turn({}, 0, 'ok').kind, 'invalid');
  assert.equal(turn({}, 4, 'call me 1234567').kind, 'invalid');
  assert.equal(turn({}, 3, '2 adults 3 kids').kind, 'invalid');
  assert.equal(turn({}, 3, '4.5').kind, 'invalid');
  // Natural phrasing with an explicit marker is rescued cleanly.
  const rescued = turn({}, 4, 'my number is 0300 1234567');
  assert.equal(rescued.kind, 'merged');
  assert.equal(rescued.data.phone, '0300 1234567');
});

check('already-captured reply drops the re-ask, keeps the honest answer', () => {
  const unknown = "I don't have that information yet, and I don't want to guess. Leave your name and phone number and the team at Glow will get back to you.";
  const r = alreadyCapturedReply(unknown, 'english');
  assert.match(r, /don't have that information/);
  assert.match(r, /already have your name and number/);
  assert.ok(!/Leave your name/.test(r));
});

// ---- FIX B wiring + session reuse (source checks) ----

check('widget + test call share collection logic, abandon, session reuse', () => {
  const widget = src('src/components/ChatWidget.tsx');
  const call = src('src/views/TestCall.tsx');
  for (const s of [widget, call]) {
    assert.ok(s.includes('applyCollectionAnswer('), 'shared collection helper');
    assert.ok(s.includes('abandonReply('), 'abandon reply');
    assert.ok(s.includes('alreadyCapturedReply('), 'no duplicate lead re-collect');
    assert.ok(s.includes('extractGivenDetails(text)'), 'prefill kept');
  }
  assert.ok(widget.includes('sessionIdentity'), 'widget session identity');
  assert.ok(call.includes('sessionIdentityRef'), 'call session identity');
  assert.ok(call.includes('completedRef'), 'abandon restores completed booking');
});

// ---- FIX C: mobile widget clipping (static CSS) ----

check('preview widget width is container-relative incl size variants', () => {
  const css = src('src/styles.css');
  assert.ok(css.includes('.chat-preview-wrap .widget-box.widget-preview-mode {'));
  assert.ok(css.includes('width: min(380px, calc(100% - 28px)); max-width: calc(100% - 28px);'));
  assert.ok(css.includes('.chat-preview-wrap .widget-box.widget-preview-mode.size-compact { width: min(320px, calc(100% - 28px)); }'));
  assert.ok(css.includes('.chat-preview-wrap .widget-box.widget-preview-mode.size-large { width: min(460px, calc(100% - 28px)); }'));
  assert.ok(css.includes('.chat-preview-wrap .widget-box.widget-preview-mode.size-custom { max-width: calc(100% - 28px); }'));
  // Real embed widget keeps its viewport-based width.
  assert.ok(css.includes('width: min(380px, calc(100vw - 28px));'));
  const widget = src('src/components/ChatWidget.tsx');
  assert.ok(widget.includes("maxWidth: preview ? 'calc(100% - 28px)' : 'calc(100vw - 32px)'"));
});

check('long words wrap, flex children can shrink, head ellipsises', () => {
  const css = src('src/styles.css');
  assert.match(css, /\.bubble \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.table td \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.list li \{[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.client-main \{[^}]*min-width: 0;/);
  assert.match(css, /\.widget-head-main \{[^}]*min-width: 0;/);
  assert.match(css, /\.widget-head-main strong, \.widget-head-main \.widget-sub \{[^}]*text-overflow: ellipsis;/);
  assert.match(css, /\.widget-close \{[^}]*flex: none;/);
});

check('mobile brand ellipsis not defeated by late desktop rule', () => {
  const css = src('src/styles.css');
  assert.match(css, /@media \(min-width: 721px\) \{\n\s*\.side-brand-meta \{ flex-direction: row;[^}]*\}\n\s*\.side-brand-meta strong \{\n\s*white-space: nowrap; overflow: visible; text-overflow: clip;/);
  assert.ok(css.includes('.side-brand-meta { min-width: 0; }'));
  // No unscoped copy of the defeating rule remains after the mobile
  // ellipsis media queries.
  const tail = css.slice(css.lastIndexOf('@media (max-width: 720px)'));
  assert.ok(!/^\.side-brand-meta strong \{\n\s*white-space: nowrap; overflow: visible;/m.test(tail));
});

console.log(`\n${passed} tests passed`);
