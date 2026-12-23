// Gap-hunt 2026-12-21 10:23 PKT — remaining optimistic false-success sites.
// Id-returning creators carry saveDone; every success claim / form
// clear below must wait for the server write to confirm.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const dash = read('../src/views/Dashboard.tsx');
const studio = read('../src/components/AgentStudio.tsx');
const aiHome = read('../src/views/AIHome.tsx');
const types = read('../src/lib/types.ts');
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

ok(types.includes('export interface CreatedRecord'), 'CreatedRecord type exists');
ok(dash.includes("const saveDone = enqueue('Client'") && dash.includes('return { id: client.id, saveDone }'), 'realAddClient returns saveDone');
ok(dash.includes("const saveDone = enqueue('Agent'") && dash.includes('return { id: agent.id, saveDone }'), 'realSaveAgent returns saveDone');
ok(!dash.includes("void enqueue('Client'") && !dash.includes("void enqueue('Agent'"), 'no discarded client/agent writes');
ok(dash.includes('Promise.all(saves).then((rs) => rs.every((r) => r !== false))'), 'guided build saveDone covers client+agent+source');
ok(aiHome.includes('ok = created.saveDone ? await created.saveDone : true'), 'guided form awaits save');
ok(aiHome.includes('nothing was created. Your answers are still here'), 'guided failure keeps answers');
ok(aiHome.indexOf('await created.saveDone') < aiHome.indexOf('clearGuidedDraft(draftKey);\n    saveGuidedAgentType(draftKey, null);\n    setCreatedName'), 'guided draft cleared only after save confirms');
ok(dash.includes('Client could not be added — your entries are still here'), 'add-client failure keeps form');
ok(dash.includes('Agent could not be saved — your form is still here'), 'form-builder failure keeps form');
ok(dash.includes("state === 'failed' ? 'Not saved — check price'"), 'price editor honest failure');
ok(!dash.includes("onSave(Math.max(0, Number(val) || 0)); setSaved(true)"), 'price no instant Saved');
ok(dash.includes('Reply was NOT sent — your text is still here'), 'support reply failure keeps text');
ok(dash.includes('was NOT saved — it is back to'), 'lead status failure explicit');
ok(dash.includes('could not be converted — the client was NOT saved'), 'prospect convert failure explicit');
ok(dash.includes('could not be published — it is NOT live yet'), 'publish failure explicit');
ok(dash.includes('could not be paused — it may still be answering'), 'pause failure explicit');
ok(studio.includes('async function addSourceConfirmed'), 'knowledge helper exists');
ok((studio.match(/addSourceConfirmed\(/g) ?? []).length >= 6, 'all knowledge add paths use helper');
ok(studio.includes('Knowledge could NOT be saved — your content is still here'), 'knowledge failure keeps content');
ok(studio.includes('Knowledge source could NOT be saved — your edits are still here'), 'knowledge edit failure keeps edits');
ok(studio.includes('could NOT be deleted — it is still in the knowledge base'), 'knowledge delete failure explicit');
ok(studio.includes('Contact could NOT be saved — the details are still here'), 'contact failure keeps details');
ok(studio.includes('could NOT be saved — see the error above'), 'CSV import reports failed rows');
ok(!studio.includes("p.onAddSource({ agentId: a.id, kind: 'text', title: srcTitle"), 'no direct optimistic text-source add');

console.log(`gap-hunt-2026-12-21i: ${n} checks PASS`);
