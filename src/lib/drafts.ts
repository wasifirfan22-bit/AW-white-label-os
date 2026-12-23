// Draft autosave (Fix Batch 8): an agent build in progress is saved to
// localStorage on every change, so a tab switch, preview reload or remount
// no longer wipes it. Drafts live only in the browser — there is no
// client/agent id yet at draft stage, so nothing goes to Supabase.
// Pure helpers (no React) so they are unit-testable in node.

import { INDUSTRIES } from './industries.ts';
import { STUDIO_CAPS, capStudioText } from './agentStudioGuard.ts';

export interface GuidedDraft {
  step: 'industry' | 'business' | 'form' | 'done';
  industry: string;
  businessName: string;
  agentName: string;
  website: string;
  goal: string;
  webLines: string[];
  webSource: 'website' | 'pasted';
  pasteText: string;
}

export interface FormDraft {
  clientId: string;
  name: string;
  industry: string;
  agentType: 'voice' | 'chat' | 'both';
  voiceGoal: string;
  chatbotGoal: string;
  firstMessage: string;
  knowledge: string;
}

export const GUIDED_DRAFT_PREFIX = 'awsp_guided_draft_v1';
export const FORM_DRAFT_PREFIX = 'awsp_form_draft_v1';

export function guidedDraftKey(draftId: string): string {
  return `${GUIDED_DRAFT_PREFIX}:${draftId || 'demo'}`;
}

export function formDraftKey(draftId: string): string {
  return `${FORM_DRAFT_PREFIX}:${draftId || 'demo'}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readDraft<T>(key: string): T | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeDraft(key: string, value: unknown): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full / unavailable — the form still works in memory.
  }
}

export function loadGuidedDraft(draftId: string): GuidedDraft | null {
  const d = readDraft<GuidedDraft>(guidedDraftKey(draftId));
  if (!d) return null;
  // A non-string businessName used to drop the WHOLE draft (industry,
  // agent name, goal, read facts) even though every other field is
  // coerced below — one corrupt field must not lose the build.
  // A 'done' draft means the agent was already created (the builder
  // never saves that step) — resurrecting it showed a nameless
  // "is ready" screen and risked a duplicate create. Drop it.
  if (d.step === 'done') {
    clearGuidedDraft(draftId);
    return null;
  }
  // Hand-edited/corrupt storage can hold non-strings; every field is
  // coerced so .trim() in the builder can never crash on restore.
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  // Same caps the builder inputs and Studio save enforce: a restored
  // oversized goal/name (older build, hand-edited storage) used to
  // create an agent Studio then refused to save edits on. Within the
  // cap a value passes through byte-identical.
  const industryRaw = str(d.industry);
  // An industry that is not one of the pills (corrupt storage) left
  // the seller on a form for an industry that does not exist.
  const industry = INDUSTRIES.some((i) => i.name === industryRaw) ? industryRaw : '';
  const businessName = capStudioText(d.businessName, '', STUDIO_CAPS.businessName);
  // Step must match the answers actually present: a form step with no
  // industry/business (cleared fields, older build) stranded the
  // seller on a form that could create an agent for nobody. Send them
  // back to the first unanswered step, keeping typed fields.
  let step: GuidedDraft['step'] =
    d.step === 'business' || d.step === 'form' ? d.step : 'industry';
  if (step !== 'industry' && !industry.trim()) step = 'industry';
  else if (step === 'form' && !businessName.trim()) step = 'business';
  return {
    step,
    industry,
    businessName,
    agentName: capStudioText(d.agentName, '', STUDIO_CAPS.name),
    website: capStudioText(d.website, '', STUDIO_CAPS.website),
    goal: capStudioText(d.goal, '', STUDIO_CAPS.voiceGoal),
    // Deduped: the builder renders these with the line as React key.
    // Blank lines are dropped too — they inflated the "N facts
    // restored" count and saved empty knowledge lines with the agent.
    // Count/length capped like the chat history: a corrupt draft with
    // thousands of lines blew the storage quota on every autosave, so
    // the whole build silently stopped persisting. A real website
    // read returns at most 14 short facts.
    webLines: Array.isArray(d.webLines)
      ? [...new Set(d.webLines.filter((l) => typeof l === 'string' && l.trim()))]
          .slice(0, 50)
          .map((l) => capStudioText(l, '', 2000))
      : [],
    webSource: d.webSource === 'pasted' ? 'pasted' : 'website',
    pasteText: capStudioText(d.pasteText, '', STUDIO_CAPS.kbContent),
  };
}

export function guidedDraftIsEmpty(d: GuidedDraft): boolean {
  return (
    !d.industry && !d.businessName && !d.agentName && !d.website && !d.goal &&
    d.webLines.length === 0 && !d.pasteText
  );
}

/** Save the draft; an empty draft clears the stored one instead, so a
 *  fresh "New Agent" never resurrects a blank form. */
export function saveGuidedDraft(draftId: string, d: GuidedDraft): void {
  const key = guidedDraftKey(draftId);
  if (guidedDraftIsEmpty(d)) {
    clearGuidedDraft(draftId);
    return;
  }
  writeDraft(key, d);
}

export function clearGuidedDraft(draftId: string): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(guidedDraftKey(draftId));
  } catch {
    // Ignore — nothing depends on the removal succeeding.
  }
}

// ---- Per-build guided drafts (2026-12-21) ----
// Every AI Home build chat used to share ONE seller-keyed draft: opening
// an older build chat showed (and overwrote) another build's half-filled
// form, and "+ New Chat" deleted the in-progress build outright. Each
// build chat now owns its draft; the Agents-tab builder gets its own
// scope too. The old shared draft is claimed once by whichever surface
// the seller returns to first, so in-progress work is never lost in the
// move — and never duplicated into two builds.
export function guidedChatDraftId(ownerId: string, chatId: string): string {
  return `${ownerId || 'demo'}:chat:${chatId || 'new'}`;
}

export function guidedDashboardDraftId(ownerId: string): string {
  return `${ownerId || 'demo'}:dashboard`;
}

/** Load this scope's draft, claiming the legacy shared draft (ownerId)
 *  into it on first use. A scope that already has its own draft never
 *  touches the legacy one. */
export function loadGuidedDraftWithLegacy(draftId: string, legacyId?: string): GuidedDraft | null {
  const own = loadGuidedDraft(draftId);
  // An empty own-scope draft (older build / hand-edited storage) is
  // not a build in progress: it must not block claiming the legacy
  // draft, or that in-progress build is orphaned forever.
  if (own && !guidedDraftIsEmpty(own)) return own;
  if (own) clearGuidedDraft(draftId);
  if (!legacyId || legacyId === draftId) return null;
  const legacy = loadGuidedDraft(legacyId);
  if (!legacy) return null;
  clearGuidedDraft(legacyId);
  if (guidedDraftIsEmpty(legacy)) return null;
  writeDraft(guidedDraftKey(draftId), legacy);
  return legacy;
}

export function loadFormDraft(draftId: string): FormDraft | null {
  const d = readDraft<FormDraft>(formDraftKey(draftId));
  if (!d) return null;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  return {
    clientId: str(d.clientId),
    // Coerced like every other field: a non-string name used to drop
    // the whole half-filled form instead of just that field.
    name: str(d.name),
    // The form's industry is a <select> of INDUSTRIES: an unknown
    // stored value rendered as the first option (Retail) while the
    // state kept the junk value, so the seller saw one industry and
    // saved another. Unknown falls back to 'Other'.
    industry: INDUSTRIES.some((i) => i.name === d.industry) ? (d.industry as string) : 'Other',
    agentType: d.agentType === 'voice' || d.agentType === 'chat' ? d.agentType : 'both',
    voiceGoal: str(d.voiceGoal),
    chatbotGoal: str(d.chatbotGoal),
    firstMessage: str(d.firstMessage),
    knowledge: str(d.knowledge),
  };
}

export function formDraftIsEmpty(d: FormDraft): boolean {
  return !d.name && !d.firstMessage && !d.voiceGoal && !d.chatbotGoal && !d.knowledge;
}

export function saveFormDraft(draftId: string, d: FormDraft): void {
  if (formDraftIsEmpty(d)) {
    clearFormDraft(draftId);
    return;
  }
  writeDraft(formDraftKey(draftId), d);
}

export function clearFormDraft(draftId: string): void {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(formDraftKey(draftId));
  } catch {
    // Ignore.
  }
}

// ---- Agent Studio unsaved-edit draft (2026-12-13) ----
// Studio edits lived only in component state until Save; leaving the
// app / reload lost them. The editable fields autosave per agent and
// restore on return; Save clears the draft. No keys are ever in here
// (studio has no key fields by design).
export const STUDIO_DRAFT_PREFIX = 'awsp_studio_draft_v1';

export function studioDraftKey(agentId: string): string {
  return `${STUDIO_DRAFT_PREFIX}:${agentId || 'demo'}`;
}

export function loadStudioDraft<T extends Record<string, unknown>>(agentId: string): T | null {
  return readDraft<T>(studioDraftKey(agentId));
}

export function saveStudioDraft(agentId: string, draft: Record<string, unknown>): void {
  writeDraft(studioDraftKey(agentId), draft);
}

export function clearStudioDraft(agentId: string): void {
  const s = storage();
  if (!s) return;
  try { s.removeItem(studioDraftKey(agentId)); } catch { /* ignore */ }
}

// ---- Seller branding unsaved draft (2026-12-13) ----
// Brand name/shade/logo edits in LandingTab lived only in component
// state; reload lost them while other drafts persisted. Autosave per
// seller, restore on return, clear on Save Branding.
export interface BrandDraft { name: string; shade: string; logoUrl: string }
export const BRAND_DRAFT_PREFIX = 'awsp_brand_draft_v1';
export function brandDraftKey(draftId: string): string {
  return `${BRAND_DRAFT_PREFIX}:${draftId || 'demo'}`;
}
export function loadBrandDraft(draftId: string): BrandDraft | null {
  const d = readDraft<BrandDraft>(brandDraftKey(draftId));
  if (!d || typeof d.name !== 'string') return null;
  return { name: d.name, shade: typeof d.shade === 'string' ? d.shade : '', logoUrl: typeof d.logoUrl === 'string' ? d.logoUrl : '' };
}
export function saveBrandDraft(draftId: string, d: BrandDraft): void {
  // Logo data URLs can be large; keep the draft writable by dropping an
  // oversized logo rather than losing name/shade with it.
  const logoUrl = d.logoUrl && d.logoUrl.length <= 700_000 ? d.logoUrl : '';
  writeDraft(brandDraftKey(draftId), { ...d, logoUrl });
}
export function clearBrandDraft(draftId: string): void {
  const st = storage();
  if (!st) return;
  try { st.removeItem(brandDraftKey(draftId)); } catch { /* ignore */ }
}

// ---- Checkout + owner-settings unsaved drafts (2026-12-13) ----
// Checkout name/email/phone/promo and owner settings edits autosave so
// leaving and returning does not wipe them. No receipt file, no bank
// values beyond what the owner typed into their own settings form.
export interface CheckoutDraft {
  name: string; email: string; confirmEmail: string; phone: string; promoInput: string;
  // Where the seller left off (gap-hunt 2026-12-24ba): leaving at
  // Step 2 used to return to Step 1 with consent unticked, even
  // though every field was restored. Optional so older drafts and
  // exact-shape readers stay valid; present only when set.
  step?: 1 | 2;
  consent?: boolean;
  method?: 'bank' | 'jazzcash' | 'easypaisa';
}
export const CHECKOUT_DRAFT_KEY = 'awsp_checkout_draft_v1';
export function loadCheckoutDraft(): CheckoutDraft | null {
  const d = readDraft<CheckoutDraft>(CHECKOUT_DRAFT_KEY);
  if (!d) return null;
  // Hand-edited/corrupt storage can hold non-strings; checkout calls
  // .trim()/.replace() on every field, so coerce (and cap) them all —
  // only email was checked before, a numeric name crashed the page.
  const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
  const draft: CheckoutDraft = {
    name: str(d.name, 120), email: str(d.email, 254),
    confirmEmail: str(d.confirmEmail, 254), phone: str(d.phone, 32),
    promoInput: str(d.promoInput, 64),
  };
  // Corrupt/hand-edited progress values never restore: only a real
  // Step 2, a boolean-true consent and a known method come back.
  if (d.step === 2) draft.step = 2;
  if (d.consent === true) draft.consent = true;
  if (d.method === 'bank' || d.method === 'jazzcash' || d.method === 'easypaisa') draft.method = d.method;
  return draft.name || draft.email || draft.confirmEmail || draft.phone || draft.promoInput ? draft : null;
}
export function saveCheckoutDraft(d: CheckoutDraft): void {
  if (!d.name && !d.email && !d.confirmEmail && !d.phone && !d.promoInput) { clearCheckoutDraft(); return; }
  writeDraft(CHECKOUT_DRAFT_KEY, d);
}
export function clearCheckoutDraft(): void {
  const st = storage(); if (!st) return;
  try { st.removeItem(CHECKOUT_DRAFT_KEY); } catch { /* ignore */ }
}
export const SETTINGS_DRAFT_PREFIX = 'awsp_settings_draft_v1';
export function loadSettingsDraft<T extends Record<string, unknown>>(ownerKey: string): T | null {
  return readDraft<T>(`${SETTINGS_DRAFT_PREFIX}:${ownerKey || 'owner'}`);
}
export function saveSettingsDraft(ownerKey: string, draft: Record<string, unknown>): void {
  writeDraft(`${SETTINGS_DRAFT_PREFIX}:${ownerKey || 'owner'}`, draft);
}
export function clearSettingsDraft(ownerKey: string): void {
  const st = storage(); if (!st) return;
  try { st.removeItem(`${SETTINGS_DRAFT_PREFIX}:${ownerKey || 'owner'}`); } catch { /* ignore */ }
}

// ---- Dashboard tab form drafts (2026-12-21) ----
// Clients / Prospects / Support forms lived only in component state, so
// switching tabs (the tab unmounts) wiped a half-typed form. Autosave
// per seller + scope, restore on return, clear when the form is empty
// or submitted. No payment/bank/key fields ever go through here —
// Settings payment details stay unpersisted on purpose.
export const TAB_DRAFT_PREFIX = 'awsp_tab_draft_v1';
export function tabDraftKey(scope: string, ownerId: string): string {
  return `${TAB_DRAFT_PREFIX}:${scope}:${ownerId || 'demo'}`;
}
export function loadTabDraft<T extends Record<string, unknown>>(scope: string, ownerId: string): T | null {
  return readDraft<T>(tabDraftKey(scope, ownerId));
}
export function saveTabDraft(scope: string, ownerId: string, draft: Record<string, unknown>, isEmpty: boolean): void {
  if (isEmpty) { clearTabDraft(scope, ownerId); return; }
  writeDraft(tabDraftKey(scope, ownerId), draft);
}
export function clearTabDraft(scope: string, ownerId: string): void {
  const st = storage(); if (!st) return;
  try { st.removeItem(tabDraftKey(scope, ownerId)); } catch { /* ignore */ }
}

// ---- Settings + Studio sub-form drafts (2026-12-21) ----
// Settings non-sensitive fields and Studio KB/contact/action sub-forms
// were the last forms lost on tab switch / reload. The pickers below are
// allow-lists: payment details (bank/JazzCash/Easypaisa/account) and the
// seller's own AI key can NEVER enter a draft, even if a caller passes
// them — those stay unpersisted on purpose.
export interface SettingsDraft {
  brandName: string; logoUrl: string; accent: string;
  calEmail: string; domain: string; waNumber: string;
}
const draftStr = (v: unknown): string => (typeof v === 'string' ? v : '');
export function pickSettingsDraft(input: Record<string, unknown> | null | undefined): SettingsDraft {
  const d = input ?? {};
  const logoUrl = draftStr(d.logoUrl);
  return {
    brandName: draftStr(d.brandName),
    // Oversized logo data URLs are dropped, not the whole draft.
    logoUrl: logoUrl.length <= 700_000 ? logoUrl : '',
    accent: draftStr(d.accent),
    calEmail: draftStr(d.calEmail),
    domain: draftStr(d.domain),
    waNumber: draftStr(d.waNumber),
  };
}

export type KbMode = 'list' | 'url' | 'files' | 'text' | 'library';
export interface StudioSubformDraft {
  srcTitle: string; srcBody: string; srcUrl: string; srcUrlTitle: string;
  kbPaste: string; kbMode: KbMode;
  kbEditId: string | null; kbEditTitle: string; kbEditContent: string;
  contactName: string; contactPhone: string; contactNote: string;
  newTransferName: string; newTransferPhone: string;
  newSmsName: string; newSmsMessage: string; customLabel: string;
}
export function pickStudioSubformDraft(input: Record<string, unknown> | null | undefined): StudioSubformDraft {
  const d = input ?? {};
  const modes: KbMode[] = ['list', 'url', 'files', 'text', 'library'];
  return {
    srcTitle: draftStr(d.srcTitle), srcBody: draftStr(d.srcBody),
    srcUrl: draftStr(d.srcUrl), srcUrlTitle: draftStr(d.srcUrlTitle),
    kbPaste: draftStr(d.kbPaste),
    kbMode: modes.includes(d.kbMode as KbMode) ? (d.kbMode as KbMode) : 'list',
    kbEditId: typeof d.kbEditId === 'string' && d.kbEditId ? d.kbEditId : null,
    kbEditTitle: draftStr(d.kbEditTitle), kbEditContent: draftStr(d.kbEditContent),
    contactName: draftStr(d.contactName), contactPhone: draftStr(d.contactPhone),
    contactNote: draftStr(d.contactNote),
    newTransferName: draftStr(d.newTransferName), newTransferPhone: draftStr(d.newTransferPhone),
    newSmsName: draftStr(d.newSmsName), newSmsMessage: draftStr(d.newSmsMessage),
    customLabel: draftStr(d.customLabel),
  };
}
export function studioSubformDraftIsEmpty(d: StudioSubformDraft): boolean {
  return !d.srcTitle && !d.srcBody && !d.srcUrl && !d.srcUrlTitle && !d.kbPaste
    && d.kbMode === 'list' && !d.kbEditId
    && !d.contactName && !d.contactPhone && !d.contactNote
    && !d.newTransferName && !d.newTransferPhone
    && !d.newSmsName && !d.newSmsMessage && !d.customLabel;
}

// ---- Wallet withdrawal + owner queue drafts (2026-12-22 gap-hunt) ----
// The seller withdrawal form and the owner's payout reference / settled
// -net inputs lived only in component state: switching dashboard tab
// (unmount) or reloading wiped a half-typed IBAN/reference and the
// owner had to re-find it from the bank app. Autosave + restore, clear
// on successful submit. Allow-list pickers only — no keys/passwords
// can enter; the payout account is the seller's own receiving account
// (shared for payment, like the owner IBAN draft), never a credential.
export interface WithdrawalDraft {
  amount: string; method: 'bank' | 'jazzcash' | 'easypaisa';
  title: string; account: string;
}
export const WITHDRAWAL_DRAFT_PREFIX = 'awsp_withdrawal_draft_v1';
export function pickWithdrawalDraft(input: Record<string, unknown> | null | undefined): WithdrawalDraft {
  const d = input ?? {};
  return {
    amount: draftStr(d.amount),
    method: d.method === 'jazzcash' || d.method === 'easypaisa' ? d.method : 'bank',
    title: draftStr(d.title),
    account: draftStr(d.account),
  };
}
export function withdrawalDraftIsEmpty(d: WithdrawalDraft): boolean {
  return !d.amount && !d.title && !d.account;
}
export function loadWithdrawalDraft(ownerKey: string): WithdrawalDraft | null {
  const d = readDraft<Record<string, unknown>>(`${WITHDRAWAL_DRAFT_PREFIX}:${ownerKey || 'seller'}`);
  if (!d) return null;
  const picked = pickWithdrawalDraft(d);
  return withdrawalDraftIsEmpty(picked) ? null : picked;
}
export function saveWithdrawalDraft(ownerKey: string, d: WithdrawalDraft): void {
  if (withdrawalDraftIsEmpty(d)) { clearWithdrawalDraft(ownerKey); return; }
  writeDraft(`${WITHDRAWAL_DRAFT_PREFIX}:${ownerKey || 'seller'}`, pickWithdrawalDraft({ ...d }));
}
export function clearWithdrawalDraft(ownerKey: string): void {
  const st = storage(); if (!st) return;
  try { st.removeItem(`${WITHDRAWAL_DRAFT_PREFIX}:${ownerKey || 'seller'}`); } catch { /* ignore */ }
}

export interface OwnerQueueDraft { refs: Record<string, string>; nets: Record<string, string> }
export const OWNER_QUEUE_DRAFT_KEY = 'awsp_owner_queue_draft_v1';
function pickStringRecord(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && val && k.length <= 128) out[k] = val.slice(0, 200);
    if (Object.keys(out).length >= 100) break;
  }
  return out;
}
export function pickOwnerQueueDraft(input: Record<string, unknown> | null | undefined): OwnerQueueDraft {
  const d = input ?? {};
  return { refs: pickStringRecord(d.refs), nets: pickStringRecord(d.nets) };
}
export function loadOwnerQueueDraft(): OwnerQueueDraft {
  return pickOwnerQueueDraft(readDraft<Record<string, unknown>>(OWNER_QUEUE_DRAFT_KEY));
}
export function saveOwnerQueueDraft(d: OwnerQueueDraft): void {
  const picked = pickOwnerQueueDraft({ ...d });
  if (Object.keys(picked.refs).length === 0 && Object.keys(picked.nets).length === 0) {
    clearOwnerQueueDraft();
    return;
  }
  writeDraft(OWNER_QUEUE_DRAFT_KEY, picked);
}
export function clearOwnerQueueDraft(): void {
  const st = storage(); if (!st) return;
  try { st.removeItem(OWNER_QUEUE_DRAFT_KEY); } catch { /* ignore */ }
}

// ---- Phone client-pricing draft (2026-12-23 gap-hunt) ----
// The Phone wallet tab's client-pricing form (per-minute / rent /
// markup) lived only in component state: switching dashboard tab
// unmounts the panel and a half-typed markup was lost. Autosave per
// seller, restore on return, clear on confirmed save. Stored under
// the tab-draft prefix on purpose: sign-out clearing in auth.ts is an
// explicit prefix list that already covers 'awsp_tab_draft_v1', so
// this draft can never leak into the next account on a shared
// browser. Pricing numbers only — the form has no bank/account
// fields, and the allow-list picker keeps it that way even if a
// caller passes extra keys.
export interface PhonePricingDraft {
  clientPerMinute: string;
  clientRent: string;
  markup: string;
}
export const PHONE_PRICING_DRAFT_SCOPE = 'phone-pricing';
export function pickPhonePricingDraft(
  input: Record<string, unknown> | null | undefined,
): PhonePricingDraft | null {
  if (!input || typeof input !== 'object') return null;
  // The writer always stores all three fields as strings. A partial
  // or corrupt record is dropped rather than resurrecting a blank
  // form over the seller's saved pricing. All-blank WITH all three
  // keys is a deliberate clear-to-base-rate edit and is kept.
  if (
    typeof input.clientPerMinute !== 'string'
    || typeof input.clientRent !== 'string'
    || typeof input.markup !== 'string'
  ) {
    return null;
  }
  return {
    clientPerMinute: input.clientPerMinute.slice(0, 32),
    clientRent: input.clientRent.slice(0, 32),
    markup: input.markup.slice(0, 32),
  };
}
export function loadPhonePricingDraft(ownerId: string): PhonePricingDraft | null {
  return pickPhonePricingDraft(loadTabDraft(PHONE_PRICING_DRAFT_SCOPE, ownerId));
}
/** isEmpty means "nothing unsaved" (fields match the loaded/saved
 *  pricing): the stored draft is cleared instead of written, so a
 *  pristine form never resurrects over newer saved pricing. */
export function savePhonePricingDraft(
  ownerId: string,
  d: PhonePricingDraft,
  isEmpty: boolean,
): void {
  const picked = pickPhonePricingDraft({ ...d });
  saveTabDraft(PHONE_PRICING_DRAFT_SCOPE, ownerId, { ...(picked ?? d) }, isEmpty);
}
export function clearPhonePricingDraft(ownerId: string): void {
  clearTabDraft(PHONE_PRICING_DRAFT_SCOPE, ownerId);
}

// ---- Dashboard list search/filter/sort state (2026-12-23 gap-hunt) ----
// Clients / Prospects / Support search+filters and the Clients/Agents
// sort lived only in component state: switching dashboard tab
// unmounts the list, and reload / navigation-return reset them, so
// the seller re-typed the same search every time. (Agents/Leads
// search+filters already persist via navState's UI state; only the
// missing pieces live here.) Search terms can contain client names
// and phone numbers, so this is stored under the tab-draft prefix on
// purpose: sign-out clearing in auth.ts is an explicit prefix list
// that already covers 'awsp_tab_draft_v1', so a search term can never
// survive into the next account on a shared browser. The owner id is
// the seller id (demo mode uses the separate 'demo' scope, like every
// other tab draft), so one seller never restores another's terms.
// Restored values are validated against the allowed filter/sort
// enums; corrupt or stale values fall back to defaults, and a fully
// default state clears the stored entry instead of resurrecting it.
export type ClientsListStatus = 'all' | 'active' | 'pending' | 'suspended';
export type ClientsListSort = 'default' | 'name' | 'price-high' | 'price-low';
export type AgentsListSort = 'default' | 'name' | 'newest' | 'calls';
export type ProspectsListStatus =
  | 'all' | 'New' | 'Demo Sent' | 'Replied' | 'Closed' | 'Lost';
export interface ListUiState {
  clientsSearch: string;
  clientsStatus: ClientsListStatus;
  clientsSort: ClientsListSort;
  agentsSort: AgentsListSort;
  prospectsSearch: string;
  prospectsStatus: ProspectsListStatus;
  supportSearch: string;
}
export const LIST_UI_SCOPE = 'list-ui';
export const LIST_UI_DEFAULTS: ListUiState = {
  clientsSearch: '', clientsStatus: 'all', clientsSort: 'default',
  agentsSort: 'default',
  prospectsSearch: '', prospectsStatus: 'all',
  supportSearch: '',
};
function listUiText(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, 200) : '';
}
function listUiPick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}
/** Allow-list picker: only the seven list fields can ever be stored,
 *  each validated, whatever a caller or hand-edited storage holds. */
export function pickListUiState(
  input: Record<string, unknown> | null | undefined,
): ListUiState {
  const d = input ?? {};
  return {
    clientsSearch: listUiText(d.clientsSearch),
    clientsStatus: listUiPick(d.clientsStatus, ['all', 'active', 'pending', 'suspended'] as const, 'all'),
    clientsSort: listUiPick(d.clientsSort, ['default', 'name', 'price-high', 'price-low'] as const, 'default'),
    agentsSort: listUiPick(d.agentsSort, ['default', 'name', 'newest', 'calls'] as const, 'default'),
    prospectsSearch: listUiText(d.prospectsSearch),
    prospectsStatus: listUiPick(d.prospectsStatus, ['all', 'New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as const, 'all'),
    supportSearch: listUiText(d.supportSearch),
  };
}
export function listUiStateIsDefault(s: ListUiState): boolean {
  return s.clientsSearch === '' && s.clientsStatus === 'all' && s.clientsSort === 'default'
    && s.agentsSort === 'default'
    && s.prospectsSearch === '' && s.prospectsStatus === 'all'
    && s.supportSearch === '';
}
export function loadListUiState(ownerId: string): ListUiState {
  return pickListUiState(loadTabDraft(LIST_UI_SCOPE, ownerId));
}
/** Merge one list's patch into the seller's stored state (each tab
 *  saves only its own fields, so tabs never wipe each other). A
 *  merged state back at all-defaults — e.g. after a Clear button —
 *  removes the stored entry instead of writing a pristine copy. */
export function saveListUiState(ownerId: string, patch: Partial<ListUiState>): void {
  const merged = pickListUiState({ ...loadListUiState(ownerId), ...patch });
  saveTabDraft(LIST_UI_SCOPE, ownerId, { ...merged }, listUiStateIsDefault(merged));
}
export function clearListUiState(ownerId: string): void {
  clearTabDraft(LIST_UI_SCOPE, ownerId);
}

// ---- Owner announcement draft (2026-12-23 gap-hunt) ----
// The owner announcement compose form (title/body/expiry) lived only
// in component state: switching owner tab or reloading wiped a
// half-written announcement to all sellers. OwnerDashboard receives
// no owner id/email prop (the owner settings draft already uses the
// fixed 'owner' scope for the same reason), so this is stored under
// the tab-draft prefix with scope 'owner-announcement' / id 'owner':
// sign-out clearing in auth.ts is an explicit prefix list that
// already covers 'awsp_tab_draft_v1', so the draft can never leak
// into the next account on a shared browser. Allow-list picker only,
// capped at the announcement limits; cleared on successful publish
// (and when the form is emptied), never on a failed publish.
export interface AnnouncementDraft { title: string; body: string; expiry: string }
export const ANNOUNCEMENT_DRAFT_SCOPE = 'owner-announcement';
export function pickAnnouncementDraft(
  input: Record<string, unknown> | null | undefined,
): AnnouncementDraft {
  const d = input ?? {};
  const expiry = draftStr(d.expiry);
  return {
    title: draftStr(d.title).slice(0, 120),
    body: draftStr(d.body).slice(0, 2000),
    // Only a real date-input value restores; anything else would
    // render blank in the picker while still being submitted.
    expiry: /^\d{4}-\d{2}-\d{2}$/.test(expiry) ? expiry : '',
  };
}
export function announcementDraftIsEmpty(d: AnnouncementDraft): boolean {
  return !d.title && !d.body && !d.expiry;
}
export function loadAnnouncementDraft(): AnnouncementDraft | null {
  const picked = pickAnnouncementDraft(loadTabDraft(ANNOUNCEMENT_DRAFT_SCOPE, 'owner'));
  return announcementDraftIsEmpty(picked) ? null : picked;
}
export function saveAnnouncementDraft(d: AnnouncementDraft): void {
  const picked = pickAnnouncementDraft({ ...d });
  saveTabDraft(ANNOUNCEMENT_DRAFT_SCOPE, 'owner', { ...picked }, announcementDraftIsEmpty(picked));
}
export function clearAnnouncementDraft(): void {
  clearTabDraft(ANNOUNCEMENT_DRAFT_SCOPE, 'owner');
}

/** Case/accent-insensitive list search match (owner Sellers /
 *  Payment Requests, 2026-12-23 gap-hunt): every whitespace-separated
 *  term must appear in some field; a term with digits also matches
 *  against the fields' digits only, so a partial phone typed with or
 *  without spaces/dashes/+92 formatting still finds the row. Pure
 *  filter helper — callers filter a copy, stored order is untouched. */
export function matchesListSearch(
  query: string,
  fields: Array<string | null | undefined>,
): boolean {
  const fold = (v: string): string =>
    v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = fold(fields.filter(Boolean).join(' '));
  const digits = haystack.replace(/\D/g, '');
  return terms.every((term) => {
    if (haystack.includes(term)) return true;
    const termDigits = term.replace(/\D/g, '');
    return termDigits.length >= 3 && digits.includes(termDigits);
  });
}
