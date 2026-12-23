// Guided-builder website/paste read that survives a tab switch
// (gap-hunt 2026-12-23al). The read used to live only in the
// GuidedBuilder component: switching dashboard tab (or chat) while
// "Reading website…" was in flight unmounted it, the result landed
// in a dead component, and returning showed an idle builder with no
// facts — the seller had to read the site again. Now the in-flight
// read is registered per draft scope: its facts merge into the
// saved draft when it settles (only if the draft still describes
// the same website/business/industry/paste, and only while this
// read is still the registered one), and a remounted builder picks
// the pending/settled read back up instead of starting over.

import {
  loadGuidedDraft,
  saveGuidedDraft,
  type GuidedDraft,
} from './drafts.ts';
import { normalizeWebsiteUrl } from './sellerFlowGuard.ts';

export interface GuidedReadMeta {
  kind: 'website' | 'pasted';
  /** Normalized site URL for kind 'website', '' for pasted text. */
  site: string;
  businessName: string;
  industry: string;
  pasteText: string;
}

export interface GuidedReadOutcome {
  ok: boolean;
  lines: string[];
  source: 'website' | 'pasted';
  note: string;
  showPaste: boolean;
}

export interface PendingGuidedRead {
  meta: GuidedReadMeta;
  promise: Promise<GuidedReadOutcome>;
  outcome: GuidedReadOutcome | null;
}

const pending = new Map<string, PendingGuidedRead>();

export function guidedReadMetaMatches(
  meta: GuidedReadMeta,
  current: { website: string; businessName: string; industry: string; pasteText: string },
): boolean {
  if (current.businessName.trim() !== meta.businessName.trim()) return false;
  if (current.industry !== meta.industry) return false;
  if (meta.kind === 'pasted') return current.pasteText === meta.pasteText;
  const site = normalizeWebsiteUrl(current.website);
  return site.ok && site.value === meta.site;
}

function sameMeta(a: GuidedReadMeta, b: GuidedReadMeta): boolean {
  return a.kind === b.kind && a.site === b.site
    && a.businessName.trim() === b.businessName.trim()
    && a.industry === b.industry && a.pasteText === b.pasteText;
}

/** Merge settled facts into the saved draft. Never resurrects a
 *  cleared draft (created/reset build) and never writes facts for
 *  a website/business the seller has since changed. Other draft
 *  fields (agent name, goal, step) are preserved as stored. */
export function mergeGuidedReadIntoDraft(
  draftKey: string,
  meta: GuidedReadMeta,
  outcome: GuidedReadOutcome,
): boolean {
  if (!outcome.ok || outcome.lines.length === 0) return false;
  const draft: GuidedDraft | null = loadGuidedDraft(draftKey);
  if (!draft) return false;
  if (!guidedReadMetaMatches(meta, draft)) return false;
  saveGuidedDraft(draftKey, {
    ...draft,
    webLines: [...new Set(outcome.lines.filter((l) => typeof l === 'string' && l.trim()))],
    webSource: outcome.source,
  });
  return true;
}

/** Start a read for this draft scope, or join the identical read
 *  already in flight (remount + Read tap must not fetch twice). */
export function registerGuidedRead(
  draftKey: string,
  meta: GuidedReadMeta,
  run: () => Promise<GuidedReadOutcome>,
): PendingGuidedRead {
  const existing = pending.get(draftKey);
  if (existing && !existing.outcome && sameMeta(existing.meta, meta)) return existing;
  const entry: PendingGuidedRead = {
    meta,
    outcome: null,
    promise: Promise.resolve(null as unknown as GuidedReadOutcome),
  };
  entry.promise = (async () => {
      let outcome: GuidedReadOutcome;
      try {
        outcome = await run();
      } catch {
        outcome = {
          ok: false,
          lines: [],
          source: meta.kind,
          note: 'The website could not be read just now. Try again, or paste the website text below.',
          showPaste: meta.kind === 'website',
        };
      }
      entry.outcome = outcome;
      // Only the still-registered read may write the draft: a read
      // the seller invalidated (field change / reset / create)
      // settles into nothing.
      if (pending.get(draftKey) === entry) {
        mergeGuidedReadIntoDraft(draftKey, meta, outcome);
      }
      return outcome;
  })();
  pending.set(draftKey, entry);
  return entry;
}

export function getPendingGuidedRead(draftKey: string): PendingGuidedRead | null {
  return pending.get(draftKey) ?? null;
}

/** Drop the registered read (field changed, reset, created, or a
 *  mounted builder consumed a successful outcome — the draft holds
 *  the facts from then on). A specific entry only drops itself. */
export function clearPendingGuidedRead(draftKey: string, entry?: PendingGuidedRead): void {
  if (!entry || pending.get(draftKey) === entry) pending.delete(draftKey);
}
