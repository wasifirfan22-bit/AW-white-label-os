// Gap-hunt 2026-12-21 09:23 PKT — optimistic false-success wave.
// Real-mode writes go through enqueue() which resolves false on failure;
// callers must await it before claiming success / clearing input.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
const studio = readFileSync(new URL('../src/components/AgentStudio.tsx', import.meta.url), 'utf8');
const checkout = readFileSync(new URL('../src/views/Checkout.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

// Systemic: real wrappers return the enqueue promise instead of discarding it.
for (const label of ['Client update', 'Branding', 'Prospect demo', 'Booking update', 'Webhook', 'Payment record', 'Knowledge source', 'Support reply']) {
  ok(dash.includes(`return enqueue('${label}'`), `real wrapper returns enqueue promise: ${label}`);
}
ok(!/^\s+enqueue\('/m.test(dash.split('const eff')[0].split('function enqueue')[1] ?? ''), 'no discarded enqueue in real wrappers');
ok(dash.includes('saveDone'), 'payment link carries saveDone promise');
ok(dash.includes('do not send any link to the client'), 'failed payment link warns not to send');
ok(dash.includes("setLinkMsg('Creating payment link…')"), 'link URL shown only after save confirms');
ok(dash.includes('it is NOT recorded as Paid'), 'failed verify does not claim Paid');
ok(dash.includes('prev.filter((x) => x !== link.id)'), 'verify button unlocks after failure');
ok(dash.includes('your payment details were NOT updated'), 'settings failure is explicit');
ok(dash.includes('could not be approved'), 'client approve failure is explicit');
ok(dash.includes('do not send a test link yet'), 'prospect demo failure warns before sending');
ok(dash.includes('save-error-banner') && css.includes('.save-error-banner { position: sticky'), 'save error banner sticky/visible');
ok(dash.includes('role="alert"'), 'save error announced');
ok(!dash.includes("void copyText(p.signupLink"), 'signup copy result not ignored');
ok(!dash.includes('void copyText(link); setCopied(true)'), 'referral copy result not ignored');
ok(studio.includes('it may still be answering'), 'pause failure warns agent may still answer');
ok(studio.includes("note = ''") && studio.includes('copied.${note}'), 'test-link note only on copy success');
ok(checkout.includes('await copyTextWithFallback(value)') && checkout.includes('Copy failed — type it'), 'checkout IBAN copy failure honest (shared helper, 22z)');

console.log(`gap-hunt-2026-12-21h: ${n} checks PASS`);
