// Gap-hunt 2026-12-23l (Clients area): a suspended client had a tag
// and a filter but no way back to active (no Reactivate anywhere, Edit
// form has no status field), and a pending signup that duplicates an
// existing client (same phone under a second email — the RPC only
// blocks the same email) showed no warning, so the seller could
// approve both. Fix: Reactivate via the existing onUpdateClient
// status path + Possible-duplicate badge/note on pending requests.
// Run: node tests/gap-hunt-2026-12-23l.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pendingClientDuplicateNote } from '../src/lib/sellerFlowGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const dash = read('../src/views/Dashboard.tsx');
const guard = read('../src/lib/sellerFlowGuard.ts');

// ---------- pending duplicate note (pure helper) ----------
const clients = [
  { id: 'c1', businessName: 'Bright Salon', contactEmail: 'Owner@Bright.com', contactPhone: '+44 20 7946 0958', phone: '—', status: 'active' },
  { id: 'c2', businessName: 'City Gym', contactEmail: 'gym@example.com', contactPhone: '+1 555 010 2030', phone: '+1 555 010 2030', status: 'pending' },
];

check('pending duplicate by email (case-insensitive) names the other client + status', () => {
  const note = pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: ' owner@bright.COM ', contactPhone: '+92 300 1234567' });
  assert.match(note ?? '', /Bright Salon \(active\)/);
  assert.match(note ?? '', /contact email/);
});

check('pending duplicate by phone under a different email (+ vs 00, formatting)', () => {
  const note = pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: 'other@example.com', contactPhone: '0044 (20) 7946-0958' });
  assert.match(note ?? '', /Bright Salon \(active\)/);
  assert.match(note ?? '', /phone number/);
});

check('business phone also matches; pending-vs-pending duplicate is flagged', () => {
  const note = pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: 'new@example.com', phone: '15550102030' });
  assert.match(note ?? '', /City Gym \(pending\)/);
});

check('email match wins over an earlier phone match', () => {
  const note = pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: 'gym@example.com', contactPhone: '+44 20 7946 0958' });
  assert.match(note ?? '', /City Gym/);
  assert.match(note ?? '', /contact email/);
});

check('no false positives: self, unique contact, empty/short phone, missing fields', () => {
  assert.equal(pendingClientDuplicateNote(clients, clients[0]), null);
  assert.equal(pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: 'fresh@example.com', contactPhone: '+92 321 9998887' }), null);
  assert.equal(pendingClientDuplicateNote(clients, { id: 'c9', contactEmail: '', contactPhone: '123' }), null);
  assert.equal(pendingClientDuplicateNote(clients, { id: 'c9' }), null);
  assert.equal(pendingClientDuplicateNote([], { id: 'c9', contactEmail: 'a@b.com' }), null);
});

// ---------- wiring: pending badge + reactivate ----------
check('pending list renders Possible duplicate badge + note from the helper', () => {
  assert.ok(dash.includes('pendingClientDuplicateNote(p.state.clients, c)'));
  assert.ok(dash.includes('<span className="tag">Possible duplicate</span>'));
  assert.ok(guard.includes('export function pendingClientDuplicateNote('));
});

check('suspended client row has Reactivate via existing status-update path, with busy latch + feedback', () => {
  assert.ok(dash.includes("c.status === 'suspended' && p.onUpdateClient"));
  assert.ok(dash.includes("await p.onUpdateClient?.(c.id, { status: 'active' })"));
  assert.ok(dash.includes('reactivateBusyId'));
  assert.ok(dash.includes('reactivated — they can sign in to their portal again'));
  assert.ok(dash.includes('could not be reactivated'));
  // Reactivate is the only new status action: no client Suspend button
  // was added (suspend/delete stays a separate owner decision).
  assert.ok(!dash.includes('>Suspend</button>'));
});

console.log(`\n${passed} checks passed`);
