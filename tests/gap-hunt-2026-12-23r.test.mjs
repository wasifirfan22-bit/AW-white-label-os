// Gap-hunt 2026-12-23r (Batch B): owner announcement draft persistence
// + Sellers / Payment Requests list search.
// Run: node tests/gap-hunt-2026-12-23r.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ANNOUNCEMENT_DRAFT_SCOPE,
  announcementDraftIsEmpty,
  clearAnnouncementDraft,
  loadAnnouncementDraft,
  matchesListSearch,
  pickAnnouncementDraft,
  saveAnnouncementDraft,
  tabDraftKey,
} from '../src/lib/drafts.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const owner = read('src/views/OwnerDashboard.tsx');
const auth = read('src/lib/auth.ts');

// In-memory localStorage so the draft helpers run for real.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

// 1. Announcement compose lived only in component state: reload /
//    leaving the owner dashboard wiped a half-written announcement.
check('announcement draft saves, restores, and clears', () => {
  clearAnnouncementDraft();
  assert.equal(loadAnnouncementDraft(), null);
  saveAnnouncementDraft({ title: 'Maintenance', body: 'Sunday 2am', expiry: '2026-12-27' });
  assert.deepEqual(loadAnnouncementDraft(), {
    title: 'Maintenance', body: 'Sunday 2am', expiry: '2026-12-27',
  });
  clearAnnouncementDraft();
  assert.equal(loadAnnouncementDraft(), null);
});

check('empty announcement draft clears instead of resurrecting', () => {
  saveAnnouncementDraft({ title: 'T', body: '', expiry: '' });
  assert.ok(loadAnnouncementDraft());
  saveAnnouncementDraft({ title: '', body: '', expiry: '' });
  assert.equal(loadAnnouncementDraft(), null);
  assert.equal(announcementDraftIsEmpty({ title: '', body: '', expiry: '' }), true);
});

check('picker caps title/body, drops bad expiry and extra keys', () => {
  const picked = pickAnnouncementDraft({
    title: 'x'.repeat(200), body: 'y'.repeat(3000),
    expiry: 'not-a-date', secret: 'nope', title2: 42,
  });
  assert.equal(picked.title.length, 120);
  assert.equal(picked.body.length, 2000);
  assert.equal(picked.expiry, '');
  assert.deepEqual(Object.keys(picked).sort(), ['body', 'expiry', 'title']);
  assert.deepEqual(pickAnnouncementDraft(null), { title: '', body: '', expiry: '' });
  assert.equal(pickAnnouncementDraft({ expiry: '2026-12-27' }).expiry, '2026-12-27');
});

check('draft key sits under the sign-out-cleared tab-draft prefix', () => {
  const key = tabDraftKey(ANNOUNCEMENT_DRAFT_SCOPE, 'owner');
  assert.ok(key.startsWith('awsp_tab_draft_v1'));
  // auth.ts sign-out clearing is an explicit prefix list; it must
  // cover this prefix or the draft leaks to the next account.
  assert.ok(auth.includes("'awsp_tab_draft_v1'"));
});

check('owner dashboard restores, autosaves, clears only on publish success', () => {
  assert.ok(owner.includes('useState(loadAnnouncementDraft)'));
  assert.ok(owner.includes("initialAnnDraft?.title ?? ''"));
  assert.ok(owner.includes('saveAnnouncementDraft({ title: annTitle, body: annBody, expiry: annExpiry })'));
  // Exactly one clear, on the success path after the row returns —
  // a failed publish (early return above it) keeps the draft.
  assert.equal((owner.match(/clearAnnouncementDraft\(\)/g) ?? []).length, 1);
  const failAt = owner.indexOf("setAnnError(createError ?? 'The announcement could not be saved.");
  const clearAt = owner.indexOf('clearAnnouncementDraft()');
  assert.ok(failAt > -1 && clearAt > failAt);
});

// 2. Owner Sellers / Payment Requests lists had no search at all.
check('matchesListSearch: blank matches, terms AND across fields', () => {
  assert.equal(matchesListSearch('', ['Ali', 'ali@x.pk']), true);
  assert.equal(matchesListSearch('   ', ['Ali']), true);
  assert.equal(matchesListSearch('ali lahore', ['Ali Raza', 'Lahore Digital']), true);
  assert.equal(matchesListSearch('ali karachi', ['Ali Raza', 'Lahore Digital']), false);
  assert.equal(matchesListSearch('nobody', ['Ali', null, undefined]), false);
});

check('matchesListSearch: case- and accent-insensitive', () => {
  assert.equal(matchesListSearch('JOSE', ['José Café']), true);
  assert.equal(matchesListSearch('cafe', ['José Café']), true);
  assert.equal(matchesListSearch('CAFÉ', ['Jose Cafe']), true);
});

check('matchesListSearch: partial phone in any formatting', () => {
  const fields = ['Ali', 'ali@x.pk', '+92 300 1234567'];
  assert.equal(matchesListSearch('3001234', fields), true);
  assert.equal(matchesListSearch('0300-123', fields), false); // 0300 != 92300 digits
  assert.equal(matchesListSearch('923001234567', fields), true);
  assert.equal(matchesListSearch('1234567', ['0300-1234567']), true);
  // Short digit terms do not phone-match everything.
  assert.equal(matchesListSearch('92', ['+92 300 1234567']), true); // literal hit
  assert.equal(matchesListSearch('99', ['+92 300 1234567']), false);
});

check('both owner lists render search, X of Y count, no-match + Clear', () => {
  assert.ok(owner.includes('aria-label="Search sellers"'));
  assert.ok(owner.includes('aria-label="Search payment requests"'));
  assert.ok(owner.includes('Showing {visibleSellers.length} of {oversightData.sellers.length} sellers'));
  assert.ok(owner.includes('Showing {visibleRequests.length} of {requests.length} payment requests'));
  assert.ok(owner.includes('No sellers match this search.'));
  assert.ok(owner.includes('No payment requests match this search.'));
  assert.ok(owner.includes("onClick={() => setSellerSearch('')}"));
  assert.ok(owner.includes("onClick={() => setRequestSearch('')}"));
  // Distinct from the truly-empty states, which stay.
  assert.ok(owner.includes('No sellers yet.'));
  assert.ok(owner.includes('No payment requests yet.'));
});

check('search filters copies by name/email/phone; stored order untouched', () => {
  assert.ok(owner.includes('matchesListSearch(sellerSearch, [s.name, s.email, s.phone])'));
  assert.ok(owner.includes('matchesListSearch(requestSearch, [r.name, r.email, r.phone])'));
  assert.ok(owner.includes('{visibleSellers.map((s) => ('));
  assert.ok(owner.includes('{visibleRequests.map((r) => ('));
  // CSV export still uses the full unfiltered lists.
  assert.ok(owner.includes('...oversightData.sellers.map((s) => [s.name, s.email'));
  assert.ok(owner.includes('...requests.map((r) => [r.name, r.email'));
});

console.log(`\n${passed} checks passed`);
