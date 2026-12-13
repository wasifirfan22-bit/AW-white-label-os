// Draft autosave (Fix Batch 8): an agent build in progress is saved to
// localStorage on every change, so a tab switch, preview reload or remount
// no longer wipes it. Drafts live only in the browser — there is no
// client/agent id yet at draft stage, so nothing goes to Supabase.
// Pure helpers (no React) so they are unit-testable in node.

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
  if (!d || typeof d.businessName !== 'string') return null;
  return {
    step: d.step === 'business' || d.step === 'form' || d.step === 'done' ? d.step : 'industry',
    industry: d.industry ?? '',
    businessName: d.businessName ?? '',
    agentName: d.agentName ?? '',
    website: d.website ?? '',
    goal: d.goal ?? '',
    webLines: Array.isArray(d.webLines) ? d.webLines.filter((l) => typeof l === 'string') : [],
    webSource: d.webSource === 'pasted' ? 'pasted' : 'website',
    pasteText: d.pasteText ?? '',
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

export function loadFormDraft(draftId: string): FormDraft | null {
  const d = readDraft<FormDraft>(formDraftKey(draftId));
  if (!d || typeof d.name !== 'string') return null;
  return {
    clientId: d.clientId ?? '',
    name: d.name ?? '',
    industry: d.industry ?? 'Other',
    agentType: d.agentType === 'voice' || d.agentType === 'chat' ? d.agentType : 'both',
    voiceGoal: d.voiceGoal ?? '',
    chatbotGoal: d.chatbotGoal ?? '',
    firstMessage: d.firstMessage ?? '',
    knowledge: d.knowledge ?? '',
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
export interface CheckoutDraft { name: string; email: string; confirmEmail: string; phone: string; promoInput: string }
export const CHECKOUT_DRAFT_KEY = 'awsp_checkout_draft_v1';
export function loadCheckoutDraft(): CheckoutDraft | null {
  const d = readDraft<CheckoutDraft>(CHECKOUT_DRAFT_KEY);
  if (!d || typeof d.email !== 'string') return null;
  return { name: d.name ?? '', email: d.email ?? '', confirmEmail: d.confirmEmail ?? '', phone: d.phone ?? '', promoInput: d.promoInput ?? '' };
}
export function saveCheckoutDraft(d: CheckoutDraft): void {
  if (!d.name && !d.email && !d.phone && !d.promoInput) { clearCheckoutDraft(); return; }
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
