// Overnight Wave 7 batch C: owner announcement to all sellers
// (Owner A-Z item 9) — delta18 table + RLS, announcements.ts validation /
// visibility / demo store, owner compose tab, seller banner.
// Run: node tests/overnight-wave7-announcements.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  announcementState,
  createAnnouncement,
  dismissAnnouncement,
  isAnnouncementLive,
  listAnnouncements,
  loadActiveAnnouncements,
  loadDismissedAnnouncements,
  parseAnnouncementExpiry,
  setAnnouncementActive,
  validateAnnouncement,
  visibleAnnouncements,
} from '../src/lib/announcements.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const delta = read('supabase/delta18_announcements.sql');
const schema = read('supabase/schema.sql');
const lib = read('src/lib/announcements.ts');
const owner = read('src/views/OwnerDashboard.tsx');
const dash = read('src/views/Dashboard.tsx');

const NOW = new Date('2026-12-13T12:00:00Z');
const mk = (patch) => ({
  id: 'a1', title: 'T', body: 'B', active: true,
  createdAt: '2026-12-13T00:00:00Z', expiresAt: null, createdBy: null, ...patch,
});

// ---------- pure validation ----------
await check('validation trims and accepts a normal announcement', () => {
  const r = validateAnnouncement({ title: '  Maintenance  ', body: '  Sunday 2am  ' }, NOW);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { title: 'Maintenance', body: 'Sunday 2am', expiresAt: null });
});

await check('validation rejects empty / oversized title and body', () => {
  assert.equal(validateAnnouncement({ title: ' ', body: 'x' }, NOW).ok, false);
  assert.equal(validateAnnouncement({ title: 'x', body: '' }, NOW).ok, false);
  assert.equal(validateAnnouncement({ title: 'x'.repeat(121), body: 'x' }, NOW).ok, false);
  assert.equal(validateAnnouncement({ title: 'x'.repeat(120), body: 'x' }, NOW).ok, true);
  assert.equal(validateAnnouncement({ title: 'x', body: 'y'.repeat(2001) }, NOW).ok, false);
  assert.equal(validateAnnouncement({ title: 'x', body: 'y'.repeat(2000) }, NOW).ok, true);
});

await check('expiry parsing: blank = none, date = end of that day, garbage rejected', () => {
  assert.equal(parseAnnouncementExpiry(''), null);
  assert.equal(parseAnnouncementExpiry(null), null);
  assert.equal(parseAnnouncementExpiry(undefined), null);
  const end = parseAnnouncementExpiry('2026-12-20');
  assert.ok(end && new Date(end).getTime() > new Date('2026-12-20T12:00:00').getTime());
  assert.equal(parseAnnouncementExpiry('not-a-date'), undefined);
  assert.equal(parseAnnouncementExpiry('2026-02-31'), undefined);
});

await check('validation rejects a past expiry, accepts a future one', () => {
  assert.equal(validateAnnouncement({ title: 'x', body: 'y', expiresAt: '2026-12-01' }, NOW).ok, false);
  assert.equal(validateAnnouncement({ title: 'x', body: 'y', expiresAt: '2027-01-01' }, NOW).ok, true);
  assert.equal(validateAnnouncement({ title: 'x', body: 'y', expiresAt: 'junk' }, NOW).ok, false);
});

// ---------- pure visibility ----------
await check('state: active / inactive / expired, expiry boundary is expired', () => {
  assert.equal(announcementState(mk({}), NOW), 'active');
  assert.equal(announcementState(mk({ active: false }), NOW), 'inactive');
  assert.equal(announcementState(mk({ expiresAt: '2026-12-13T11:59:59Z' }), NOW), 'expired');
  assert.equal(announcementState(mk({ expiresAt: '2026-12-13T12:00:00Z' }), NOW), 'expired');
  assert.equal(announcementState(mk({ expiresAt: '2026-12-14T00:00:00Z' }), NOW), 'active');
  assert.equal(isAnnouncementLive(mk({ active: false, expiresAt: '2027-01-01T00:00:00Z' }), NOW), false);
});

await check('visible = live and not dismissed; inactive/expired never show', () => {
  const list = [
    mk({ id: 'live' }),
    mk({ id: 'gone', active: false }),
    mk({ id: 'old', expiresAt: '2026-12-01T00:00:00Z' }),
    mk({ id: 'seen' }),
  ];
  assert.deepEqual(visibleAnnouncements(list, ['seen'], NOW).map((a) => a.id), ['live']);
  assert.deepEqual(visibleAnnouncements(list, new Set(), NOW).map((a) => a.id), ['live', 'seen']);
});

// ---------- demo store flow (no Supabase env in node = demo mode) ----------
await check('demo: compose -> owner list -> seller feed -> deactivate -> reactivate', async () => {
  const created = await createAnnouncement({ title: 'Fee update', body: 'Details inside.' });
  assert.equal(created.error, null);
  assert.ok(created.data.id);
  assert.equal(created.data.active, true);

  const listed = await listAnnouncements();
  assert.equal(listed.error, null);
  assert.ok(listed.data.some((a) => a.id === created.data.id));

  const feed = await loadActiveAnnouncements();
  assert.ok(feed.data.some((a) => a.id === created.data.id));

  const off = await setAnnouncementActive(created.data.id, false);
  assert.equal(off.error, null);
  assert.equal(off.data.active, false);
  assert.ok(!(await loadActiveAnnouncements()).data.some((a) => a.id === created.data.id));
  // Still in the owner record after deactivation.
  assert.ok((await listAnnouncements()).data.some((a) => a.id === created.data.id && !a.active));

  const on = await setAnnouncementActive(created.data.id, true);
  assert.equal(on.data.active, true);
});

await check('demo: invalid compose and unknown id fail honestly, nothing stored', async () => {
  const before = (await listAnnouncements()).data.length;
  const bad = await createAnnouncement({ title: '', body: 'x' });
  assert.equal(bad.data, null);
  assert.ok(bad.error);
  assert.equal((await listAnnouncements()).data.length, before);
  const missing = await setAnnouncementActive('no-such-id', false);
  assert.equal(missing.data, null);
  assert.ok(missing.error);
});

await check('dismissals are per seller and capped-shape', () => {
  dismissAnnouncement('seller-a', 'ann-1');
  assert.deepEqual(loadDismissedAnnouncements('seller-a'), ['ann-1']);
  assert.deepEqual(loadDismissedAnnouncements('seller-b'), []);
  dismissAnnouncement('seller-a', 'ann-1'); // no duplicate
  assert.deepEqual(loadDismissedAnnouncements('seller-a'), ['ann-1']);
});

// ---------- delta18 SQL ----------
await check('delta18: table shape + length CHECKs + active default', () => {
  assert.ok(delta.includes('create table if not exists public.announcements'));
  for (const col of ['title text not null', 'body text not null',
    'active boolean not null default true', 'created_at timestamptz not null default now()',
    'expires_at timestamptz', 'created_by uuid']) {
    assert.ok(delta.includes(col), col);
  }
  assert.ok(delta.includes('char_length(btrim(title)) between 1 and 120'));
  assert.ok(delta.includes('char_length(btrim(body)) between 1 and 2000'));
});

await check('delta18 RLS: admin full, authenticated live-read only, anon nothing', () => {
  assert.ok(delta.includes('alter table public.announcements enable row level security'));
  assert.ok(delta.includes('revoke all on public.announcements from anon'));
  assert.ok(!/grant[^;]*on public\.announcements to anon/.test(delta));
  assert.ok(!/for \w+ to anon/.test(delta));
  const admin = delta.slice(delta.indexOf('create policy announcements_admin_all'));
  assert.ok(admin.slice(0, 300).includes('for all to authenticated'));
  assert.ok(admin.slice(0, 300).includes('using (public.is_platform_admin())'));
  assert.ok(admin.slice(0, 300).includes('with check (public.is_platform_admin())'));
  const readPol = delta.slice(delta.indexOf('create policy announcements_authenticated_read'));
  assert.ok(readPol.slice(0, 300).includes('for select to authenticated'));
  assert.ok(readPol.slice(0, 300).includes('active and (expires_at is null or expires_at > now())'));
  // No non-admin write policy exists.
  assert.equal((delta.match(/create policy/g) ?? []).length, 2);
});

await check('delta18 idempotent + audit CHECK extended with announcement actions', () => {
  for (const m of delta.matchAll(/create policy (\w+) on public\.(\w+)/g)) {
    assert.ok(delta.includes(`drop policy if exists ${m[1]} on public.${m[2]};`), m[1]);
  }
  assert.ok(!/\bdelete from\b|\bdrop table\b|\btruncate\b/i.test(delta));
  assert.ok(delta.includes("'announcement_create', 'announcement_change'"));
  assert.ok(delta.includes("'announcement'"));
  // Old actions all kept, so existing audit rows still satisfy the CHECK.
  for (const a of ['verify_payment', 'fee_change', 'promo_delete', 'renew_seller']) {
    assert.ok(delta.includes(`'${a}'`), a);
  }
  assert.ok(delta.includes("to_regclass('public.owner_audit_log') is not null"));
});

await check('schema.sql mirrors delta18 marked, delta25 at the end', () => {
  assert.ok(schema.includes('-- ===== mirrored from supabase/delta18_announcements.sql ====='));
  assert.ok(schema.includes(delta.trimEnd()));
  const delta20 = read('supabase/delta20_security.sql');
  assert.ok(schema.includes(delta20.trimEnd()));
  const delta21 = read('supabase/delta21_gapwave.sql');
  assert.ok(schema.includes(delta21.trimEnd()));
  const delta22 = read('supabase/delta22_bugs_audit.sql');
  assert.ok(schema.includes(delta22.trimEnd()));
  const delta24 = read('supabase/delta24_public_business_name.sql');
  assert.ok(schema.includes(delta24.trimEnd()));
  const delta25 = read('supabase/delta25_public_offline_message.sql');
  assert.ok(schema.trimEnd().endsWith(delta25.trimEnd())); // delta25 is now last
});

// ---------- wiring ----------
await check('lib: honest not-deployed error, audit RPC, demo store namespaced + capped', () => {
  assert.ok(lib.includes('delta18_announcements.sql'));
  assert.ok(lib.includes('Nothing was saved'));
  assert.ok(lib.includes("supabase.rpc('log_owner_action'"));
  assert.ok(lib.includes("'announcement_create'") && lib.includes("'announcement_change'"));
  assert.ok(lib.includes("'aw_demo_announcements_v1'"));
  assert.ok(lib.includes('DEMO_CAP = 50'));
  // Zero-row update is reported, never claimed as success.
  assert.ok(lib.includes('data.length === 0'));
});

await check('owner tab: compose + list + toggle, success only after write, in-app only', () => {
  assert.ok(owner.includes("setActiveTab('announcements')"));
  assert.ok(owner.includes('Publish announcement'));
  assert.ok(owner.includes('createAnnouncement({'));
  assert.ok(owner.includes('setAnnouncementActive(a.id, !a.active)'));
  assert.ok(owner.includes('no email or WhatsApp message is sent'));
  assert.ok(owner.includes('Showing now') && owner.includes('Expired') && owner.includes('Deactivated'));
  const panel = owner.slice(owner.indexOf('<h2>Announcement to all sellers</h2>'), owner.indexOf("activeTab === 'settings'"));
  assert.ok(!/wa\.me|mailto:|Send WhatsApp|Send email/i.test(panel));
});

await check('seller banner: top of dashboard, dismiss per seller, text-only render', () => {
  assert.ok(dash.includes('loadActiveAnnouncements()'));
  assert.ok(dash.includes('visibleAnnouncements(announcements, dismissedAnnouncements)'));
  assert.ok(dash.includes('dismissAnnouncement(announcementSellerKey, a.id)'));
  assert.ok(dash.includes('className="announcement-banner"'));
  // Rendered as text, never injected HTML.
  const banner = dash.slice(dash.indexOf('bannerAnnouncements.map'), dash.indexOf('bannerAnnouncements.map') + 900);
  assert.ok(banner.includes('{a.title}') && banner.includes('{a.body}'));
  assert.ok(!banner.includes('dangerouslySetInnerHTML'));
  // Banner sits above the main layout (near the top), after the header.
  assert.ok(dash.indexOf('announcement-banner') < dash.indexOf('dash-layout'));
});

await check('no reference-founder name, no price claim in the new surfaces', () => {
  for (const src of [delta, lib]) assert.ok(!/afaq/i.test(src));
  const panel = owner.slice(owner.indexOf('<h2>Announcement to all sellers</h2>'), owner.indexOf("activeTab === 'settings'"));
  assert.ok(!/afaq/i.test(panel));
  assert.ok(!/\$\d/.test(panel));
});

console.log(`\n${passed}/${passed} PASS`);
