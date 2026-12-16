import { useEffect, useRef, useState } from 'react';
import type { AgentType, Prospect } from '../lib/types';
import { INDUSTRIES, industryTemplate, suggestGoal } from '../lib/industries';
import { buildDemoFromUrl, buildDemoKnowledge } from '../lib/websiteDemo';
import {
  clearGuidedDraft,
  loadGuidedDraft,
  saveGuidedDraft,
  type GuidedDraft,
} from '../lib/drafts';
import { buildOutreachDraft, outreachDraftText } from '../lib/outreach';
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
  onCreate: (input: GuidedAgentInput) => string;
  onCreated: (agentId: string) => void;
  initialAgentType?: AgentType;
  // Draft autosave key (seller id, or 'demo'): the in-progress build is
  // saved to localStorage so a tab switch / preview reload / remount
  // restores it instead of restarting from step 1 (Fix Batch 8).
  draftId?: string;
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
  const [savedDraft] = useState<GuidedDraft | null>(() => loadGuidedDraft(draftKey));
  const [step, setStep] = useState<'industry' | 'business' | 'form' | 'done'>(savedDraft?.step ?? 'industry');
  const [industry, setIndustry] = useState(savedDraft?.industry ?? '');
  const [businessName, setBusinessName] = useState(savedDraft?.businessName ?? '');
  const [agentName, setAgentName] = useState(savedDraft?.agentName ?? '');
  const [website, setWebsite] = useState(savedDraft?.website ?? '');
  const [goal, setGoal] = useState(savedDraft?.goal ?? '');
  const [createdName, setCreatedName] = useState('');
  const [err, setErr] = useState('');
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
  useEffect(() => {
    const flush = () => {
      if (draftRef.current.step !== 'done') saveGuidedDraft(draftKey, draftRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [draftKey]);

  function clearWebLines(note = '') {
    setWebLines([]);
    setWebStatus('idle');
    setWebNote(note);
  }
  function changeWebsite(v: string) {
    setWebsite(v);
    if (webLines.length > 0 && webSource === 'website') {
      clearWebLines('Website changed — read the new website to rebuild the agent knowledge.');
    }
  }
  function changeBusinessName(v: string) {
    setBusinessName(v);
    if (webLines.length > 0) {
      clearWebLines('Business changed — the previous facts were cleared. Read the website again.');
    }
  }
  function changePasteText(v: string) {
    setPasteText(v);
    if (webLines.length > 0 && webSource === 'pasted') {
      clearWebLines('Pasted text changed — tap “Use pasted text” to rebuild the agent knowledge.');
    }
  }

  async function readWebsite() {
    const site = website.trim();
    if (!site) { setErr('Enter the website address first.'); return; }
    setErr('');
    setWebStatus('reading');
    setWebNote('Reading your website… this usually takes a few seconds.');
    const forBusiness = businessName.trim();
    const result = await buildDemoFromUrl(site, forBusiness || 'This business');
    if (website.trim() !== site || businessName.trim() !== forBusiness) {
      clearWebLines('Website/business changed while reading — read it again for the current business.');
      return;
    }
    if (result.ok) {
      setWebLines(result.lines);
      setWebSource('website');
      setWebStatus('ready');
      setShowPaste(false);
      setWebNote(
        `${result.lines.length} facts read from ${result.url}${result.usedGemini ? ' — polished by AI' : ' (AI unavailable, used the site text as written)'}. Review them below; they become the agent's knowledge.`,
      );
    } else {
      // A failed re-read must not keep the previous site's facts.
      setWebLines([]);
      setWebStatus('failed');
      setShowPaste(true);
      setWebNote(result.reason);
    }
  }

  async function usePastedText() {
    if (pasteText.trim().length < 40) { setErr('Paste a bit more text from the website (at least a few sentences).'); return; }
    setErr('');
    setWebStatus('reading');
    setWebNote('Turning the pasted text into agent knowledge…');
    const forBusiness = businessName.trim();
    const built = await buildDemoKnowledge(pasteText, forBusiness || 'This business');
    if (businessName.trim() !== forBusiness) {
      clearWebLines('Business changed while building — use the pasted text again.');
      return;
    }
    setWebLines(built.lines);
    setWebSource('pasted');
    setWebStatus('ready');
    setWebNote(`${built.lines.length} facts taken from the text you pasted${built.usedGemini ? ' — polished by AI' : ''}. Review them below; they become the agent's knowledge.`);
  }

  function pickIndustry(v: string) {
    if (v !== industry && webLines.length > 0) clearWebLines();
    setIndustry(v);
    const t = industryTemplate(v);
    setGoal(t.voiceGoal);
    setStep('business');
  }

  function submitBusiness() {
    if (!businessName.trim()) { setErr('Please enter the business name.'); return; }
    setErr('');
    setStep('form');
  }

  function submitForm() {
    if (!agentName.trim()) { setErr('Agent name is required.'); return; }
    if (!goal.trim()) { setErr('Please describe what this assistant should do.'); return; }
    const site = website.trim();
    if (site && !/^https?:\/\//i.test(site) && !site.includes('.')) {
      setErr('Please enter a full website address, e.g. https://yourwebsite.com');
      return;
    }
    setErr('');
    const id = p.onCreate({
      businessName: businessName.trim(),
      industry,
      agentType,
      agentName: agentName.trim(),
      website: site,
      goal: goal.trim(),
      knowledge: webLines.length > 0 ? webLines : undefined,
      knowledgeSource: webLines.length > 0 ? webSource : undefined,
    });
    clearGuidedDraft(draftKey);
    saveGuidedAgentType(draftKey, null);
    setCreatedName(agentName.trim());
    setStep('done');
    p.onCreated(id);
  }

  function reset() {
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
            <ul className="small">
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
              value={pasteText}
              onChange={(e) => changePasteText(e.target.value)}
              placeholder="Paste homepage text — services, prices, hours, address, phone."
              aria-label="Paste your website text"
            />
          </label>
        )}
        {showPaste && (
          <div className="cta-row">
            <button className="btn small" type="button" onClick={usePastedText} disabled={webStatus === 'reading'}>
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
                value={businessName}
                onChange={(e) => changeBusinessName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitBusiness()}
                placeholder="e.g. Bright Services"
                aria-label="Business name"
              />
              <button className="btn primary" onClick={submitBusiness}>Next</button>
            </div>
          )}
          {step === 'business' && (
            <div className="card wide ai-agent-form" style={{ marginTop: 10 }}>
              <label className="block">WEBSITE (optional)
                <input
                  value={website}
                  onChange={(e) => changeWebsite(e.target.value)}
                  placeholder="https://yourwebsite.com"
                  aria-label="Website (optional)"
                />
              </label>
              <div className="cta-row">
                <button className="btn small" type="button" onClick={readWebsite} disabled={webStatus === 'reading'}>
                  {webStatus === 'reading' ? 'Reading website…' : 'Read website — build knowledge in 30 seconds'}
                </button>
              </div>
              {webNote && <p className="muted small">{webNote}</p>}
              {renderWebResult()}
            </div>
          )}
        </>
      )}

      {(step === 'form' || step === 'done') && (
        <>
          <div className="bubble user">{businessName}</div>
          <div className="bubble agent">
            Details for your {industry} business — fill these in and I&apos;ll create your agent.
          </div>
          <div className="bubble agent muted small">Agent type: {typeLabel(agentType)} (you can change it in Studio).</div>

          <div className="card wide ai-agent-form">
            <label className="block">AGENT NAME *
              <input
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="e.g. Sarah"
                aria-label="Agent name"
              />
            </label>
            <label className="block">WEBSITE (optional)
              <input
                value={website}
                onChange={(e) => changeWebsite(e.target.value)}
                placeholder="https://yourwebsite.com"
                aria-label="Website (optional)"
              />
            </label>
            <div className="cta-row">
              <button className="btn small" type="button" onClick={readWebsite} disabled={webStatus === 'reading'}>
                {webStatus === 'reading' ? 'Reading website…' : 'Read website — build knowledge in 30 seconds'}
              </button>
            </div>
            {webNote && <p className="muted small">{webNote}</p>}
            {renderWebResult()}
            <label className="block">WHAT SHOULD THIS ASSISTANT DO?
              <textarea
                rows={4}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="e.g. Answer calls, take orders, notify the team."
                aria-label="What should this assistant do?"
              />
            </label>
            <div className="cta-row">
              <button className="btn small" onClick={() => setGoal(suggestGoal(industry, businessName.trim(), 'voice'))}>
                Let AI Suggest
              </button>
            </div>
            {step === 'form' && (
              <button className="btn primary big" onClick={submitForm}>Create Agent &amp; Chatbot</button>
            )}
            {step === 'done' && (
              <>
                <div className="bubble agent">
                  Your AI Call Agent &amp; Chatbot &ldquo;{createdName}&rdquo; is ready. I&apos;m opening Agent
                  Builder now&hellip;
                </div>
                <button className="btn" onClick={reset}>Create Another Agent</button>
              </>
            )}
            {err && <p className="err">{err}</p>}
          </div>
        </>
      )}
      {err && step !== 'form' && <p className="err">{err}</p>}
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
  const terms = niche.toLowerCase().split(/\s+/).filter(Boolean).map(stem);
  const cityNorm = city.trim().toLowerCase();
  const scored = prospects
    .filter((pr) => {
      if (!cityNorm) return true;
      const prospectCity = (pr.city ?? '').trim().toLowerCase();
      return prospectCity === cityNorm || pr.businessName.toLowerCase().includes(cityNorm);
    })
    .map((pr) => {
      const hay = `${pr.businessName} ${pr.industry}`.toLowerCase();
      const hits = terms.filter((t) => hay.includes(t) || hay.split(/[^a-z]+/).some((w) => stem(w) === t)).length;
      return { pr, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return scored.slice(0, count).map((x) => ({ businessName: x.pr.businessName, email: x.pr.email, industry: x.pr.industry }));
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
    } catch {
      setCopied('Copy failed — please select the draft text and copy it manually.');
    }
  }

  async function copyAll() {
    const text = p.results.map((r) => `${r.businessName} <${r.email}>`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied all emails.');
    } catch {
      setCopied('Copy failed — please select the list and copy it manually.');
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
    URL.revokeObjectURL(url);
    setCopied('List exported as leads.csv.');
  }

  return (
    <div className="finder-results">
      <div className="finder-head">
        <strong>
          {p.results.length} result{p.results.length === 1 ? '' : 's'} for &ldquo;{p.query}&rdquo;
        </strong>
        <div className="row-actions">
          <button className="btn small" onClick={copyAll}>Copy all</button>
          <button className="btn small" onClick={exportList}>Export list</button>
        </div>
      </div>
      {p.results.length === 0 ? (
        <p className="muted">
          No matches in your prospects. Add prospects, or wait for live web search (Setup pending).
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
                    <strong>{draft.subject}</strong>
                    <pre className="outreach-draft-body">{draft.body}</pre>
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
                  Website
                </a>
                <button className="btn small" onClick={() => setSourceFor(sourceFor === r.email ? null : r.email)}>Source</button>
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {p.note && <p className="muted small">{p.note}</p>}
      {copied && <p className="ok">{copied}</p>}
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
  onCreate: (input: GuidedAgentInput) => string;
  onCreated: (agentId: string) => void;
  onOpenAdvanced: () => void;
  onLogout?: () => void;
}

function detectType(text: string): AgentType {
  const t = text.toLowerCase();
  const wantsCall = /\b(call|calls|phone|voice|calling)\b/.test(t);
  const wantsChat = /\b(chat|chatbot|website|whatsapp|message|messages)\b/.test(t);
  if (/\bboth\b/.test(t) || (wantsCall && wantsChat)) return 'both';
  if (wantsCall) return 'voice';
  if (wantsChat) return 'chat';
  return 'both';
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
function loadChatHistory(sellerId?: string): ChatRecord[] {
  try {
    const raw = window.localStorage.getItem(chatHistoryKey(sellerId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c): c is ChatRecord =>
        Boolean(c) && typeof c === 'object'
        && typeof (c as ChatRecord).id === 'string'
        && typeof (c as ChatRecord).title === 'string'
        && ['build', 'finder', 'ask'].includes((c as ChatRecord).kind),
    ).slice(0, 30);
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
  const [prompt, setPrompt] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [initialType, setInitialType] = useState<AgentType>(() => loadGuidedAgentType(p.sellerId ?? 'demo') ?? 'both');
  const [seedPrompt, setSeedPrompt] = useState('');
  const [chatKey, setChatKey] = useState(0);
  const [listening, setListening] = useState(false);
  const [micHint, setMicHint] = useState('');
  const [asking, setAsking] = useState(false);
  const [aiStatus, setAiStatus] = useState<GeminiConnectionStatus>(() => getGeminiStatus());
  useEffect(() => {
    let alive = true;
    void initGeminiStatus().then((s) => { if (alive) setAiStatus(s); });
    return () => { alive = false; };
  }, []);
  const recogRef = useRef<{ stop: () => void } | null>(null);

  const active = chats.find((c) => c.id === activeId) ?? null;
  const firstName = (p.sellerName.trim().split(/\s+/)[0] || 'Seller');

  function startBuild(type: AgentType, text: string) {
    const id = uid();
    setChats((cs) => [{ id, title: `Build ${typeLabel(type)}`, kind: 'build', prompt: text, agentType: type }, ...cs]);
    setActiveId(id);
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
        ? `Showing ${results.length} matching prospect${results.length === 1 ? '' : 's'} from your list${parsed.city ? ` in ${parsed.city} (city filter uses the city saved on each prospect)` : ''}. Live web search will find more once a search backend is connected (Setup pending).`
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

  function isBuildIntent(text: string): boolean {
    return /\b(build|create|make|setup|set up|new agent)\b/i.test(text)
      && /\b(agent|chatbot|call|bot|assistant)\b/i.test(text);
  }

  async function startAsk(text: string) {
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
    const ai = await askSellerAssistant(text, {
      sellerName: p.sellerName,
      brandName: p.brandName,
      agentCount: p.agentCount,
      clientCount: p.clientCount,
      leadCount: p.leadCount,
      forceAnon: p.demoMode,
    }, history);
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
    setAsking(false);
  }

  function submitPrompt(e: React.FormEvent) {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || asking) return;
    if (parseFinderQuery(text)) startFinder(text);
    else if (isBuildIntent(text)) startBuild(detectType(text), text);
    else void startAsk(text);
  }

  function newChat() {
    // A deliberate fresh start clears any saved in-progress build, so the
    // next GuidedBuilder opens blank instead of restoring the old draft.
    clearGuidedDraft(p.sellerId ?? 'demo');
    saveGuidedAgentType(p.sellerId ?? 'demo', null);
    setActiveId(null);
    setPrompt('');
    setSeedPrompt('');
    setInitialType('both');
    setChatKey((k) => k + 1);
  }

  function openChat(c: ChatRecord) {
    setActiveId(c.id);
    if (c.kind === 'build') {
      setInitialType(c.agentType ?? loadGuidedAgentType(p.sellerId ?? 'demo') ?? 'both');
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
      rec.lang = 'en-US';
      rec.onresult = (e) => {
        const t = e.results[0]?.[0]?.transcript ?? '';
        if (t) setPrompt((prev) => (prev ? `${prev} ${t}` : t));
      };
      rec.onend = () => { setListening(false); recogRef.current = null; };
      rec.onerror = (e) => {
        setListening(false);
        recogRef.current = null;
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
        <div className="ai-home-today">TODAY</div>
        <ul className="ai-history">
          {chats.map((c) => (
            <li key={c.id}>
              <button
                className={`ai-history-item ${activeId === c.id ? 'active' : ''}`}
                onClick={() => { setNavOpen(false); openChat(c); }}
                title={c.title}
              >
                {c.title}
              </button>
            </li>
          ))}
          {chats.length === 0 && <li className="muted small">No chats yet — start one below.</li>}
        </ul>
        <div className="ai-seller-pill">
          <span className="ai-seller-avatar" aria-hidden="true">{firstName.charAt(0).toUpperCase()}</span>
          <span className="ai-seller-meta">
            <strong>{p.sellerName}</strong>
            <span>{p.brandName}</span>
          </span>
        </div>
        {p.onLogout && (
          <button type="button" className="ai-logout" onClick={p.onLogout}>Logout</button>
        )}
      </aside>

      <div className="ai-home-main">
        <div className="ai-home-top">
          <span
            className={`ai-status ${aiStatus === 'ready' ? 'on' : 'off'}`}
            title={
              aiStatus === 'ready'
                ? 'Gemini AI answered this session'
                : aiStatus === 'unverified'
                  ? 'AI key is present — the first answer verifies the connection'
                  : aiStatus === 'failed'
                    ? 'The last AI call failed — ask again to retry'
                    : 'AI key is not connected in this build'
            }
          >
            <span className="ai-status-dot" aria-hidden="true" />
            {aiStatus === 'ready'
              ? 'AI connected'
              : aiStatus === 'unverified'
                ? 'AI checking…'
                : 'AI not connected'}
          </span>
          <button className="btn small ghost ai-advanced-btn" onClick={p.onOpenAdvanced}>Advanced Dashboard</button>
        </div>

        {!active ? (
          <>
            <div className="ai-hero">
              <button
                type="button"
                className={`ai-orb ${listening ? 'listening' : ''}`}
                onClick={toggleMic}
                aria-label={listening ? 'Stop listening' : 'Talk to Ava'}
                aria-pressed={listening}
                title={listening ? 'Listening… tap to stop' : 'Tap to talk to Ava'}
              >
                <span className="ai-orb-ring r1" aria-hidden="true" />
                <span className="ai-orb-ring r2" aria-hidden="true" />
                <span className="ai-orb-core" aria-hidden="true" />
              </button>
              {listening && <p className="ai-mic-hint" role="status">Listening… speak now, tap Ava again to stop.</p>}
              <h1 className="ai-greet">Hey, {firstName}</h1>
              <p className="ai-sub">I&apos;m Ava, your AI assistant. Build an agent, find clients, or ask me anything.</p>
            </div>
            <form className="ai-input-bar" onSubmit={submitPrompt}>
              <input
                value={prompt}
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
            <TutorialVideo id="first-agent" compact />
            {p.usageSummary && (
              <p className="ai-usage">
                Usage — {p.usageSummary}
              </p>
            )}
          </>
        ) : active.kind === 'ask' ? (
          <>
            <div className="transcript ai-ask-transcript">
              {(active.messages ?? []).map((m, i) => (
                <div key={i} className={`bubble ${m.role}`}>
                  {m.text}
                  {m.role === 'agent' && m.source && (
                    <span className={`ai-source ${m.source}`}>
                      {m.source === 'ai' ? 'AI answer · Gemini' : 'Offline answer — AI not connected'}
                    </span>
                  )}
                </div>
              ))}
              {asking && (
                <div className="bubble agent ai-typing" aria-live="polite">
                  <span /><span /><span />
                </div>
              )}
            </div>
            <form className="ai-input-bar" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
              <input
                value={prompt}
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
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What would you like to do next?"
                aria-label="What would you like to do next?"
              />
              <button type="submit" className="ai-send" aria-label="Send">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
          </>
        ) : (
          <>
            {seedPrompt && (
              <div className="transcript">
                <div className="bubble user">{seedPrompt}</div>
              </div>
            )}
            <GuidedBuilder key={chatKey} initialAgentType={initialType} draftId={p.sellerId ?? 'demo'} onCreate={p.onCreate} onCreated={p.onCreated} />
            <form className="ai-input-bar" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What would you like to do next?"
                aria-label="What would you like to do next?"
              />
              <button type="submit" className="ai-send" aria-label="Send">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
