import { useEffect, useRef, useState } from 'react';
import type { AgentType, CreatedRecord, Prospect } from '../lib/types';
import { INDUSTRIES, industryChangeUpdate, suggestGoal } from '../lib/industries';
import { buildDemoFromUrl, buildDemoKnowledge } from '../lib/websiteDemo';
import {
  clearGuidedDraft,
  guidedChatDraftId,
  guidedDraftIsEmpty,
  loadGuidedDraftWithLegacy,
  saveGuidedDraft,
  type GuidedDraft,
} from '../lib/drafts';
import { detectAgentType, isBuildIntent } from '../lib/aiHomeIntent';
import {
  clearPendingGuidedRead,
  getPendingGuidedRead,
  guidedReadMetaMatches,
  registerGuidedRead,
  type GuidedReadMeta,
  type GuidedReadOutcome,
  type PendingGuidedRead,
} from '../lib/guidedRead';
import { buildOutreachDraft, outreachDraftText } from '../lib/outreach';
import { normalizeWebsiteUrl } from '../lib/sellerFlowGuard';
import { STUDIO_CAPS } from '../lib/agentStudioGuard';
import { loadAiHomeActiveChat, saveAiHomeActiveChat } from '../lib/navState';
import { TutorialVideo } from '../components/TutorialVideo';
import {
  askSellerAssistant,
  getGeminiStatus,
  getLastGeminiFailure,
  initGeminiStatus,
  isGeminiProxyConfigured,
  type ChatTurn,
  type GeminiConnectionStatus,
} from '../lib/gemini';

export interface GuidedAgentInput {
  businessName: string;
  industry: string;
  agentType: AgentType;
  agentName: string;
  website: string;
  goal: string;
  // Website facts the builder read (Step 2: URL → 30s demo). The agent's
  // knowledge starts with these — the business's own words — then the goal
  // and industry template. 'website' = fetched from the URL; 'pasted' =
  // the seller pasted the site text because the fetch was blocked.
  knowledge?: string[];
  knowledgeSource?: 'website' | 'pasted';
}

export function typeLabel(t: AgentType): string {
  return t === 'both' ? 'Voice + Chatbot' : t === 'voice' ? 'Voice Only' : 'Chatbot Only';
}

export const BUILD_CHIPS: { type: AgentType; label: string }[] = [
  { type: 'voice', label: 'Build AI Call Agent' },
  { type: 'chat', label: 'Build AI Chatbot' },
  { type: 'both', label: 'Build Call Agent + Chatbot' },
];

interface GuidedProps {
  onCreate: (input: GuidedAgentInput) => CreatedRecord;
  onCreated: (agentId: string) => void;
  initialAgentType?: AgentType;
  // Draft autosave key (seller id, or 'demo'): the in-progress build is
  // saved to localStorage so a tab switch / preview reload / remount
  // restores it instead of restarting from step 1 (Fix Batch 8).
  draftId?: string;
  // Pre-2026-12-21 shared draft key: claimed into this scope once, so an
  // in-progress build survives the move to per-chat drafts.
  legacyDraftId?: string;
}

// Guided build flow, in the chat column: industry picker, business name,
// then the agent form (Agent Name / Website / What should this assistant do?).
function guidedAgentTypeKey(draftKey: string): string {
  return `aw-guided-agent-type:${draftKey}`;
}
export function loadGuidedAgentType(draftKey: string): AgentType | null {
  try {
    const v = window.localStorage.getItem(guidedAgentTypeKey(draftKey));
    return v === 'voice' || v === 'chat' || v === 'both' ? v : null;
  } catch { return null; }
}
function saveGuidedAgentType(draftKey: string, t: AgentType | null) {
  try {
    if (t) window.localStorage.setItem(guidedAgentTypeKey(draftKey), t);
    else window.localStorage.removeItem(guidedAgentTypeKey(draftKey));
  } catch { /* private mode */ }
}

export function GuidedBuilder(p: GuidedProps) {
  const draftKey = p.draftId ?? 'demo';
  // Restore an in-progress build saved by the autosave below (tab switch,
  // preview reload, or the `key={chatKey}` remount all re-run this mount).
  const [savedDraft] = useState<GuidedDraft | null>(() => loadGuidedDraftWithLegacy(draftKey, p.legacyDraftId));
  const [step, setStep] = useState<'industry' | 'business' | 'form' | 'done'>(savedDraft?.step ?? 'industry');
  // One question at a time inside the form step (reference build flow):
  // agent name, then website, then what it should do. Field values and
  // the saved draft are untouched by which question is showing.
  const [formStep, setFormStep] = useState<'agent' | 'website' | 'goal'>('agent');
  const [industry, setIndustry] = useState(savedDraft?.industry ?? '');
  const [businessName, setBusinessName] = useState(savedDraft?.businessName ?? '');
  const [agentName, setAgentName] = useState(savedDraft?.agentName ?? '');
  const [website, setWebsite] = useState(savedDraft?.website ?? '');
  const [goal, setGoal] = useState(savedDraft?.goal ?? '');
  const [createdName, setCreatedName] = useState('');
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [err, setErr] = useState('');
  // Which field the error belongs to: the message sits at the card
  // bottom (offscreen on mobile), so the invalid field itself is
  // marked and focused, and editing it clears the stale error.
  const [errField, setErrField] = useState<'business' | 'agent' | 'goal' | null>(null);
  const [goalNote, setGoalNote] = useState('');
  const businessRef = useRef<HTMLInputElement | null>(null);
  const agentRef = useRef<HTMLInputElement | null>(null);
  const goalRef = useRef<HTMLTextAreaElement | null>(null);
  const websiteRef = useRef<HTMLInputElement | null>(null);
  function fieldError(field: 'business' | 'agent' | 'goal', message: string) {
    setErr(message);
    setErrField(field);
    const el = field === 'business' ? businessRef.current : field === 'agent' ? agentRef.current : goalRef.current;
    el?.focus();
  }
  function clearFieldError(field: 'business' | 'agent' | 'goal') {
    if (errField === field) { setErr(''); setErrField(null); }
  }
  // Website-read errors render next to the Read button that caused
  // them; the shared err sits at the card bottom, offscreen on mobile
  // when the seller taps Read at the top.
  const [webErr, setWebErr] = useState('');
  // URL → 30s demo: read the website and turn it into agent knowledge.
  const [webStatus, setWebStatus] = useState<'idle' | 'reading' | 'ready' | 'failed'>(
    savedDraft && savedDraft.webLines.length > 0 ? 'ready' : 'idle',
  );
  const [webNote, setWebNote] = useState(
    savedDraft && savedDraft.webLines.length > 0
      ? `${savedDraft.webLines.length} facts restored from your saved draft — they will become the agent's knowledge.`
      : '',
  );
  const [webLines, setWebLines] = useState<string[]>(savedDraft?.webLines ?? []);
  const [webSource, setWebSource] = useState<'website' | 'pasted'>(savedDraft?.webSource ?? 'website');
  const [pasteText, setPasteText] = useState(savedDraft?.pasteText ?? '');
  const [showPaste, setShowPaste] = useState(false);
  const agentType = p.initialAgentType ?? loadGuidedAgentType(draftKey) ?? 'both';
  // While creating (and after done) the form is locked: edits typed
  // during the save were never sent to the server, then the draft
  // was cleared on success — the seller's edit vanished while the
  // screen showed it as if the created agent had it.
  const formLocked = creating || step === 'done';
  // Latest field values for async read guards: the state variables in a
  // click handler's closure are frozen at click time, so comparing them
  // after an await can never detect an edit made while reading.
  const latestRef = useRef({ website, businessName, pasteText, industry });
  latestRef.current = { website, businessName, pasteText, industry };
  useEffect(() => { saveGuidedAgentType(draftKey, agentType); }, [draftKey, agentType]);

  // Draft autosave: every field/step change is written (debounced) so the
  // build survives leaving the tab. 'done' never saves — the agent exists
  // by then, and a finished build must not resurrect on the next New Agent.
  const draftRef = useRef<GuidedDraft>({
    step, industry, businessName, agentName, website, goal, webLines, webSource, pasteText,
  });
  draftRef.current = { step, industry, businessName, agentName, website, goal, webLines, webSource, pasteText };
  useEffect(() => {
    if (step === 'done') {
      clearGuidedDraft(draftKey);
      return;
    }
    const t = window.setTimeout(() => saveGuidedDraft(draftKey, draftRef.current), 300);
    return () => window.clearTimeout(t);
  }, [draftKey, step, industry, businessName, agentName, website, goal, webLines, webSource, pasteText]);
  // Set when the draft was deliberately cleared (agent created /
  // form reset): the unmount flush below must not resurrect it.
  // Typing into the fresh form re-arms autosave (effect below).
  const draftClearedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  useEffect(() => {
    if (step !== 'done' && !guidedDraftIsEmpty(draftRef.current)) {
      draftClearedRef.current = false;
    }
  }, [step, industry, businessName, agentName, website, goal, webLines, pasteText]);
  useEffect(() => {
    const flush = () => {
      if (!draftClearedRef.current && draftRef.current.step !== 'done') {
        saveGuidedDraft(draftKey, draftRef.current);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [draftKey]);
  // Tab/chat switch unmounts the builder inside the 300ms autosave
  // debounce: flush the latest fields on unmount so the last edit
  // (often the business name) is not lost.
  useEffect(() => () => {
    if (!draftClearedRef.current && draftRef.current.step !== 'done') {
      saveGuidedDraft(draftKey, draftRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function clearWebLines(note = '') {
    setWebLines([]);
    setWebStatus('idle');
    setWebNote(note);
  }
  function changeWebsite(v: string) {
    setWebsite(v);
    setWebErr('');
    // An in-flight read for the old site must not land on the new one.
    clearPendingGuidedRead(draftKey);
    if (webLines.length > 0 && webSource === 'website') {
      clearWebLines('Website changed — read the new website to rebuild the agent knowledge.');
    }
  }
  function changeBusinessName(v: string) {
    setBusinessName(v);
    clearFieldError('business');
    clearPendingGuidedRead(draftKey);
    if (webLines.length > 0) {
      clearWebLines('Business changed — the previous facts were cleared. Read the website again.');
    }
  }
  function changePasteText(v: string) {
    setPasteText(v);
    setWebErr('');
    clearPendingGuidedRead(draftKey);
    if (webLines.length > 0 && webSource === 'pasted') {
      clearWebLines('Pasted text changed — tap “Use pasted text” to rebuild the agent knowledge.');
    }
  }

  // Apply a settled read to this mount. A read that settles while
  // the builder is unmounted (tab/chat switch) is NOT consumed
  // here: the registry merges its facts into the saved draft, and
  // the next mount picks the outcome up below.
  function applyReadOutcome(entry: PendingGuidedRead, outcome: GuidedReadOutcome) {
    if (!mountedRef.current) return;
    if (!guidedReadMetaMatches(entry.meta, latestRef.current)) {
      clearPendingGuidedRead(draftKey, entry);
      clearWebLines(
        entry.meta.kind === 'website'
          ? 'Website/business changed while reading — read it again for the current business.'
          : 'Business/pasted text changed while building — use the pasted text again.',
      );
      return;
    }
    if (outcome.ok) {
      setWebLines(outcome.lines);
      setWebSource(outcome.source);
      setWebStatus('ready');
      if (outcome.source === 'website') setShowPaste(false);
      setWebNote(outcome.note);
      // The draft holds the facts now (registry merge + autosave).
      clearPendingGuidedRead(draftKey, entry);
    } else {
      // A failed re-read must not keep the previous site's facts.
      // The entry stays registered so leaving and returning still
      // shows the failure + paste fallback instead of a blank idle.
      setWebLines([]);
      setWebStatus('failed');
      setShowPaste(outcome.showPaste);
      setWebNote(outcome.note);
    }
  }

  function startRegisteredRead(meta: GuidedReadMeta, run: () => Promise<GuidedReadOutcome>) {
    const entry = registerGuidedRead(draftKey, meta, run);
    void entry.promise.then((outcome) => applyReadOutcome(entry, outcome));
  }

  // Remount pickup: a read started before a tab/chat switch is
  // still registered — show its reading state and apply its result
  // when it lands, instead of an idle builder with the facts lost.
  useEffect(() => {
    const entry = getPendingGuidedRead(draftKey);
    if (!entry) return;
    if (!guidedReadMetaMatches(entry.meta, latestRef.current)) {
      clearPendingGuidedRead(draftKey, entry);
      return;
    }
    if (entry.outcome) {
      // Settled while away. Success already restored via the draft;
      // re-applying also restores the note / failure paste box.
      applyReadOutcome(entry, entry.outcome);
    } else {
      setWebStatus('reading');
      setWebNote(
        entry.meta.kind === 'website'
          ? 'Reading your website… this usually takes a few seconds.'
          : 'Turning the pasted text into agent knowledge…',
      );
      void entry.promise.then((outcome) => applyReadOutcome(entry, outcome));
    }
    // Mount-only: latestRef/applyReadOutcome read current state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function readWebsite() {
    if (webStatus === 'reading') return;
    const normalized = normalizeWebsiteUrl(website);
    if (!normalized.ok) { setWebErr(normalized.error); websiteRef.current?.focus(); return; }
    const site = normalized.value;
    if (!site) { setWebErr('Enter the website address first.'); websiteRef.current?.focus(); return; }
    setWebErr('');
    setWebStatus('reading');
    setWebNote('Reading your website… this usually takes a few seconds.');
    const forBusiness = businessName.trim();
    startRegisteredRead(
      { kind: 'website', site, businessName: forBusiness, industry, pasteText },
      async (): Promise<GuidedReadOutcome> => {
        let result: Awaited<ReturnType<typeof buildDemoFromUrl>>;
        try {
          result = await buildDemoFromUrl(site, forBusiness || 'This business');
        } catch {
          // A throw used to strand webStatus='reading' — the Read
          // button stayed disabled forever with no paste fallback.
          return {
            ok: false, lines: [], source: 'website', showPaste: true,
            note: 'The website could not be read just now. Try again, or paste the website text below.',
          };
        }
        if (result.ok) {
          return {
            ok: true, lines: result.lines, source: 'website', showPaste: false,
            note: `${result.lines.length} facts read from ${result.url}${result.usedGemini ? ' — polished by AI' : ' (AI unavailable, used the site text as written)'}. Review them below; they become the agent's knowledge.`,
          };
        }
        return { ok: false, lines: [], source: 'website', showPaste: true, note: result.reason };
      },
    );
  }

  function usePastedText() {
    if (webStatus === 'reading') return;
    if (pasteText.trim().length < 40) { setWebErr('Paste a bit more text from the website (at least a few sentences).'); return; }
    setWebErr('');
    setWebStatus('reading');
    setWebNote('Turning the pasted text into agent knowledge…');
    const forBusiness = businessName.trim();
    const forPaste = pasteText;
    startRegisteredRead(
      { kind: 'pasted', site: '', businessName: forBusiness, industry, pasteText: forPaste },
      async (): Promise<GuidedReadOutcome> => {
        let built: Awaited<ReturnType<typeof buildDemoKnowledge>>;
        try {
          built = await buildDemoKnowledge(forPaste, forBusiness || 'This business');
        } catch {
          return {
            ok: false, lines: [], source: 'pasted', showPaste: true,
            note: 'The pasted text could not be turned into knowledge just now — tap “Use pasted text” to try again.',
          };
        }
        return {
          ok: true, lines: built.lines, source: 'pasted', showPaste: true,
          note: `${built.lines.length} facts taken from the text you pasted${built.usedGemini ? ' — polished by AI' : ''}. Review them below; they become the agent's knowledge.`,
        };
      },
    );
  }

  function pickIndustry(v: string) {
    // After Create, the pills stayed live: tapping one jumped the
    // finished build back to the business step with every field
    // filled, one Next + Create away from a duplicate agent. And
    // tapping the already-selected pill on the form step kicked the
    // seller back a step for no reason.
    if (step === 'done' || creatingRef.current) return;
    if (v === industry && step !== 'industry') return;
    if (v !== industry) clearPendingGuidedRead(draftKey);
    // Captured facts were cleared silently: the seller created the
    // agent believing the website knowledge was still attached.
    if (v !== industry && webLines.length > 0) {
      clearWebLines('Industry changed — the captured facts were cleared. Read the website or use the pasted text again.');
    }
    const upd = industryChangeUpdate({ from: industry, to: v, businessName, voiceGoal: goal, chatbotGoal: '' });
    setIndustry(v);
    setGoal(upd.voiceGoal);
    if (v !== industry && step === 'form') {
      setGoalNote(upd.kept.length
        ? 'Industry changed. Your edited goal was kept — only the industry changed.'
        : `Industry changed — the goal now uses the "${v}" template. You can edit it.`);
    }
    // Changing industry from the form keeps the seller on the form
    // (business name is already answered); earlier steps still ask it.
    setStep(step === 'form' ? 'form' : 'business');
  }

  function submitBusiness() {
    // Junk names ("!!!", "123") created a client and a greeting
    // "Welcome to !!!" — same any-script letter rule as client
    // signup / seller landing.
    if (!businessName.trim() || !/\p{L}/u.test(businessName)) {
      fieldError('business', 'Please enter the real business name.');
      return;
    }
    setErr('');
    setErrField(null);
    if (!agentName.trim()) setAgentName('Sarah');
    setFormStep('agent');
    setStep('form');
  }

  async function submitForm() {
    // Ref guard: the creating state is stale in a same-tick double
    // click, which created two agents/clients.
    if (creatingRef.current) return;
    if (webStatus === 'reading') {
      setErr('Still reading the website — wait for the facts to appear, then tap Create so they are saved with the agent.');
      return;
    }
    if (!industry.trim()) { setErr('Choose your industry first.'); setErrField(null); setStep('industry'); return; }
    if (!businessName.trim() || !/\p{L}/u.test(businessName)) {
      setStep('business');
      // The business input mounts with the step change; focus after it.
      window.setTimeout(() => fieldError('business', 'Please enter the real business name.'), 0);
      return;
    }
    if (!agentName.trim() || !/\p{L}/u.test(agentName)) {
      setFormStep('agent');
      window.setTimeout(() => fieldError('agent', 'Please enter a real agent name, like Sarah.'), 0);
      return;
    }
    if (!goal.trim()) { setFormStep('goal'); window.setTimeout(() => fieldError('goal', 'Please describe what this assistant should do.'), 0); return; }
    const normalizedSite = normalizeWebsiteUrl(website);
    if (!normalizedSite.ok) { setFormStep('website'); setWebErr(normalizedSite.error); window.setTimeout(() => websiteRef.current?.focus(), 0); return; }
    const site = normalizedSite.value;
    setErr('');
    setErrField(null);
    creatingRef.current = true;
    setCreating(true);
    let created: CreatedRecord;
    let ok: boolean;
    try {
      created = p.onCreate({
        businessName: businessName.trim(),
        industry,
        agentType,
        agentName: agentName.trim(),
        website: site,
        goal: goal.trim(),
        knowledge: webLines.length > 0 ? webLines : undefined,
        knowledgeSource: webLines.length > 0 ? webSource : undefined,
      });
      // The draft is cleared and success claimed only after the server
      // confirms the client/agent/knowledge writes. On failure the form
      // (and its autosaved draft) stays exactly as typed for a retry.
      ok = created.saveDone ? await created.saveDone : true;
    } catch {
      // A throw/rejection used to strand creating=true: Create stayed
      // disabled forever with no error.
      creatingRef.current = false;
      setCreating(false);
      setErr('Your agent could not be saved — your answers are still here; check the error above and tap Create again.');
      return;
    }
    creatingRef.current = false;
    setCreating(false);
    if (!ok) {
      setErr('Your agent could not be saved — nothing was created. Your answers are still here; check the error above and tap Create again.');
      return;
    }
    draftClearedRef.current = true;
    clearPendingGuidedRead(draftKey);
    clearGuidedDraft(draftKey);
    saveGuidedAgentType(draftKey, null);
    setCreatedName(agentName.trim());
    setStep('done');
    p.onCreated(created.id);
  }

  function reset() {
    draftClearedRef.current = true;
    clearPendingGuidedRead(draftKey);
    clearGuidedDraft(draftKey);
    saveGuidedAgentType(draftKey, null);
    setStep('industry');
    setIndustry('');
    setBusinessName('');
    setAgentName('');
    setWebsite('');
    setGoal('');
    setCreatedName('');
    setErr('');
    setErrField(null);
    setGoalNote('');
    setWebErr('');
    setWebStatus('idle');
    setWebNote('');
    setWebLines([]);
    setPasteText('');
    setShowPaste(false);
  }

  // The website-read result + paste fallback, shown on BOTH the business
  // step (where the first "Read website" button lives) and the form step —
  // before Batch 8 it only appeared on the form step, so a seller who read
  // the site early never saw what was captured, or the paste box.
  function renderWebResult() {
    return (
      <>
        {webStatus === 'ready' && webLines.length > 0 && (
          <div className="card wide">
            <strong className="small">KNOWLEDGE FROM {webSource === 'website' ? 'YOUR WEBSITE' : 'PASTED TEXT'} ({webLines.length} facts)</strong>
            <ul className="small" style={{ overflowWrap: 'anywhere' }}>
              {webLines.slice(0, 5).map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            {webLines.length > 5 && <p className="muted small">+ {webLines.length - 5} more facts — saved with the agent.</p>}
          </div>
        )}
        {showPaste && (
          <label className="block">PASTE YOUR WEBSITE TEXT
            <textarea
              rows={5}
              disabled={formLocked}
              maxLength={STUDIO_CAPS.kbContent}
              value={pasteText}
              onChange={(e) => changePasteText(e.target.value)}
              placeholder="Paste homepage text — services, prices, hours, address, phone."
              aria-label="Paste your website text"
            />
          </label>
        )}
        {showPaste && (
          <div className="cta-row">
            <button className="btn small" type="button" onClick={usePastedText} disabled={formLocked || webStatus === 'reading'}>
              Use pasted text
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="ai-chat-flow">
      <div className="bubble agent">
        Let&apos;s build your AI agent. Choose your industry:
      </div>

      <div className="industry-grid" role="group" aria-label="Industry">
        {INDUSTRIES.map((i) => (
          <button
            key={i.name}
            type="button"
            className={`industry-pill ${industry === i.name ? 'selected' : ''}`}
            aria-pressed={industry === i.name}
            disabled={formLocked}
            onClick={() => pickIndustry(i.name)}
          >
            {i.name}
          </button>
        ))}
      </div>

      {step !== 'industry' && (
        <>
          <div className="bubble user">{industry}</div>
          <div className="bubble agent">What is the business name?</div>
          {step === 'business' && (
            <div className="ai-inline-row">
              <input
                ref={businessRef}
                disabled={formLocked}
                maxLength={STUDIO_CAPS.businessName}
                value={businessName}
                onChange={(e) => changeBusinessName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitBusiness()}
                placeholder="e.g. Bright Services"
                aria-label="Business name"
                aria-invalid={errField === 'business' || undefined}
                aria-describedby={errField === 'business' ? 'guided-business-err' : undefined}
              />
              <button className="btn primary" disabled={formLocked} onClick={submitBusiness}>Next</button>
            </div>
          )}
          {step === 'business' && err && <p className="err small" role="alert" id="guided-business-err">{err}</p>}
        </>
      )}

      {(step === 'form' || step === 'done') && (
        <>
          <div className="bubble user">{businessName}</div>
          <div className="bubble agent">
            {step === 'done' ? 'All set.' : formStep === 'agent' ? 'What should we call your agent?' : formStep === 'website' ? 'What is the business website? (optional)' : 'What should this assistant do?'}
          </div>

          <div className="card wide ai-agent-form">
            {step === 'form' && formStep === 'agent' && (<>
            <label className="block">AGENT NAME *
              <input ref={agentRef} disabled={formLocked} maxLength={STUDIO_CAPS.name} value={agentName}
                onChange={(e) => { setAgentName(e.target.value); clearFieldError('agent'); }}
                onKeyDown={(e) => e.key === 'Enter' && setFormStep('website')}
                placeholder="e.g. Sarah" aria-label="Agent name"
                aria-invalid={errField === 'agent' || undefined}
                aria-describedby={errField === 'agent' ? 'guided-form-err' : undefined} />
            </label>
            <div className="cta-row">
              <button className="btn ghost" disabled={creating} onClick={() => setStep('business')}>← Back</button>
              <button className="btn primary" disabled={formLocked} onClick={() => { if (!agentName.trim() || !/\p{L}/u.test(agentName)) { fieldError('agent', 'Please enter a real agent name, like Sarah.'); return; } setErr(''); setFormStep('website'); }}>Next</button>
            </div>
            </>)}
            {step === 'form' && formStep === 'website' && (<>
            <label className="block">WEBSITE (optional)
              <input ref={websiteRef} disabled={formLocked} maxLength={STUDIO_CAPS.website} value={website}
                onChange={(e) => changeWebsite(e.target.value)} placeholder="https://yourwebsite.com"
                aria-label="Website (optional)" aria-invalid={webErr ? true : undefined}
                aria-describedby={webErr ? 'guided-web-err' : undefined} />
            </label>
            <div className="cta-row">
              <button className="btn small" type="button" onClick={readWebsite} disabled={formLocked || webStatus === 'reading'}>
                {webStatus === 'reading' ? 'Reading website…' : 'Read website — build knowledge in 30 seconds'}
              </button>
            </div>
            {webNote && <p className="muted small" role="status" style={{ overflowWrap: 'anywhere' }}>{webNote}</p>}
            {webErr && <p className="err small" role="alert" id="guided-web-err">{webErr}</p>}
            {renderWebResult()}
            <div className="cta-row">
              <button className="btn ghost" disabled={creating} onClick={() => setFormStep('agent')}>← Back</button>
              <button className="btn primary" disabled={formLocked || webStatus === 'reading'} onClick={() => setFormStep('goal')}>{website.trim() ? 'Next' : 'Skip'}</button>
            </div>
            </>)}
            {step === 'form' && formStep === 'goal' && (<>
            <label className="block">WHAT SHOULD THIS ASSISTANT DO?
              <textarea ref={goalRef} rows={4} disabled={formLocked} maxLength={STUDIO_CAPS.voiceGoal} value={goal}
                onChange={(e) => { setGoal(e.target.value); clearFieldError('goal'); }}
                placeholder="e.g. Answer calls, take orders, notify the team."
                aria-label="What should this assistant do?"
                aria-invalid={errField === 'goal' || undefined}
                aria-describedby={errField === 'goal' ? 'guided-form-err' : undefined} />
            </label>
            {goalNote && <p className="muted small" role="status">{goalNote}</p>}
            <div className="cta-row">
              <button className="btn small" disabled={formLocked} onClick={() => { const suggestion = suggestGoal(industry, businessName.trim(), 'voice'); if (goal.trim() && goal.trim() !== suggestion && !window.confirm('Replace your edited goal text with the suggestion?')) return; setGoal(suggestion); clearFieldError('goal'); setGoalNote('Suggestion applied (local template — no AI call was made).'); }}>Let AI Suggest</button>
            </div>
            <div className="cta-row">
              <button className="btn ghost" disabled={creating} onClick={() => setFormStep('website')}>← Back</button>
              <button className="btn primary big" disabled={creating || webStatus === 'reading'} onClick={submitForm}>{creating ? 'Creating…' : agentType === 'voice' ? 'Create Call Agent' : agentType === 'chat' ? 'Create Chatbot' : 'Create Agent & Chatbot'}</button>
            </div>
            </>)}
            {step === 'done' && (
              <>
                <div className="bubble agent">
                  Your {agentType === 'voice' ? 'AI Call Agent' : agentType === 'chat' ? 'Chatbot' : 'AI Call Agent & Chatbot'} &ldquo;{createdName}&rdquo; is ready. I&apos;m opening Agent Builder now&hellip;
                </div>
                <button className="btn" onClick={reset}>Create Another Agent</button>
              </>
            )}
            {err && <p className="err" role="alert" id="guided-form-err">{err}</p>}
          </div>
        </>
      )}
      {err && step === 'industry' && <p className="err" role="alert">{err}</p>}
    </div>
  );
}

// ---- AI lead finder ----

export interface FinderResult {
  businessName: string;
  email: string;
  industry: string;
}

export function parseFinderQuery(text: string): { count: number; niche: string; city: string } | null {
  const m = text.trim().match(/find\s+me\s+(\d+)?\s*emails?\s+of\s+(.+)/i);
  if (!m) return null;
  const rest = m[2].trim().replace(/\s+$/, '');
  if (!rest) return null;
  // Multiword niche and city: "dental clinics in New York" ->
  // niche "dental clinics", city "New York". Without " in ", the whole
  // phrase is the niche and no city filter applies.
  const inMatch = rest.match(/^(.+?)\s+in\s+(.+)$/i);
  const niche = (inMatch ? inMatch[1] : rest).trim();
  const city = inMatch ? inMatch[2].trim() : '';
  if (!niche) return null;
  return { count: m[1] ? Math.max(1, Math.min(50, Number(m[1]))) : 10, niche, city };
}

function stem(w: string): string {
  return w.toLowerCase().replace(/s$/, '');
}

export function findProspects(
  prospects: Prospect[],
  niche: string,
  count: number,
  city = '',
): FinderResult[] {
  const terms = [...new Set(niche.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem))];
  const cityNorm = city.trim().toLowerCase();
  // Whole-word matching only: substring hits sent outreach drafts to
  // the wrong businesses ("art" matched Smart Cuts, "spa" matched
  // Spalding Dental, city "London" matched Londonderry Salon).
  const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const scored = (prospects ?? [])
    .filter((pr) => pr && typeof pr.businessName === 'string' && typeof pr.industry === 'string')
    .filter((pr) => {
      if (!cityNorm) return true;
      const prospectCity = (typeof pr.city === 'string' ? pr.city : '').trim().toLowerCase();
      if (prospectCity === cityNorm) return true;
      // Multiword city ("New York") as a whole phrase in the name,
      // never as a substring of a longer word.
      const nameWords = wordsOf(pr.businessName);
      const cityWords = wordsOf(cityNorm);
      return cityWords.length > 0
        && nameWords.some((_, i) => cityWords.every((w, j) => nameWords[i + j] === w));
    })
    .map((pr) => {
      const words = wordsOf(`${pr.businessName} ${pr.industry}`);
      const hits = terms.filter((t) => words.some((w) => w === t || stem(w) === t)).length;
      return { pr, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  // The query asks for emails: a prospect with no usable email (or a
  // duplicate of one already listed) is a dead result row. Dedupe
  // AFTER niche/city filtering — deduping first let a non-matching
  // prospect with the same email (same owner, second business) hide
  // the matching one, and the finder reported zero results.
  const seenEmails = new Set<string>();
  const results: FinderResult[] = [];
  for (const { pr } of scored) {
    const email = (typeof pr.email === 'string' ? pr.email : '').trim();
    const emailKey = email.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailKey) || seenEmails.has(emailKey)) continue;
    seenEmails.add(emailKey);
    // Trimmed email: the stored value could carry spaces, which broke
    // the mailto link and the copied list.
    results.push({ businessName: pr.businessName, email, industry: pr.industry });
    if (results.length >= count) break;
  }
  return results;
}

interface FinderBlockProps {
  query: string;
  results: FinderResult[];
  requested: number;
  note: string;
  // Parsed from the finder query ("... in London"); used in the draft.
  city?: string;
  sellerName?: string;
  brandName?: string;
  // Seller's client signup / landing link, filled into every draft.
  landingLink?: string;
}

// One CSV cell: always quoted (embedded quotes doubled), and a leading
// =, +, -, @, tab or carriage return is prefixed with an apostrophe so a
// spreadsheet cannot execute the cell as a formula (formula injection —
// prospect names/emails are user-entered text).
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function FinderResults(p: FinderBlockProps) {
  const [copied, setCopied] = useState('');
  const [copiedIsError, setCopiedIsError] = useState(false);
  const [sourceFor, setSourceFor] = useState<string | null>(null);
  const [draftFor, setDraftFor] = useState<string | null>(null);

  function draftForResult(r: FinderResult) {
    return buildOutreachDraft({
      businessName: r.businessName,
      industry: r.industry,
      city: p.city,
      sellerName: p.sellerName,
      brandName: p.brandName,
      landingLink: p.landingLink,
    });
  }

  async function copyDraft(r: FinderResult) {
    try {
      await navigator.clipboard.writeText(outreachDraftText(draftForResult(r)));
      setCopied(`Email draft for ${r.businessName} copied — paste it into Gmail.`);
      setCopiedIsError(false);
    } catch {
      setCopied('Copy failed — please select the draft text and copy it manually.');
      setCopiedIsError(true);
    }
  }

  async function copyAll() {
    const text = p.results.map((r) => `${r.businessName} <${r.email}>`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied all emails.');
      setCopiedIsError(false);
    } catch {
      setCopied('Copy failed — please select the list and copy it manually.');
      setCopiedIsError(true);
    }
  }

  function exportList() {
    const csv = [
      ['Business Name', 'Email', 'Industry'].map(csvCell).join(','),
      ...p.results.map((r) => [r.businessName, r.email, r.industry].map(csvCell).join(',')),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const aEl = document.createElement('a');
    aEl.href = url;
    aEl.download = 'leads.csv';
    aEl.click();
    // Revoking synchronously can cancel the download in some browsers.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    // The download itself cannot be confirmed from here — say so
    // instead of claiming the file definitely landed.
    setCopied('Export started — check your downloads for leads.csv.');
    setCopiedIsError(false);
  }

  return (
    <div className="finder-results">
      <div className="finder-head">
        <strong>
          {p.results.length} result{p.results.length === 1 ? '' : 's'} for &ldquo;{p.query}&rdquo;
        </strong>
        {/* No results: Copy/Export claimed success ("Copied all
            emails.") for an empty list — hide them until there is
            something to copy. */}
        {p.results.length > 0 && (
          <div className="row-actions">
            <button className="btn small" onClick={copyAll}>Copy all</button>
            <button className="btn small" onClick={exportList}>Export list</button>
          </div>
        )}
      </div>
      {p.results.length === 0 ? (
        <p className="muted">
          No matches in your prospects. Add prospects to search them here.
        </p>
      ) : (
        <ul className="list">
          {p.results.map((r) => {
            const draft = draftForResult(r);
            return (
            <li key={r.email} className="client-row">
              <div className="client-main">
                <strong>{r.businessName}</strong>
                <div className="muted small">{r.email} · {r.industry}</div>
                {sourceFor === r.email && (
                  <div className="muted small">Source: your Prospects list.</div>
                )}
                {draftFor === r.email && (
                  <div className="outreach-draft">
                    <div className="muted small">Subject</div>
                    <strong style={{ overflowWrap: 'anywhere' }}>{draft.subject}</strong>
                    <pre className="outreach-draft-body" style={{ overflowWrap: 'anywhere' }}>{draft.body}</pre>
                    <div className="row-actions">
                      <button className="btn small" onClick={() => copyDraft(r)}>Copy email</button>
                      <a
                        className="btn small"
                        href={`mailto:${r.email}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`}
                      >
                        Send Email
                      </a>
                    </div>
                  </div>
                )}
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => setDraftFor(draftFor === r.email ? null : r.email)}>
                  {draftFor === r.email ? 'Hide email' : 'Write email'}
                </button>
                <a
                  className="btn small"
                  href={`mailto:${r.email}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`}
                >
                  Send Email
                </a>
                <a
                  className="btn small"
                  href={`https://www.google.com/search?q=${encodeURIComponent(r.businessName)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Search web
                </a>
                <button className="btn small" onClick={() => setSourceFor(sourceFor === r.email ? null : r.email)}>Source</button>
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {p.note && <p className="muted small">{p.note}</p>}
      {copied && <p className={copiedIsError ? 'err' : 'ok'} role={copiedIsError ? 'alert' : 'status'}>{copied}</p>}
    </div>
  );
}

// ---- AI Home shell ----

interface AskMessage {
  role: 'user' | 'agent';
  text: string;
  source?: 'ai' | 'offline';
}

interface ChatRecord {
  id: string;
  title: string;
  kind: 'build' | 'finder' | 'ask';
  agentType?: AgentType;
  messages?: AskMessage[];
  prompt: string;
  results?: FinderResult[];
  requested?: number;
  note?: string;
  city?: string;
}

interface AIHomeProps {
  agentCount: number;
  leadCount: number;
  clientCount: number;
  // Real usage numbers (same as the Advanced Dashboard card), shown on
  // the first screen so usage is visible without opening the overview tab.
  usageSummary?: string;
  sellerName: string;
  brandName: string;
  // Seller's client signup / landing link for outreach email drafts.
  landingLink?: string;
  // Seller id for the GuidedBuilder draft key ('demo' when absent).
  sellerId?: string;
  prospects: Prospect[];
  /** Public demo sandbox: AI answers via the anon rate-limited proxy,
   *  never via whatever seller session is signed in in this browser. */
  demoMode?: boolean;
  onCreate: (input: GuidedAgentInput) => CreatedRecord;
  onCreated: (agentId: string) => void;
  onOpenAdvanced: () => void;
  onLogout?: () => void;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// AI Home chat history survives leaving for the Advanced Dashboard and
// coming back (AIHome unmounts on tab switch, so useState alone lost
// every chat and the sidebar read "No chats yet"). History is the
// seller's own prompts/answers only — no keys or secrets are stored.
function chatHistoryKey(sellerId?: string): string {
  return `aw-ai-home-chats:${sellerId ?? 'demo'}`;
}
export function loadChatHistory(sellerId?: string): ChatRecord[] {
  try {
    const raw = window.localStorage.getItem(chatHistoryKey(sellerId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(parsed)) return [];
    // Deep-validate: a corrupt record (messages/results not arrays of
    // the right shape) used to crash AI Home on every mount — the
    // seller could never get past it without clearing storage.
    const clean: ChatRecord[] = [];
    const seenIds = new Set<string>();
    for (const c of parsed) {
      if (!c || typeof c !== 'object') continue;
      const r = c as ChatRecord;
      if (typeof r.id !== 'string' || !r.id || typeof r.title !== 'string') continue;
      // Duplicate ids (corrupt storage) broke React keys and made
      // open/update hit two chats at once; first copy wins.
      if (seenIds.has(r.id)) continue;
      seenIds.add(r.id);
      if (!['build', 'finder', 'ask'].includes(r.kind)) continue;
      clean.push({
        id: r.id,
        title: r.title,
        kind: r.kind,
        agentType: r.agentType === 'voice' || r.agentType === 'chat' || r.agentType === 'both' ? r.agentType : undefined,
        prompt: typeof r.prompt === 'string' ? r.prompt : '',
        // Capped like the chat count: an unbounded restored transcript
        // re-saved on every mount eventually blew the storage quota,
        // after which ALL history silently stopped persisting.
        messages: Array.isArray(r.messages)
          ? r.messages
              .filter((m) => m && (m.role === 'user' || m.role === 'agent') && typeof m.text === 'string')
              .slice(-100)
              .map((m) => ({ ...m, text: m.text.slice(0, 8000) }))
          : undefined,
        results: Array.isArray(r.results)
          ? r.results
              .filter((x) => x && typeof x.businessName === 'string' && typeof x.email === 'string' && typeof x.industry === 'string')
              .slice(0, 50)
          : undefined,
        requested: typeof r.requested === 'number' && Number.isFinite(r.requested) ? r.requested : undefined,
        note: typeof r.note === 'string' ? r.note : undefined,
        city: typeof r.city === 'string' ? r.city : undefined,
      });
      if (clean.length >= 30) break;
    }
    return clean;
  } catch {
    return [];
  }
}

export default function AIHome(p: AIHomeProps) {
  const [chats, setChats] = useState<ChatRecord[]>(() => loadChatHistory(p.sellerId));
  // Which seller the in-memory chats belong to. When sellerId changes
  // (demo -> signed-in, account switch) reload that seller's history
  // instead of writing the previous seller's chats over theirs.
  const chatsOwnerRef = useRef(p.sellerId);
  useEffect(() => {
    if (chatsOwnerRef.current !== p.sellerId) {
      chatsOwnerRef.current = p.sellerId;
      const loaded = loadChatHistory(p.sellerId);
      setChats(loaded);
      const saved = loadAiHomeActiveChat(p.sellerId ?? 'demo');
      setActiveId(saved && loaded.some((c) => c.id === saved) ? saved : null);
      return;
    }
    try {
      window.localStorage.setItem(chatHistoryKey(p.sellerId), JSON.stringify(chats.slice(0, 30)));
    } catch { /* storage full/blocked — history stays in memory */ }
  }, [chats, p.sellerId]);
  const [activeId, setActiveId] = useState<string | null>(() => {
    const saved = loadAiHomeActiveChat(p.sellerId ?? 'demo');
    return saved && chats.some((c) => c.id === saved) ? saved : null;
  });
  useEffect(() => {
    saveAiHomeActiveChat(p.sellerId ?? 'demo', activeId);
  }, [activeId, p.sellerId]);
  // Which pre-existing build chat may claim the legacy shared draft.
  // A brand-new build must open blank, never steal the previous build.
  const [legacyClaimFor, setLegacyClaimFor] = useState<string | null>(() => {
    const saved = loadAiHomeActiveChat(p.sellerId ?? 'demo');
    return saved && chats.some((c) => c.id === saved && c.kind === 'build') ? saved : null;
  });
  // Unsent prompt survives leaving AI Home (Advanced Dashboard unmounts
  // this view) — same standing draft rule as the guided build.
  const [prompt, setPrompt] = useState(() => {
    try { return window.localStorage.getItem(`aw-ai-home-prompt:${p.sellerId ?? 'demo'}`) ?? ''; } catch { return ''; }
  });
  const promptOwnerRef = useRef(p.sellerId);
  useEffect(() => {
    if (promptOwnerRef.current !== p.sellerId) {
      promptOwnerRef.current = p.sellerId;
      try { setPrompt(window.localStorage.getItem(`aw-ai-home-prompt:${p.sellerId ?? 'demo'}`) ?? ''); } catch { setPrompt(''); }
      return;
    }
    try {
      if (prompt) window.localStorage.setItem(`aw-ai-home-prompt:${p.sellerId ?? 'demo'}`, prompt);
      else window.localStorage.removeItem(`aw-ai-home-prompt:${p.sellerId ?? 'demo'}`);
    } catch { /* storage blocked — draft stays in memory */ }
  }, [prompt, p.sellerId]);
  const [navOpen, setNavOpen] = useState(false);
  const [initialType, setInitialType] = useState<AgentType>(() => loadGuidedAgentType(p.sellerId ?? 'demo') ?? 'both');
  const [seedPrompt, setSeedPrompt] = useState('');
  const [chatKey, setChatKey] = useState(0);
  const [listening, setListening] = useState(false);
  const [micHint, setMicHint] = useState('');
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(false);
  const [aiStatus, setAiStatus] = useState<GeminiConnectionStatus>(() => getGeminiStatus());
  useEffect(() => {
    let alive = true;
    void initGeminiStatus().then((s) => { if (alive) setAiStatus(s); });
    return () => { alive = false; };
  }, []);
  const recogRef = useRef<{ stop: () => void } | null>(null);
  // Leaving AI Home must not leave the mic running.
  useEffect(() => () => { try { recogRef.current?.stop(); } catch { /* already stopped */ } }, []);

  const askEndRef = useRef<HTMLDivElement | null>(null);
  const askMsgCount = chats.find((c) => c.id === activeId && c.kind === 'ask')?.messages?.length ?? 0;
  // Long ask chats grow past the fold (transcript has no inner scroll):
  // bring the newest message / typing bubble into view.
  useEffect(() => {
    if (askMsgCount > 0) askEndRef.current?.scrollIntoView({ block: 'end' });
  }, [askMsgCount, asking]);

  const active = chats.find((c) => c.id === activeId) ?? null;
  const firstName = (p.sellerName.trim().split(/\s+/)[0] || 'Seller');

  function startBuild(type: AgentType, text: string) {
    const id = uid();
    setChats((cs) => [{ id, title: `Build ${typeLabel(type)}`, kind: 'build', prompt: text, agentType: type }, ...cs]);
    setActiveId(id);
    setLegacyClaimFor(null);
    setInitialType(type);
    setSeedPrompt(text);
    setChatKey((k) => k + 1);
    setPrompt('');
  }

  function startFinder(text: string) {
    const parsed = parseFinderQuery(text);
    if (!parsed) return;
    const results = findProspects(p.prospects, parsed.niche, parsed.count, parsed.city);
    const note =
      results.length < parsed.count
        ? `Showing ${results.length} matching prospect${results.length === 1 ? '' : 's'} from your list${parsed.city ? ` in ${parsed.city} (city filter uses the city saved on each prospect)` : ''}.`
        : 'Matched from your Prospects list.';
    const id = uid();
    setChats((cs) => [{
      id,
      title: text.length > 34 ? `${text.slice(0, 34)}…` : text,
      kind: 'finder',
      prompt: text,
      results,
      requested: parsed.count,
      note,
      city: parsed.city,
    }, ...cs]);
    setActiveId(id);
    setPrompt('');
  }

  async function startAsk(text: string) {
    if (askingRef.current) return;
    askingRef.current = true;
    const existing = active?.kind === 'ask' ? active : null;
    const id = existing?.id ?? uid();
    const history: ChatTurn[] = (existing?.messages ?? []).map((m) => ({ role: m.role, text: m.text }));
    const withUser: AskMessage[] = [...(existing?.messages ?? []), { role: 'user', text }];
    if (existing) {
      setChats((cs) => cs.map((c) => (c.id === id ? { ...c, messages: withUser } : c)));
    } else {
      setChats((cs) => [{
        id,
        title: text.length > 34 ? `${text.slice(0, 34)}…` : text,
        kind: 'ask',
        prompt: text,
        messages: withUser,
      }, ...cs]);
      setActiveId(id);
    }
    setPrompt('');
    setAsking(true);
    let ai: Awaited<ReturnType<typeof askSellerAssistant>> = null;
    try {
      ai = await askSellerAssistant(text, {
      sellerName: p.sellerName,
      brandName: p.brandName,
      agentCount: p.agentCount,
      clientCount: p.clientCount,
      leadCount: p.leadCount,
      forceAnon: p.demoMode,
    }, history);
    } catch { ai = null; } // a throw must not strand asking=true (send disabled forever)
    // A first successful proxy answer flips the honest status to ready.
    setAiStatus(getGeminiStatus());
    const failure = ai ? null : getLastGeminiFailure();
    // Diagnostic suffix (status + code only, never a key) so a screen
    // test can tell 429-busy from 503-not-configured from
    // 502-provider without opening devtools (retest 2026-12-16).
    const diag = failure
      ? ` (AI error ${failure.status}${failure.code ? ` ${failure.code}` : ''})`
      : isGeminiProxyConfigured() ? '' : ' (AI error: server proxy not configured in this build)';
    const offlineText = failure?.status === 429
      ? `The AI is busy right now (rate limit${failure.retryAfterSeconds ? ` — try again in about ${failure.retryAfterSeconds} seconds` : ' — please try again in a moment'}). Meanwhile: use the chips below to build an agent, or type "find me 10 emails of businesses in London" to search your prospects and draft an outreach email.${diag}`
      : aiStatus === 'ready' || failure
        ? `The AI could not answer just now — please try again in a moment. Meanwhile: use the chips below to build an agent, or type "find me 10 emails of businesses in London" to search your prospects and draft an outreach email.${diag}`
        : `AI is not connected in this build yet, so I cannot answer freely. You can still build an agent with the chips below, or type "find me 10 emails of businesses in London" to search your prospects and draft an outreach email.${diag}`;
    const reply: AskMessage = ai
      ? { role: 'agent', text: ai.text, source: 'ai' }
      : { role: 'agent', source: 'offline', text: offlineText };
    setChats((cs) => cs.map((c) => (c.id === id ? { ...c, messages: [...(c.messages ?? withUser), reply] } : c)));
    askingRef.current = false;
    setAsking(false);
  }

  function submitPrompt(e: React.FormEvent) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text) return;
    // An in-flight ask must not dead-end the whole home screen: build
    // and finder prompts still work; only another ask waits.
    if (parseFinderQuery(text)) { setMicHint(''); startFinder(text); }
    else if (isBuildIntent(text)) { setMicHint(''); startBuild(detectAgentType(text), text); }
    else if (!asking) { setMicHint(''); void startAsk(text); }
    // Enter during an in-flight answer used to swallow the question
    // silently (send button disabled, no reason shown).
    else setMicHint('Ava is still answering — wait for the reply, then send your question.');
  }

  function newChat() {
    // New Chat only goes home — it must not delete an in-progress build.
    // That build keeps its own per-chat draft and resumes from the chat
    // list; a fresh build chat opens blank on its own draft scope.
    setLegacyClaimFor(null);
    setActiveId(null);
    setPrompt('');
    setSeedPrompt('');
    setInitialType('both');
    setChatKey((k) => k + 1);
  }

  function openChat(c: ChatRecord) {
    setActiveId(c.id);
    if (c.kind === 'build') {
      setLegacyClaimFor(c.id);
      setInitialType(c.agentType ?? 'both');
      setSeedPrompt(c.prompt);
      setChatKey((k) => k + 1);
    }
  }

  function toggleMic() {
    const SR = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SR) {
      setMicHint('Voice input needs Chrome or Edge — you can type instead.');
      return;
    }
    if (listening) {
      recogRef.current?.stop();
      return;
    }
    try {
      const rec = new SR() as unknown as {
        lang: string;
        onresult: ((e: { results: { [i: number]: { [j: number]: { transcript: string } } } }) => void) | null;
        onend: (() => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        start: () => void;
        stop: () => void;
      };
      // Same listening language the seller picked for Ava on the landing
      // page (en-US garbles Urdu/Roman Urdu speech).
      let savedLang = '';
      try { savedLang = window.localStorage.getItem('ava-rec-lang') ?? ''; } catch { /* ignore */ }
      rec.lang = savedLang === 'ur-PK' || savedLang === 'en-US'
        ? savedLang
        : /^ur/i.test(navigator.language || '') ? 'ur-PK' : 'en-US';
      rec.onresult = (e) => {
        const t = e.results[0]?.[0]?.transcript ?? '';
        if (t) setPrompt((prev) => (prev ? `${prev} ${t}` : t).slice(0, 4000));
      };
      rec.onend = () => { setListening(false); recogRef.current = null; };
      rec.onerror = (e) => {
        setListening(false);
        recogRef.current = null;
        if (e?.error === 'aborted') return; // user tapped stop — not a failure
        // Never silent: a blocked mic must say so on screen.
        setMicHint(
          e?.error === 'not-allowed' || e?.error === 'service-not-allowed'
            ? 'Microphone is blocked — allow mic access for this site, then tap Ava or the mic again.'
            : e?.error === 'no-speech'
              ? 'No speech heard — tap Ava or the mic and speak again.'
              : 'Microphone could not start — check mic permission, then tap Ava or the mic again.',
        );
      };
      recogRef.current = rec;
      rec.start();
      setListening(true);
      setMicHint('');
    } catch {
      setMicHint('Microphone could not start in this browser.');
    }
  }

  return (
    <div className="ai-home-layout">
      <aside className={`ai-home-side${navOpen ? ' nav-open' : ''}`} aria-label="Chat history">
        <div className="ai-home-brand">
          <img src="/logo.svg" alt="" className="logo" />
          <strong>{p.brandName}</strong>
          <button type="button" className="ai-hamburger" aria-label="Toggle chat menu" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
        </div>
        <button className="ai-new-chat" onClick={() => { setNavOpen(false); newChat(); }}>+ New Chat</button>
        <ul className="ai-history">
          {chats.map((c) => (
            <li key={c.id}>
              <button
                className={`ai-history-item ${activeId === c.id ? 'active' : ''}`}
                onClick={() => { setNavOpen(false); openChat(c); }}
                aria-current={activeId === c.id ? 'true' : undefined}
                title={c.title}
              >
                {c.title}
              </button>
            </li>
          ))}
        </ul>
        <details className="ai-account-menu">
          <summary aria-label="Account menu">
            <span className="ai-seller-avatar" aria-hidden="true">{firstName.charAt(0).toUpperCase()}</span>
            <span className="ai-seller-meta"><strong>{p.sellerName}</strong></span>
          </summary>
          <div className="ai-account-pop">
            <span className="muted small">{p.brandName}</span>
            {p.onLogout && <button type="button" className="ai-logout" onClick={p.onLogout}>Logout</button>}
          </div>
        </details>
      </aside>

      <div className="ai-home-main">
        <div className="ai-home-top">
          <button className="btn small ghost ai-advanced-btn" onClick={p.onOpenAdvanced}>Advanced Dashboard</button>
        </div>

        {!active ? (
          <>
            <div className="ai-hero">
              <h1 className="ai-greet" style={{ overflowWrap: 'anywhere' }}>Hey, {firstName}</h1>
              <p className="ai-sub">I&apos;m Ava, your AI assistant. Build an agent, find clients, or ask me anything.</p>
            </div>
            <form className="ai-input-bar" onSubmit={submitPrompt}>
              <input
                value={prompt}
                maxLength={4000}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask anything… or type: Find me 10 emails of salons in London"
                aria-label="Ask Ava, describe the agent you want to build, or ask for leads"
              />
              <button
                type="button"
                className={`ai-mic ${listening ? 'listening' : ''}`}
                onClick={toggleMic}
                aria-label="Speak your request"
                title="Speak your request"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0M12 17v4" />
                </svg>
              </button>
              <button type="submit" className="ai-send" aria-label="Send" disabled={asking}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
            {micHint && <p className="ai-mic-hint" role="alert">{micHint}</p>}
            {listening && <p className="ai-mic-hint">Listening… speak now, tap the mic again to stop.</p>}
            <div className="ai-chips" role="group" aria-label="Build options">
              {BUILD_CHIPS.map((c) => (
                <button key={c.type} className="ai-chip" onClick={() => startBuild(c.type, c.label)}>
                  {c.type === 'voice' && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z" /></svg>
                  )}
                  {c.type === 'chat' && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z" /></svg>
                  )}
                  {c.type === 'both' && (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="3" y="4" width="13" height="12" rx="2" /><path d="M16 9h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3M8 20h8" /></svg>
                  )}
                  {c.label}
                </button>
              ))}
            </div>
          </>
        ) : active.kind === 'ask' ? (
          <>
            <div className="transcript ai-ask-transcript">
              {(active.messages ?? []).map((m, i) => (
                <div key={i} className={`bubble ${m.role}`}>
                  {m.text}
                  {m.role === 'agent' && m.source && (
                    <span className={`ai-source ${m.source}`}>
                      {m.source === 'ai' ? 'AI answer · Gemini' : 'Offline answer'}
                    </span>
                  )}
                </div>
              ))}
              {asking && (
                <div className="bubble agent ai-typing" aria-live="polite">
                  <span /><span /><span />
                </div>
              )}
              <div ref={askEndRef} aria-hidden="true" />
            </div>
            <form className="ai-input-bar" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
              <input
                value={prompt}
                maxLength={4000}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Ask a follow-up…"
                aria-label="Ask a follow-up"
              />
              <button
                type="button"
                className={`ai-mic ${listening ? 'listening' : ''}`}
                onClick={toggleMic}
                aria-label="Speak your request"
                title="Speak your request"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <rect x="9" y="2" width="6" height="12" rx="3" />
                  <path d="M5 10a7 7 0 0 0 14 0M12 17v4" />
                </svg>
              </button>
              <button type="submit" className="ai-send" aria-label="Send" disabled={asking}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
            {micHint && <p className="ai-mic-hint" role="alert">{micHint}</p>}
          </>
        ) : active.kind === 'finder' ? (
          <>
            <div className="transcript">
              <div className="bubble user">{active.prompt}</div>
              <div className="bubble agent">
                Found in your prospects list. Use Write email for a ready-to-send draft.
              </div>
            </div>
            <FinderResults
              query={active.prompt}
              results={active.results ?? []}
              requested={active.requested ?? 10}
              note={active.note ?? ''}
              city={active.city}
              sellerName={p.sellerName}
              brandName={p.brandName}
              landingLink={p.landingLink}
            />
            <form className="ai-input-bar" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
              <input
                value={prompt}
                maxLength={4000}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What would you like to do next?"
                aria-label="What would you like to do next?"
              />
              <button type="submit" className="ai-send" aria-label="Send" disabled={asking}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
            {micHint && <p className="ai-mic-hint" role="alert">{micHint}</p>}
          </>
        ) : (
          <>
            {(seedPrompt || active.prompt) && (
              <div className="transcript">
                <div className="bubble user">{seedPrompt || active.prompt}</div>
              </div>
            )}
            <GuidedBuilder
              key={chatKey}
              initialAgentType={active.agentType ?? initialType}
              draftId={guidedChatDraftId(p.sellerId ?? 'demo', active.id)}
              legacyDraftId={legacyClaimFor === active.id ? (p.sellerId ?? 'demo') : undefined}
              onCreate={p.onCreate}
              onCreated={p.onCreated}
            />
            <form className="ai-input-bar" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
              <input
                value={prompt}
                maxLength={4000}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What would you like to do next?"
                aria-label="What would you like to do next?"
              />
              <button type="submit" className="ai-send" aria-label="Send" disabled={asking}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
            {micHint && <p className="ai-mic-hint" role="alert">{micHint}</p>}
          </>
        )}
      </div>
    </div>
  );
}
