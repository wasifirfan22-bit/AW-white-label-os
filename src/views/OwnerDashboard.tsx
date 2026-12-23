import { useEffect, useRef, useState } from 'react';
import type { AppState, PaymentRequest, PlatformSettings, PromoCode } from '../lib/types';
import { MAX_YEARLY_FEE_PKR, MIN_YEARLY_FEE_PKR, PLATFORM_NAME, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee, formatPkr, sanePkrFee } from '../lib/config';
import { ownerExtrasIssue } from '../lib/sellerFlowGuard';
import { announcementExpiryIssue, foundingFeeIssue, ownerCheckoutDetailsIssue, promoIssue, sellerInviteIssue } from '../lib/ownerMoneyGuard';
import {
  FOUNDING_LABEL_MAX,
  LANDING_FAQ_MAX,
  LANDING_FEATURES_MAX,
  LANDING_HEADLINE_MAX,
  announcementToggleMessage,
  auditActorLabel,
  createActionLatch,
  escapeCsvCell,
  isLegacyAmountPkr,
  legacyVerifyIssue,
  localStamp,
  ownerSettingsExtrasIssue,
  renewSuspendedWarning,
  sellerInviteExtraIssue,
} from '../lib/ownerGuard';
import type { PlatformLeadRow } from '../lib/supabase';
import {
  addPromoCode,
  addSeller,
  deletePromoCode,
  demoAuditEntry,
  getReceiptSignedUrl,
  loadOwnerAuditLog,
  loadOwnerOversight,
  loadPaymentRequests,
  loadPlatformLeads,
  loadOwnerPlatformSettings,
  loadPromoCodes,
  loadPromoUsageCounts,
  logOwnerAction,
  markWhatsAppNotified,
  rejectPaymentRequest,
  renewSellerPayment,
  savePlatformSettings,
  setPromoActive,
  setSellerStatus,
  sortPaymentRequests,
  updatePromoPercent,
  verifyPaymentRequest,
  type OwnerOversight,
  type OversightSeller,
} from '../lib/realData';
import { appendDemoAudit, auditActionLabel, loadDemoAudit, type AuditEntry } from '../lib/audit';
import { OwnerWithdrawQueue } from '../components/SellerEarningsWallet';
import { MAX_USD_PKR_RATE, MIN_USD_PKR_RATE, saneUsdPkrRate } from '../lib/sellerWallet';
import { OwnerPhoneRatesEditor } from '../components/PhoneBilling';
import { clearAnnouncementDraft, clearSettingsDraft, loadAnnouncementDraft, loadSettingsDraft, matchesListSearch, saveAnnouncementDraft, saveSettingsDraft } from '../lib/drafts';
import { loadOwnerNav, saveOwnerNav, type OwnerTab } from '../lib/navState';
import { addYear, expiryLabel, expiryStatus, isSubscriptionLive, parseExpiry, sellerDisplayStatus, subscriptionStatusLabel } from '../lib/expiry';
import { waDigits } from '../lib/clientShare';
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  announcementState,
  createAnnouncement,
  listAnnouncements,
  setAnnouncementActive,
  type Announcement,
} from '../lib/announcements';

interface Props {
  state: AppState;
  realMode?: boolean;
  onSaveSettings: (s: PlatformSettings) => void;
  onToggleSeller: (sellerId: string) => void;
  onSavePromoCodes: (codes: PromoCode[]) => void;
  onVerifyPaymentRequest: (id: string) => void;
  onRejectPaymentRequest: (id: string, note: string) => void;
  onMarkWhatsAppNotified: (id: string) => void;
  onRenewSeller: (sellerId: string) => void;
  onBack: () => void;
  onSignOut?: () => void;
}

const METHOD_LABELS: Record<PaymentRequest['method'], string> = {
  bank: 'Bank transfer (PKR)',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
};

function generatePromoCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `AW-${suffix}`;
}

function blankToNull(v: string): string | null {
  const t = v.trim();
  return t ? t : null;
}

// Owner data export (Phase 2 owner authority): download the rows already
// loaded on screen as CSV. No keys or secrets are ever included.
function downloadCsv(filename: string, rows: Array<Array<string | number>>): void {
  // Neutralise spreadsheet formula injection: a cell starting with
  // = + - @ (or tab/CR, which some sheets strip first) is prefixed with
  // a single quote so Excel/Sheets show it as text, never run it.
  const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  // Revoking synchronously can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function OwnerDashboard({
  state,
  realMode,
  onSaveSettings,
  onToggleSeller,
  onSavePromoCodes,
  onVerifyPaymentRequest,
  onRejectPaymentRequest,
  onMarkWhatsAppNotified,
  onRenewSeller,
  onBack,
  onSignOut,
}: Props) {
  // Unsaved settings draft wins from the first render, in demo mode
  // too — otherwise the autosave below overwrote the stored draft
  // with pristine values on mount and owner edits were lost.
  const [initialDraft] = useState<Record<string, string> | null>(
    () => loadSettingsDraft<Record<string, string>>('owner'),
  );
  const draftOr = (key: string, fallback: string) =>
    (initialDraft && typeof initialDraft[key] === 'string' ? initialDraft[key] : fallback);
  const [fee, setFee] = useState(draftOr('fee', String(sanePkrFee(state.settings.yearlyFeePkr) ?? effectiveYearlyFee(state.settings))));
  const [foundingFee, setFoundingFee] = useState(draftOr('foundingFee', sanePkrFee(state.settings.foundingFeePkr) === null ? '' : String(state.settings.foundingFeePkr)));
  const [foundingLabel, setFoundingLabel] = useState(draftOr('foundingLabel', state.settings.foundingLabel));
  const [phonePrice, setPhonePrice] = useState(draftOr('phonePrice', String(state.settings.phonePriceUsd)));
  const [domainPrice, setDomainPrice] = useState(draftOr('domainPrice', String(state.settings.domainPriceUsd)));
  const [usdPkrRate, setUsdPkrRate] = useState(draftOr('usdPkrRate', state.settings.usdPkrRate === null ? '' : String(state.settings.usdPkrRate)));
  const [bankName, setBankName] = useState(draftOr('bankName', state.settings.bankName ?? ''));
  const [accountTitle, setAccountTitle] = useState(draftOr('accountTitle', state.settings.accountTitle ?? ''));
  const [iban, setIban] = useState(draftOr('iban', state.settings.iban ?? ''));
  const [jazzcashNum, setJazzcashNum] = useState(draftOr('jazzcashNum', state.settings.jazzcash ?? ''));
  const [easypaisaNum, setEasypaisaNum] = useState(draftOr('easypaisaNum', state.settings.easypaisa ?? ''));
  const [supportEmail, setSupportEmail] = useState(draftOr('supportEmail', state.settings.supportEmail ?? ''));
  const [affiliatePercent, setAffiliatePercent] = useState(draftOr('affiliatePercent', String(state.settings.affiliateCommissionPercent ?? 0)));
  const [landingHeadline, setLandingHeadline] = useState(draftOr('landingHeadline', state.settings.landingHeadline ?? ''));
  const [landingFeatures, setLandingFeatures] = useState(draftOr('landingFeatures', state.settings.landingFeatures ?? ''));
  const [landingFaq, setLandingFaq] = useState(draftOr('landingFaq', state.settings.landingFaq ?? ''));
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Single-flight latch: demo-mode actions never set busy, so a
  // double-click could verify twice / publish duplicates. Every
  // owner action button runs through runGuarded.
  const actionLatch = useRef(createActionLatch());
  async function runGuarded(fn: () => Promise<void> | void): Promise<void> {
    if (!actionLatch.current.tryAcquire()) return;
    try {
      await fn();
    } finally {
      actionLatch.current.release();
    }
  }

  // Real-mode data (loaded from Supabase; demo mode uses App state instead).
  const [oversight, setOversight] = useState<OwnerOversight | null>(null);
  // Reload/return lands back on the same tab + open seller/client
  // (seller dashboard already did this; owner always restarted).
  const [initialNav] = useState(loadOwnerNav);
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(initialNav.selectedSellerId);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(initialNav.selectedClientId);
  const [realLeads, setRealLeads] = useState<PlatformLeadRow[]>([]);
  const [realPromos, setRealPromos] = useState<PromoCode[]>([]);
  const [promoUsage, setPromoUsage] = useState<Record<string, number>>({});
  const [realRequests, setRealRequests] = useState<PaymentRequest[]>([]);
  const [loading, setLoading] = useState(Boolean(realMode));
  const [newSellerName, setNewSellerName] = useState('');
  const [newSellerEmail, setNewSellerEmail] = useState('');
  const [sellerMsg, setSellerMsg] = useState('');
  const [sellerError, setSellerError] = useState('');

  // Batch 9: owner audit log. Real mode loads rows from owner_audit_log;
  // demo mode keeps the same entries in this browser (audit.ts).
  const [realAudit, setRealAudit] = useState<AuditEntry[]>([]);
  const [demoAudit, setDemoAudit] = useState<AuditEntry[]>(() => loadDemoAudit());
  const auditEntries = realMode ? realAudit : demoAudit;

  function appendAudit(entry: AuditEntry) {
    if (realMode) return; // real mode writes through the RPC, then reloads
    setDemoAudit(appendDemoAudit(entry));
  }

  // Promo manager form state.
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [promoPercentInput, setPromoPercentInput] = useState('10');
  const [promoExpiryInput, setPromoExpiryInput] = useState('');
  const [promoMaxUsesInput, setPromoMaxUsesInput] = useState('');
  const [promoMsg, setPromoMsg] = useState('');
  const [promoError, setPromoError] = useState('');
  const [percentEdits, setPercentEdits] = useState<Record<string, string>>({});
  const [requestMsg, setRequestMsg] = useState('');
  const [sellerSearch, setSellerSearch] = useState('');
  const [requestSearch, setRequestSearch] = useState('');
  const [activeTab, setActiveTab] = useState<OwnerTab>(initialNav.tab);
  useEffect(() => {
    saveOwnerNav({ tab: activeTab, selectedSellerId, selectedClientId });
  }, [activeTab, selectedSellerId, selectedClientId]);

  // Wave 7 (Owner A-Z item 9): one announcement to all sellers, shown as
  // a banner in every seller dashboard. In-app only — no email/WhatsApp
  // is sent. Real mode: announcements table (DELTA 18); demo mode: the
  // same-browser local store in announcements.ts.
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annLoaded, setAnnLoaded] = useState(false);
  // Unsaved announcement draft restores on return/reload (tab switch
  // unmounts nothing here, but reload / leaving the owner dashboard
  // wiped a half-written announcement). Cleared only after a
  // successful publish below — a failed publish keeps the text.
  const [initialAnnDraft] = useState(loadAnnouncementDraft);
  const [annTitle, setAnnTitle] = useState(initialAnnDraft?.title ?? '');
  const [annBody, setAnnBody] = useState(initialAnnDraft?.body ?? '');
  const [annExpiry, setAnnExpiry] = useState(initialAnnDraft?.expiry ?? '');
  useEffect(() => {
    const t = window.setTimeout(
      () => saveAnnouncementDraft({ title: annTitle, body: annBody, expiry: annExpiry }),
      400,
    );
    return () => window.clearTimeout(t);
  }, [annTitle, annBody, annExpiry]);
  const [annMsg, setAnnMsg] = useState('');
  const [annError, setAnnError] = useState('');

  async function loadAnnouncements() {
    const { data, error: loadError } = await listAnnouncements();
    setAnnLoaded(true);
    if (loadError) {
      setAnnError(loadError);
      return;
    }
    setAnnouncements(data);
  }

  useEffect(() => {
    if (activeTab === 'announcements' && !annLoaded) void loadAnnouncements();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, annLoaded]);

  async function submitAnnouncement() {
    setAnnMsg('');
    setAnnError('');
    const expiryIssue = announcementExpiryIssue(annExpiry, new Date().toISOString().slice(0, 10));
    if (expiryIssue) {
      setAnnError(expiryIssue);
      return;
    }
    // Publishing reaches every seller at once and had no confirm —
    // a misclick sent a half-written banner to all dashboards.
    if (annTitle.trim() && annBody.trim() && !window.confirm(`Publish this announcement to ALL sellers?\n\n"${annTitle.trim()}"\n\nIt appears as a banner on every seller dashboard${annExpiry ? ` until ${annExpiry}` : ' until you deactivate it'}.`)) return;
    setBusy(true);
    const { data, error: createError } = await createAnnouncement({
      title: annTitle,
      body: annBody,
      expiresAt: annExpiry || null,
    });
    setBusy(false);
    if (createError || !data) {
      setAnnError(createError ?? 'The announcement could not be saved. Nothing was sent.');
      return;
    }
    // Success is claimed only after the write above returned the row.
    setAnnouncements((prev) => [data, ...prev]);
    clearAnnouncementDraft();
    setAnnTitle('');
    setAnnBody('');
    setAnnExpiry('');
    setAnnMsg(realMode
      ? 'Announcement published. Every seller now sees it as a banner at the top of their dashboard until it expires or you deactivate it.'
      : 'Announcement published (demo). The seller dashboard in this same browser now shows it as a banner — demo announcements reach nobody else.');
    if (realMode) loadReal(); // refresh the audit log with the new entry
    else setDemoAudit(loadDemoAudit());
  }

  async function toggleAnnouncement(a: Announcement) {
    setAnnMsg('');
    setAnnError('');
    setBusy(true);
    const { data, error: toggleError } = await setAnnouncementActive(a.id, !a.active);
    setBusy(false);
    if (toggleError || !data) {
      setAnnError(toggleError ?? 'The announcement could not be updated.');
      return;
    }
    setAnnouncements((prev) => prev.map((x) => (x.id === a.id ? data : x)));
    // Reactivating an expired announcement does not show it again.
    setAnnMsg(announcementToggleMessage(announcementState(data)));
    if (realMode) loadReal();
    else setDemoAudit(loadDemoAudit());
  }

  const promos = realMode ? realPromos : state.promoCodes;
  const requests = realMode ? realRequests : sortPaymentRequests(state.paymentRequests);
  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  function usageFor(code: string): number {
    const key = code.trim().toUpperCase();
    if (realMode) return promoUsage[key] ?? 0;
    return state.paymentRequests.filter((r) => r.promoCode?.trim().toUpperCase() === key).length;
  }

  async function loadReal() {
    setLoading(true);
    const [settings, oversightRes, leadsRes, promosRes, usageRes, requestsRes, auditRes] = await Promise.all([
      loadOwnerPlatformSettings(),
      loadOwnerOversight(),
      loadPlatformLeads(),
      loadPromoCodes(),
      loadPromoUsageCounts(),
      loadPaymentRequests(),
      loadOwnerAuditLog(),
    ]);
    if (settings) {
      setFee(String(sanePkrFee(settings.yearlyFeePkr) ?? effectiveYearlyFee(settings)));
      setFoundingFee(sanePkrFee(settings.foundingFeePkr) === null ? '' : String(settings.foundingFeePkr));
      setFoundingLabel(settings.foundingLabel);
      setPhonePrice(String(settings.phonePriceUsd));
      setDomainPrice(String(settings.domainPriceUsd));
      setUsdPkrRate(settings.usdPkrRate === null ? '' : String(settings.usdPkrRate));
      setBankName(settings.bankName ?? '');
      setAccountTitle(settings.accountTitle ?? '');
      setIban(settings.iban ?? '');
      setJazzcashNum(settings.jazzcash ?? '');
      setEasypaisaNum(settings.easypaisa ?? '');
      setSupportEmail(settings.supportEmail ?? '');
      setAffiliatePercent(String(settings.affiliateCommissionPercent ?? 0));
      setLandingHeadline(settings.landingHeadline ?? '');
      setLandingFeatures(settings.landingFeatures ?? '');
      setLandingFaq(settings.landingFaq ?? '');
      onSaveSettings(settings);
      // Unsaved settings draft (if any) wins over the loaded row so
      // leaving and returning never wipes owner edits.
      const draft = loadSettingsDraft<Record<string, string>>('owner');
      if (draft) {
        if (typeof draft.fee === 'string') setFee(draft.fee);
        if (typeof draft.foundingFee === 'string') setFoundingFee(draft.foundingFee);
        if (typeof draft.foundingLabel === 'string') setFoundingLabel(draft.foundingLabel);
        if (typeof draft.phonePrice === 'string') setPhonePrice(draft.phonePrice);
        if (typeof draft.domainPrice === 'string') setDomainPrice(draft.domainPrice);
        if (typeof draft.usdPkrRate === 'string') setUsdPkrRate(draft.usdPkrRate);
        if (typeof draft.bankName === 'string') setBankName(draft.bankName);
        if (typeof draft.accountTitle === 'string') setAccountTitle(draft.accountTitle);
        if (typeof draft.iban === 'string') setIban(draft.iban);
        if (typeof draft.jazzcashNum === 'string') setJazzcashNum(draft.jazzcashNum);
        if (typeof draft.easypaisaNum === 'string') setEasypaisaNum(draft.easypaisaNum);
        if (typeof draft.supportEmail === 'string') setSupportEmail(draft.supportEmail);
        if (typeof draft.affiliatePercent === 'string') setAffiliatePercent(draft.affiliatePercent);
        if (typeof draft.landingHeadline === 'string') setLandingHeadline(draft.landingHeadline);
        if (typeof draft.landingFeatures === 'string') setLandingFeatures(draft.landingFeatures);
        if (typeof draft.landingFaq === 'string') setLandingFaq(draft.landingFaq);
      }
    }
    setOversight(oversightRes.oversight);
    setRealLeads(leadsRes.leads);
    setRealPromos(promosRes.codes);
    setPromoUsage(usageRes.counts);
    setRealRequests(requestsRes.requests);
    setRealAudit(auditRes.entries);
    const firstError = oversightRes.error || leadsRes.error || promosRes.error || usageRes.error || requestsRes.error || auditRes.error;
    if (firstError) setError(`Could not load owner data: ${firstError}`);
    setLoading(false);
  }

  useEffect(() => {
    if (realMode) loadReal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realMode]);

  // Settings draft autosave (skip while initial load is running so the
  // loaded row does not overwrite a restored draft with itself).
  useEffect(() => {
    if (loading) return;
    const t = window.setTimeout(() => saveSettingsDraft('owner', {
      fee, foundingFee, foundingLabel, phonePrice, domainPrice, usdPkrRate, bankName,
      accountTitle, iban, jazzcashNum, easypaisaNum, supportEmail,
      affiliatePercent, landingHeadline, landingFeatures, landingFaq,
    }), 400);
    return () => window.clearTimeout(t);
  }, [loading, fee, foundingFee, foundingLabel, phonePrice, domainPrice, usdPkrRate, bankName, accountTitle, iban, jazzcashNum, easypaisaNum, supportEmail, affiliatePercent, landingHeadline, landingFeatures, landingFaq]);

  async function save() {
    const feeNum = Number(fee);
    const foundingNum = foundingFee.trim() === '' ? null : Number(foundingFee);
    const feeInRange = (n: number) => Number.isInteger(n) && n >= MIN_YEARLY_FEE_PKR && n <= MAX_YEARLY_FEE_PKR;
    if (!feeInRange(feeNum) || (foundingNum !== null && !feeInRange(foundingNum))) {
      setMsg('');
      setError(`Yearly fee must be a whole PKR amount between ${formatPkr(MIN_YEARLY_FEE_PKR)} and ${formatPkr(MAX_YEARLY_FEE_PKR)} (founding fee too, when set). Old USD-sized values are not accepted as rupees. Nothing was saved — fix the fee and save again.`);
      return;
    }
    const rateNum = usdPkrRate.trim() === '' ? null : Number(usdPkrRate);
    if (rateNum !== null && saneUsdPkrRate(rateNum) === null) {
      setMsg('');
      setError(`USD/PKR rate must be between Rs ${MIN_USD_PKR_RATE} and Rs ${MAX_USD_PKR_RATE} per $1, or blank to keep Safepay USD links Setup pending. Nothing was saved.`);
      return;
    }
    const extrasIssue = ownerExtrasIssue(phonePrice, domainPrice, affiliatePercent)
      ?? ownerSettingsExtrasIssue({ phonePrice, domainPrice, affiliatePercent, foundingLabel, landingHeadline, landingFeatures, landingFaq, supportEmail })
      ?? foundingFeeIssue(feeNum, foundingNum)
      ?? ownerCheckoutDetailsIssue({ bankName, accountTitle, iban, jazzcash: jazzcashNum, easypaisa: easypaisaNum, supportEmail });
    if (extrasIssue) {
      setMsg('');
      setError(extrasIssue);
      return;
    }
    const settings: PlatformSettings = {
      yearlyFeePkr: feeNum,
      foundingFeePkr: foundingNum,
      foundingLabel: foundingLabel.trim() || 'Founding seller offer',
      phonePriceUsd: Number(phonePrice),
      domainPriceUsd: Number(domainPrice),
      usdPkrRate: rateNum,
      bankName: blankToNull(bankName),
      accountTitle: blankToNull(accountTitle),
      iban: blankToNull(iban),
      jazzcash: blankToNull(jazzcashNum),
      easypaisa: blankToNull(easypaisaNum),
      supportEmail: blankToNull(supportEmail),
      affiliateCommissionPercent: Number(affiliatePercent),
      landingHeadline: blankToNull(landingHeadline),
      landingFeatures: blankToNull(landingFeatures),
      landingFaq: blankToNull(landingFaq),
    };
    const changedFields = (Object.keys(settings) as Array<keyof PlatformSettings>)
      .filter((k) => JSON.stringify(settings[k] ?? null) !== JSON.stringify(state.settings[k] ?? null))
      .map(String);
    setError('');
    if (realMode) {
      setBusy(true);
      const { error: saveError } = await savePlatformSettings(settings, changedFields);
      setBusy(false);
      if (saveError) {
        setError(`Settings could not be saved: ${saveError}`);
        return;
      }
    }
    onSaveSettings(settings);
    clearSettingsDraft('owner');
    if (!realMode && changedFields.length > 0) {
      appendAudit(demoAuditEntry('settings_change', 'settings', '1', `settings updated: ${changedFields.join(', ')}`));
    }
    // Batch 9: a fee change leaves an audit record (who + when + new fee).
    if (settings.yearlyFeePkr !== state.settings.yearlyFeePkr) {
      const detail = `yearly fee ${formatPkr(state.settings.yearlyFeePkr)} -> ${formatPkr(settings.yearlyFeePkr)}`;
      if (realMode) {
        void logOwnerAction('fee_change', 'settings', '1', detail);
      } else {
        appendAudit(demoAuditEntry('fee_change', 'settings', '1', detail));
      }
    }
    if (settings.usdPkrRate !== state.settings.usdPkrRate) {
      const detail = `USD/PKR rate ${state.settings.usdPkrRate ?? 'not set'} -> ${settings.usdPkrRate ?? 'not set'} (Safepay USD links)`;
      if (realMode) {
        void logOwnerAction('settings_change', 'settings', '1', detail);
      } else {
        appendAudit(demoAuditEntry('settings_change', 'settings', '1', detail));
      }
    }
    // Honest result copy: a no-change save changed nothing, and a
    // landing-copy-only save does not alter pricing/checkout (the
    // public landing page does not display those fields yet).
    const landingOnly = changedFields.length > 0
      && changedFields.every((f) => f.startsWith('landing'));
    setMsg(changedFields.length === 0
      ? 'No changes to save — the live settings already match what is on this form.'
      : landingOnly
        ? 'Landing copy saved. Note: the public landing page does not display these fields yet, so visitors see no change today.'
        : 'Settings saved. The pricing and checkout pages now show these values — open them to verify.');
  }

  async function toggleRealSeller(s: OversightSeller) {
    setError('');
    const next: 'active' | 'suspended' = s.status === 'active' ? 'suspended' : 'active';
    setBusy(true);
    const { error: toggleError } = await setSellerStatus(s.id, next);
    setBusy(false);
    if (toggleError) {
      setError(`Seller status could not be updated: ${toggleError}`);
      return;
    }
    setOversight((prev) => {
      if (!prev) return prev;
      const sellers = prev.sellers.map((x) => (x.id === s.id ? { ...x, status: next } : x));
      return { ...prev, sellers, totals: { ...prev.totals, activeSellers: sellers.filter((x) => x.status === 'active').length } };
    });
  }

  function toggleSellerById(s: OversightSeller) {
    if (busy) return;
    if (s.status === 'active' && !window.confirm(`Suspend ${s.name} (${s.email})? Their dashboard sign-in, public test links and client portals pause until you activate them again.`)) return;
    if (realMode) {
      toggleRealSeller(s);
    } else {
      // Demo mode: the audit entry is written here (real mode audits
      // inside the owner_set_seller_status RPC).
      const next = s.status === 'active' ? 'suspended' : 'active';
      appendAudit(demoAuditEntry(next === 'suspended' ? 'suspend_seller' : 'activate_seller', 'seller', s.id, `${s.name} (${s.email}) — status -> ${next}`));
      onToggleSeller(s.id);
    }
  }

  // Batch 9: renew one seller's yearly access by 1 year. Real mode calls
  // the admin-only RPC (audited server-side); demo mode updates the demo
  // store through the App prop.
  async function renewSeller(s: OversightSeller) {
    setError('');
    setSellerMsg('');
    const amount = effectiveYearlyFee(state.settings);
    if (!window.confirm(`Renew ${s.name} (${s.email}) for 1 year? Amount recorded: ${formatPkr(amount)}. Only confirm if payment is received.${renewSuspendedWarning(s.status)}`)) return;
    if (realMode) {
      setBusy(true);
      const { expiresAt, error: renewError } = await renewSellerPayment(s.id, amount);
      setBusy(false);
      if (renewError) {
        setError(`Renewal failed: ${renewError}`);
        return;
      }
      setSellerMsg(`Renewed — ${s.name}'s access now runs to ${expiresAt?.slice(0, 10) ?? '—'}.`);
      loadReal();
      return;
    }
    onRenewSeller(s.id);
    // parseExpiry, not new Date: a date-only expiry is live to the
    // END of that day, so renewing on the expiry day itself must
    // extend from that day, not restart from today and lose it.
    const currentEnd = parseExpiry(s.expiresAt ?? null);
    const next = addYear(currentEnd && currentEnd > new Date() ? currentEnd : new Date()).toISOString().slice(0, 10);
    appendAudit(demoAuditEntry('renew_seller', 'seller', s.id, `${s.name} (${s.email}) — renewed 1 year, amount ${formatPkr(amount)}, expires ${next}`));
    setSellerMsg(`Renewed (demo) — ${s.name}'s access now runs to ${next}.`);
  }

  async function submitSeller() {
    setSellerMsg('');
    setSellerError('');
    setError('');
    const inviteIssue = sellerInviteIssue(newSellerName, newSellerEmail)
      ?? sellerInviteExtraIssue(newSellerName, newSellerEmail);
    if (inviteIssue) {
      setSellerError(inviteIssue);
      return;
    }
    const amount = effectiveYearlyFee(state.settings);
    if (!window.confirm(`Add seller ${newSellerName.trim()} (${newSellerEmail.trim().toLowerCase()}) with 1 year access? Amount recorded: ${formatPkr(amount)}. Only confirm if payment is received.`)) return;
    setBusy(true);
    const { error: addError } = await addSeller(newSellerName, newSellerEmail, amount);
    setBusy(false);
    if (addError) {
      setError(`Seller could not be added: ${addError}`);
      return;
    }
    setNewSellerName('');
    setNewSellerEmail('');
    setSellerMsg('Seller added. They can now create an account with this email and their dashboard will open on first sign-in.');
    loadReal();
  }

  // ---- Promo codes ----

  async function submitPromo() {
    setPromoMsg('');
    setPromoError('');
    setError('');
    const code = promoCodeInput.trim().toUpperCase();
    const percent = Number(promoPercentInput);
    if (!code) {
      setPromoError('Please enter a promo code, or use Generate code.');
      return;
    }
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
      setPromoError('Discount percent must be a whole number between 1 and 100.');
      return;
    }
    const codeIssue = promoIssue(code, promoExpiryInput, new Date().toISOString().slice(0, 10));
    if (codeIssue) {
      setPromoError(codeIssue);
      return;
    }
    if (promos.some((p) => p.code.trim().toUpperCase() === code)) {
      setPromoError('A promo code with this code already exists.');
      return;
    }
    if (percent === 100 && !window.confirm(`Create promo code ${code} at 100% off? Anyone with this code gets a seller account for Rs 0.`)) return;
    const maxUses = promoMaxUsesInput.trim() === '' ? null : Number(promoMaxUsesInput);
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      setPromoError('Max uses must be a whole number of 1 or more, or left blank for unlimited.');
      return;
    }
    if (realMode) {
      setBusy(true);
      const { error: addError } = await addPromoCode(code, percent, {
        expiresAt: promoExpiryInput ? new Date(`${promoExpiryInput}T23:59:59`).toISOString() : null,
        maxUses,
      });
      setBusy(false);
      if (addError) {
        setError(`Promo code could not be added: ${addError}`);
        return;
      }
      setPromoCodeInput('');
      // Clear the whole form: leftover expiry/max-uses/percent from
      // this code silently attached to the next code created.
      setPromoPercentInput('10');
      setPromoExpiryInput('');
      setPromoMaxUsesInput('');
      setPromoMsg(`Promo code ${code} added (${percent}% off). It works on checkout immediately.`);
      loadReal();
      return;
    }
    onSavePromoCodes([
      {
        id: `promo-${Date.now().toString(36)}`,
        code,
        percentOff: percent,
        active: true,
        expiresAt: promoExpiryInput ? new Date(`${promoExpiryInput}T23:59:59`).toISOString() : null,
        maxUses,
        usedCount: 0,
        createdAt: new Date().toISOString().slice(0, 10),
        demo: false,
      },
      ...state.promoCodes,
    ]);
    appendAudit(demoAuditEntry('promo_create', 'promo', code, `${code} — ${percent}% off`));
    setPromoCodeInput('');
    setPromoPercentInput('10');
    setPromoExpiryInput('');
    setPromoMaxUsesInput('');
    setPromoMsg(`Promo code ${code} added (${percent}% off, demo). It works on checkout immediately.`);
  }

  // Why checkout would still reject this code even when active —
  // reactivating an expired/used-up code used to claim "checkout
  // accepts it now" while checkout kept rejecting it.
  function promoBlockReason(p: PromoCode): string | null {
    if (p.expiresAt && new Date(p.expiresAt).getTime() < Date.now()) return 'its expiry date has passed';
    if (p.maxUses != null && (p.usedCount ?? usageFor(p.code)) >= p.maxUses) return 'it has reached its max uses';
    return null;
  }

  function promoToggleMsg(p: PromoCode, demoSuffix: string): string {
    if (p.active) return `${p.code} deactivated${demoSuffix} — checkout no longer accepts it.`;
    const blocked = promoBlockReason(p);
    return blocked
      ? `${p.code} activated${demoSuffix}, but checkout still rejects it because ${blocked}. Create a new code instead.`
      : `${p.code} activated${demoSuffix} — checkout accepts it now.`;
  }

  async function togglePromo(p: PromoCode) {
    if (busy) return;
    setPromoMsg('');
    setPromoError('');
    setError('');
    if (realMode) {
      setBusy(true);
      const { error: toggleError } = await setPromoActive(p.id, !p.active);
      setBusy(false);
      if (toggleError) {
        setError(`Promo code could not be updated: ${toggleError}`);
        return;
      }
      setRealPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x)));
      setPromoMsg(promoToggleMsg(p, ''));
      return;
    }
    onSavePromoCodes(state.promoCodes.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x)));
    appendAudit(demoAuditEntry('promo_change', 'promo', p.id, `${p.code} — ${!p.active ? 'activated' : 'deactivated'}`));
    setPromoMsg(promoToggleMsg(p, ' (demo)'));
  }

  async function savePromoPercent(p: PromoCode) {
    const percent = Number(percentEdits[p.id] ?? p.percentOff);
    setPromoMsg('');
    setPromoError('');
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
      setPromoError('Discount percent must be a whole number between 1 and 100.');
      return;
    }
    if (percent === 100 && p.percentOff !== 100 && !window.confirm(`Set promo code ${p.code} to 100% off? Anyone with this code gets a seller account for Rs 0.`)) return;
    if (busy) return;
    if (realMode) {
      setBusy(true);
      const { error: updateError } = await updatePromoPercent(p.id, percent);
      setBusy(false);
      if (updateError) {
        setError(`Promo percent could not be updated: ${updateError}`);
        return;
      }
      setRealPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, percentOff: percent } : x)));
    } else {
      onSavePromoCodes(state.promoCodes.map((x) => (x.id === p.id ? { ...x, percentOff: percent } : x)));
      appendAudit(demoAuditEntry('promo_change', 'promo', p.id, `${p.code} — discount -> ${percent}%`));
    }
    setError('');
    setPercentEdits((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    const blocked = !p.active ? 'the code is inactive' : promoBlockReason(p);
    setPromoMsg(blocked
      ? `${p.code} is now ${percent}% off, but checkout does not accept it yet because ${blocked}.`
      : `${p.code} is now ${percent}% off. Checkout uses the new percent immediately.`);
  }

  async function removePromo(p: PromoCode) {
    setPromoMsg('');
    setPromoError('');
    setError('');
    if (busy) return;
    if (!window.confirm(`Delete promo code ${p.code} (${p.percentOff}% off)? Checkout stops accepting it immediately and this cannot be undone — deactivate instead if you may reuse it.`)) return;
    if (realMode) {
      setBusy(true);
      const { error: deleteError } = await deletePromoCode(p.id);
      setBusy(false);
      if (deleteError) {
        setError(`Promo code could not be deleted: ${deleteError}`);
        return;
      }
      setRealPromos((prev) => prev.filter((x) => x.id !== p.id));
      setPromoMsg(`${p.code} deleted.`);
      return;
    }
    onSavePromoCodes(state.promoCodes.filter((x) => x.id !== p.id));
    appendAudit(demoAuditEntry('promo_delete', 'promo', p.id, `${p.code} — deleted`));
    setPromoMsg(`${p.code} deleted (demo).`);
  }

  // ---- Payment requests ----

  async function viewReceipt(r: PaymentRequest) {
    setRequestMsg('');
    setError('');
    if (!realMode) {
      setRequestMsg(`Demo receipt file: ${r.receiptPath ?? '—'} (demo mode stores the file name only).`);
      return;
    }
    if (!r.receiptPath) {
      setRequestMsg('No receipt file is attached to this request.');
      return;
    }
    const { url, error: urlError } = await getReceiptSignedUrl(r.receiptPath);
    if (urlError || !url) {
      setError(`Receipt could not be opened: ${urlError ?? 'unknown error'}`);
      return;
    }
    if (!window.open(url, '_blank', 'noopener,noreferrer')) {
      setError('The receipt tab was blocked by the browser popup blocker. Allow popups for this site, then tap View receipt again.');
    }
  }

  async function verifyRequest(r: PaymentRequest) {
    setRequestMsg('');
    setError('');
    if (r.status !== 'pending') {
      setError('This payment request is no longer pending (already verified or rejected), so it was not verified again.');
      return;
    }
    const legacyIssue = legacyVerifyIssue(r.amountPkr);
    if (legacyIssue) {
      setError(legacyIssue);
      return;
    }
    // Verify is the one money action that had no confirm — a misclick
    // on the wrong row activated that seller for a year. Name the
    // seller, email and amount, like Renew/Add seller already do.
    if (!window.confirm(`Verify payment from ${r.name} (${r.email}) — ${formatPkr(r.amountPkr)} by ${METHOD_LABELS[r.method]}? Their seller account becomes active for 1 year. Only confirm if the money is received.`)) return;
    if (realMode) {
      setBusy(true);
      const { error: verifyError, subscriptionWarning } = await verifyPaymentRequest(r);
      setBusy(false);
      if (verifyError) {
        setError(`Payment request could not be verified: ${verifyError}`);
        return;
      }
      setRealRequests((prev) => prev.map((x) => (x.id === r.id ? { ...x, status: 'verified' as const } : x)));
      // The subscription row is best-effort: if it failed, say so plainly
      // instead of claiming billing/oversight now shows this payment.
      if (subscriptionWarning) setError(subscriptionWarning);
      setRequestMsg(`Verified. Seller account for ${r.email} is active — now tap Send WhatsApp on their request to notify them.`);
      loadReal();
      return;
    }
    onVerifyPaymentRequest(r.id);
    appendAudit(demoAuditEntry('verify_payment', 'payment_request', r.id, `${r.name} (${r.email}), ${formatPkr(r.amountPkr)} — access 1 year`));
    setRequestMsg(`Verified (demo). Seller ${r.email} is now active — now tap Send WhatsApp on their request to notify them.`);
  }

  async function rejectRequest(r: PaymentRequest) {
    if (r.status !== 'pending') {
      setError('This payment request is no longer pending (already verified or rejected), so it was not changed.');
      return;
    }
    const note = window.prompt(`Reject payment request from ${r.name} (${r.email}) — ${formatPkr(r.amountPkr)}? Reason for rejection (optional):`, '');
    if (note === null) return;
    setRequestMsg('');
    setError('');
    if (realMode) {
      setBusy(true);
      const { error: rejectError } = await rejectPaymentRequest(r.id, note.trim().slice(0, 500));
      setBusy(false);
      if (rejectError) {
        setError(`Payment request could not be rejected: ${rejectError}`);
        return;
      }
      setRequestMsg(`Request from ${r.email} rejected.`);
      loadReal();
      return;
    }
    onRejectPaymentRequest(r.id, note.trim().slice(0, 500));
    appendAudit(demoAuditEntry('reject_payment', 'payment_request', r.id, `${r.name} (${r.email}) — ${note.trim() || 'rejected'}`));
    setRequestMsg(`Request from ${r.email} rejected (demo).`);
  }

  // ---- Seller oversight bundle (real: Supabase; demo: demo store) ----
  function waLink(phone: string, text?: string): string {
    // Same normalisation as the seller side (lib/clientShare waDigits):
    // international kept, PK local 03xx -> 92…, junk/local-only -> ''
    // so callers hide the button instead of opening a dead wa.me link.
    const intl = waDigits(phone);
    if (!intl) return '';
    return text ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : `https://wa.me/${intl}`;
  }

  // One-tap WhatsApp notify (wa.me prefilled message). The owner still presses
  // send inside WhatsApp, so tracking is labelled "opened", not delivered.
  // Fully automatic sending needs the WhatsApp Business (Meta Cloud) API with
  // an approved template — Phase 2.
  async function notifyWhatsApp(r: PaymentRequest) {
    if (!waDigits(r.phone)) {
      setError(`WhatsApp number for ${r.name} is not in international format — add the country code (e.g. +92…) first. Nothing was sent.`);
      return;
    }
    const text = r.status === 'verified'
      ? `Assalam-o-Alaikum ${r.name}, your AW White Label Hub seller account is verified for ${formatPkr(r.amountPkr)}. Your account is now active. Sign in with ${r.email} to open your dashboard: ${window.location.origin}. Welcome to AW Tech Solutions.`
      : `Assalam-o-Alaikum ${r.name}, we could not verify your payment for AW White Label Hub. Please check your receipt and contact us on WhatsApp so we can help. — AW Tech Solutions`;
    if (!window.open(waLink(r.phone, text), '_blank', 'noopener,noreferrer')) {
      setError('The WhatsApp tab was blocked by the browser popup blocker, so nothing was opened or marked as notified. Allow popups for this site, then tap Send WhatsApp again.');
      return;
    }
    const stamp = localStamp();
    if (realMode) {
      const { error: markError } = await markWhatsAppNotified(r.id);
      if (markError) setError(`WhatsApp opened, but tracking could not be saved: ${markError}`);
      else setRealRequests((prev) => prev.map((x) => (x.id === r.id ? { ...x, whatsappNotifiedAt: stamp } : x)));
    } else {
      onMarkWhatsAppNotified(r.id);
    }
    setRequestMsg(`WhatsApp opened for ${r.name} at ${stamp.slice(11)}. Press send in WhatsApp to deliver the message.`);
  }

  function buildDemoOversight(): OwnerOversight {
    const workspaceSellerId = state.sellers[0]?.id ?? '';
    const demoClients = state.clients.map((c) => ({
      id: c.id,
      sellerId: workspaceSellerId,
      businessName: c.businessName,
      industry: state.agents.find((a) => a.clientId === c.id)?.industry ?? c.type,
      status: 'active',
      createdAt: c.createdAt,
      agentsCount: state.agents.filter((a) => a.clientId === c.id).length,
      leadsCount: state.leads.filter((l) => l.clientId === c.id).length,
      contactName: c.contactName ?? null,
      contactEmail: c.contactEmail ?? null,
      contactPhone: c.contactPhone ?? c.phone,
    }));
    const demoAgents = state.agents.map((a) => ({
      id: a.id,
      sellerId: workspaceSellerId,
      clientId: a.clientId,
      name: a.name,
      agentType: a.agentType,
      status: a.status,
      industry: a.industry,
      createdAt: state.clients.find((c) => c.id === a.clientId)?.createdAt ?? '—',
    }));
    const demoLeads = [...state.leads]
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((l) => ({
        id: l.id,
        sellerId: workspaceSellerId,
        clientId: l.clientId,
        name: l.name,
        phone: l.phone,
        email: l.collectedData?.email ?? null,
        createdAt: l.at,
      }));
    const sellers: OversightSeller[] = [...state.sellers]
      .sort((a, b) => (a.status !== b.status ? (a.status === 'active' ? -1 : 1) : b.joinedAt.localeCompare(a.joinedAt)))
      .map((s) => {
        const isWorkspace = s.id === workspaceSellerId;
        const reqPhone = [...state.paymentRequests]
          .filter((r) => r.email.trim().toLowerCase() === s.email.trim().toLowerCase())
          .sort((a, b) => b.at.localeCompare(a.at))[0]?.phone;
        const activityDates = isWorkspace
          ? [...state.clients.map((c) => c.createdAt), ...state.leads.map((l) => l.at.slice(0, 10))]
          : [];
        return {
          id: s.id,
          name: s.name,
          email: s.email,
          phone: s.phone ?? reqPhone ?? null,
          status: s.status,
          userId: null,
          joinedAt: s.joinedAt,
          paidAt: s.paidAt ?? null,
          expiresAt: s.expiresAt ?? null,
          expiryStatus: expiryStatus(s.expiresAt ?? null),
          clientsCount: isWorkspace ? state.clients.length : s.clientCountDemo,
          agentsCount: isWorkspace ? state.agents.length : 0,
          leadsCount: isWorkspace ? state.leads.length : 0,
          activeAgents: isWorkspace ? state.agents.filter((a) => a.status === 'active').length : 0,
          draftAgents: isWorkspace ? state.agents.filter((a) => a.status === 'draft').length : 0,
          demosCreated: isWorkspace ? state.prospects.filter((pr) => pr.testAgentId).length : 0,
          calls: isWorkspace ? state.agents.reduce((sum, a) => sum + a.callsCount, 0) : 0,
          chats: isWorkspace ? state.agents.reduce((sum, a) => sum + a.chatsCount, 0) : 0,
          lastActivity: activityDates.length ? activityDates.sort()[activityDates.length - 1] ?? null : null,
        };
      });
    return {
      sellers,
      clients: demoClients,
      agents: demoAgents,
      leads: demoLeads,
      subscriptions: [],
      hasSubscriptions: false,
      totals: {
        sellers: state.sellers.length,
        activeSellers: state.sellers.filter((s) => s.status === 'active' && expiryStatus(s.expiresAt ?? null) !== 'expired').length,
        clients: state.clients.length,
        pendingPayments: state.paymentRequests.filter((r) => r.status === 'pending').length,
        expiringSoon: state.sellers.filter((s) => {
          const st = expiryStatus(s.expiresAt ?? null);
          return st === 'expiring-soon' || st === 'expired';
        }).length,
        revenueCollectedPkr: state.paymentRequests.filter((r) => r.status === 'verified' && (r.amountPkr === 0 || r.amountPkr > 5000)).reduce((sum, r) => sum + (r.amountPkr || 0), 0),
      },
    };
  }

  const oversightData: OwnerOversight = realMode
    ? oversight ?? { sellers: [], clients: [], agents: [], leads: [], subscriptions: [], hasSubscriptions: false, totals: { sellers: 0, activeSellers: 0, clients: 0, pendingPayments: 0, expiringSoon: 0, revenueCollectedPkr: 0 } }
    : buildDemoOversight();
  const selectedSeller = oversightData.sellers.find((s) => s.id === selectedSellerId) ?? null;
  const selectedClient = oversightData.clients.find((c) => c.id === selectedClientId) ?? null;

  // Derived at read time: a seller past expires_at is Expired, never
  // counted or labelled Active, whatever the stored status says.
  const derivedActiveSellers = oversightData.sellers.filter(
    (s) => s.status === 'active' && s.expiryStatus !== 'expired',
  ).length;
  // Owner list search: filter a copy for display only — the stored
  // order (and CSV export) is never mutated by searching.
  const visibleSellers = oversightData.sellers.filter((s) =>
    matchesListSearch(sellerSearch, [s.name, s.email, s.phone]));
  const visibleRequests = requests.filter((r) =>
    matchesListSearch(requestSearch, [r.name, r.email, r.phone]));
  const effectiveFee = effectiveYearlyFee(state.settings);
  const methodsSet = [
    state.settings.iban ? 'Bank' : null,
    state.settings.jazzcash ? 'JazzCash' : null,
    state.settings.easypaisa ? 'Easypaisa' : null,
  ].filter(Boolean);

  return (
    <div className="dash">
      <header className="dash-head">
        <div className="brand-row">
          <img src="/logo.svg" alt="logo" className="logo" />
          <div>
            <strong>Owner Dashboard</strong>
            <div className="small light">{PLATFORM_NAME} · Platform Owner — Wasif</div>
          </div>
        </div>
        <div className="row-actions">
          <button className="btn light-btn" onClick={onBack}>Back to landing page</button>
          <button className="btn light-btn" onClick={onSignOut ?? onBack}>Sign out</button>
        </div>
      </header>

      <nav className="owner-tabs" role="tablist" aria-label="Owner dashboard sections">
        <button type="button" role="tab" aria-selected={activeTab === 'requests'} className={activeTab === 'requests' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('requests')}>
          Payment Requests{pendingCount > 0 && <span className="owner-tab-badge">{pendingCount}</span>}
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'withdrawals'} className={activeTab === 'withdrawals' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('withdrawals')}>Withdrawals</button>
        <button type="button" role="tab" aria-selected={activeTab === 'sellers'} className={activeTab === 'sellers' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('sellers')}>Sellers</button>
        <button type="button" role="tab" aria-selected={activeTab === 'leads'} className={activeTab === 'leads' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('leads')}>Platform Leads</button>
        <button type="button" role="tab" aria-selected={activeTab === 'promos'} className={activeTab === 'promos' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('promos')}>Promo Codes</button>
        <button type="button" role="tab" aria-selected={activeTab === 'announcements'} className={activeTab === 'announcements' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('announcements')}>Announcements</button>
        <button type="button" role="tab" aria-selected={activeTab === 'settings'} className={activeTab === 'settings' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('settings')}>Settings</button>
        <button type="button" role="tab" aria-selected={activeTab === 'audit'} className={activeTab === 'audit' ? 'owner-tab active' : 'owner-tab'} onClick={() => setActiveTab('audit')}>Audit Log</button>
      </nav>

      {error && <p className="err feedback-banner" role="alert">{error}</p>}

      {activeTab === 'withdrawals' && <OwnerWithdrawQueue sampleMode={!realMode} />}

      {activeTab === 'announcements' && (
      <div className="card wide">
        <h2>Announcement to all sellers</h2>
        <p className="muted">One message for every seller — a fee change, maintenance, anything all sellers must see. It appears as a banner at the top of each seller dashboard until it expires or you deactivate it. This is in-app only: no email or WhatsApp message is sent.</p>
        <div className="form-grid">
          <label>Title (max {ANNOUNCEMENT_TITLE_MAX} characters)
            <input value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} maxLength={ANNOUNCEMENT_TITLE_MAX} placeholder="e.g. Scheduled maintenance this Sunday" />
          </label>
          <label>Show until (optional — blank means no expiry)
            <input type="date" value={annExpiry} onChange={(e) => setAnnExpiry(e.target.value)} />
          </label>
        </div>
        <label className="announcement-body-label">Message (max {ANNOUNCEMENT_BODY_MAX} characters)
          <textarea value={annBody} onChange={(e) => setAnnBody(e.target.value)} maxLength={ANNOUNCEMENT_BODY_MAX} rows={4} placeholder="Write the announcement exactly as sellers should read it." />
        </label>
        <div className="cta-row">
          <button className="btn primary" onClick={() => void runGuarded(submitAnnouncement)} disabled={busy}>{busy ? 'Please wait…' : 'Publish announcement'}</button>
        </div>
        {annError && <p className="err feedback-banner" role="alert">{annError}</p>}
        {annMsg && <p className="ok feedback-banner" role="status">{annMsg}</p>}

        <h3>Sent announcements</h3>
        {!annLoaded ? (
          <p className="muted">Loading announcements…</p>
        ) : announcements.length === 0 ? (
          <p className="muted">No announcements yet. Published announcements stay listed here as the record of what was sent, even after they expire or are deactivated.</p>
        ) : (
          <ul className="list">
            {announcements.map((a) => {
              const st = announcementState(a);
              return (
                <li key={a.id} className="client-row">
                  <div className="client-main">
                    <strong>{a.title}</strong>{' '}
                    <span className="tag">{st === 'active' ? 'Showing now' : st === 'expired' ? 'Expired' : 'Deactivated'}</span>
                    <div className="small announcement-text">{a.body}</div>
                    <div className="muted small">
                      Published {a.createdAt.slice(0, 10)}
                      {a.expiresAt ? ` · shows until ${a.expiresAt.slice(0, 10)}` : ' · no expiry'}
                    </div>
                  </div>
                  <div className="row-actions">
                    <button className="btn small" onClick={() => void runGuarded(() => toggleAnnouncement(a))} disabled={busy}>
                      {a.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="muted small">
          {realMode
            ? 'Publishing and deactivating are written to the Audit Log tab. A seller can dismiss the banner for themselves; it stays published for everyone else.'
            : 'Demo mode: announcements are stored in this browser only, and the seller dashboard in this same browser shows the banner.'}
        </p>
      </div>
      )}

      {activeTab === 'settings' && (
      <div className="card wide">
        <h2>Platform Settings</h2>
        <p className="muted">Set the yearly fee sellers pay, in Pakistani rupees (fallback Rs 69,900/year until you save a PKR fee here). Sellers pay by bank transfer to your IBAN and upload the payment screenshot; accounts activate only after you verify. The landing, pricing and checkout pages always show the values set here.</p>
        <div className="form-grid">
          <label>Yearly platform fee (PKR Rs)
            <input type="number" min={MIN_YEARLY_FEE_PKR} max={MAX_YEARLY_FEE_PKR} step="1" value={fee} onChange={(e) => setFee(e.target.value)} />
          </label>
          <label>Founding / discount fee (PKR Rs, leave blank for no discount)
            <input type="number" min={MIN_YEARLY_FEE_PKR} max={MAX_YEARLY_FEE_PKR} step="1" value={foundingFee} onChange={(e) => setFoundingFee(e.target.value)} placeholder="e.g. 49900" />
          </label>
          <label>Founding offer label
            <input value={foundingLabel} onChange={(e) => setFoundingLabel(e.target.value)} maxLength={FOUNDING_LABEL_MAX} />
          </label>
          <label>Phone number price ($/month)
            <input type="number" min="0" step="0.5" value={phonePrice} onChange={(e) => setPhonePrice(e.target.value)} />
          </label>
          <label>Custom domain price ($/month)
            <input type="number" min="0" step="0.5" value={domainPrice} onChange={(e) => setDomainPrice(e.target.value)} />
          </label>
          <label>Affiliate commission (% of verified fee, 0 = none)
            <input type="number" min="0" max="100" step="1" value={affiliatePercent} onChange={(e) => setAffiliatePercent(e.target.value)} />
          </label>
          <label>USD/PKR rate for Safepay links (Rs per $1, blank = Setup pending)
            <input type="number" min={MIN_USD_PKR_RATE} max={MAX_USD_PKR_RATE} step="0.01" value={usdPkrRate} onChange={(e) => setUsdPkrRate(e.target.value)} placeholder="e.g. 280" />
          </label>
        </div>
        <p className="muted small">Seller Safepay links are priced in USD for US/UK clients; Safepay charges the PKR equivalent at this rate, locked on each link when created. Changing the rate affects new links only — existing links and wallet credits keep their snapshot. Leave blank and Safepay USD link creation stays Setup pending. No live FX is fetched.</p>
        <p className="muted small">When a referred seller payment is verified, the referrer&apos;s commission is recorded as paid at this rate. Changing the rate affects future verifications only.</p>

        <h3>Landing page copy</h3>
        <p className="muted">Optional, saved with your settings. Note: the public landing page does not display these fields yet, so editing them changes nothing visitors see today.</p>
        <div className="form-grid">
          <label>Landing headline
            <input value={landingHeadline} onChange={(e) => setLandingHeadline(e.target.value)} maxLength={LANDING_HEADLINE_MAX} placeholder="e.g. Sell AI agents under your own brand" />
          </label>
        </div>
        <label>Landing features (one per line)
          <textarea value={landingFeatures} onChange={(e) => setLandingFeatures(e.target.value)} maxLength={LANDING_FEATURES_MAX} rows={4} placeholder={'White-label dashboard\nAI calling agents\nWebsite chatbots'} />
        </label>
        <label>Landing FAQ (one question/answer per line)
          <textarea value={landingFaq} onChange={(e) => setLandingFaq(e.target.value)} maxLength={LANDING_FAQ_MAX} rows={4} placeholder="Q: How do I start? A: Take a yearly account and add your first client." />
        </label>

        <h3>Checkout payment details</h3>
        <p className="muted">Shown to sellers on checkout Step 2, bank transfer (PKR) first with copy buttons for bank name, account title and IBAN. The seller transfers the PKR fee, uploads the payment screenshot below, and the account activates only after you verify it here. JazzCash/Easypaisa can stay as extra PKR options. A method with empty details is hidden on checkout — enter your real IBAN/account title before selling.</p>
        <div className="form-grid">
          <label>Bank name
            <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Meezan Bank / HBL" />
          </label>
          <label>Account title
            <input value={accountTitle} onChange={(e) => setAccountTitle(e.target.value)} placeholder="e.g. AW Tech Solutions" />
          </label>
          <label>IBAN
            <input value={iban} onChange={(e) => setIban(e.target.value)} placeholder="PK00 XXXX 0000 0000 0000 0000" />
          </label>
          <label>JazzCash number (Pakistan, optional)
            <input value={jazzcashNum} onChange={(e) => setJazzcashNum(e.target.value)} placeholder="0300 1234567" />
          </label>
          <label>Easypaisa number (Pakistan, optional)
            <input value={easypaisaNum} onChange={(e) => setEasypaisaNum(e.target.value)} placeholder="0300 1234567" />
          </label>
          <label>Support email (optional)
            <input value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} type="email" placeholder="Leave blank to hide" />
          </label>
        </div>
        <p className="muted small">Support email is shown in the pricing footer and on checkout only when set. It never defaults to your login email.</p>

        <p className="muted">
          Currently live: <strong>{formatPkr(effectiveFee)}/year</strong>
          {sanePkrFee(state.settings.foundingFeePkr) !== null && <> ({state.settings.foundingLabel}, standard fee {formatPkr(sanePkrFee(state.settings.yearlyFeePkr) ?? effectiveFee)})</>}
          {' '}· Phone ${effectivePhonePriceUsd(state.settings)}/month · Domain ${effectiveDomainPriceUsd(state.settings)}/month
          {' '}· Checkout methods: {methodsSet.length ? methodsSet.join(', ') : 'none set yet'}
        </p>
        <OwnerPhoneRatesEditor realMode={Boolean(realMode)} />
        <button className="btn primary" onClick={() => void runGuarded(save)} disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        {msg && <p className="ok feedback-banner" role="status">{msg}</p>}
        <p className="muted small">
          {realMode
            ? 'Settings are saved to the platform_settings table. Pricing and checkout read the same row.'
            : 'In the demo, settings are saved in this browser. Once Supabase is connected, they will load from the platform_settings table.'}
        </p>
      </div>

      )}

      {activeTab === 'audit' && (
      <div className="card wide">
        <h2>Audit Log</h2>
        <p className="muted">Every owner money/status action, with who did it and when. {realMode ? 'Written server-side (owner_audit_log) — a seller token cannot write here.' : 'Demo mode: kept in this browser.'} The log never contains API keys, passwords or receipt contents.</p>
        {auditEntries.length > 100 && (
          <p className="muted small">Showing the latest 100 of {auditEntries.length} loaded actions{realMode ? ' (the server log keeps the full history)' : ''}.</p>
        )}
        {auditEntries.length === 0 ? (
          <p className="muted">No owner actions recorded yet.</p>
        ) : (
          <ul className="list">
            {auditEntries.slice(0, 100).map((e) => (
              <li key={e.id} className="client-row">
                <div className="client-main">
                  <strong>{auditActionLabel(e.action)}</strong>{' '}
                  <span className="tag">{e.targetType}</span>
                  <div className="muted small">{e.detail || e.targetId}</div>
                  <div className="muted small">{e.at.slice(0, 16).replace('T', ' ')} · {auditActorLabel(e.actor)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      )}

      {activeTab === 'promos' && (
      <div className="card wide">
        <h2>Promo Codes</h2>
        <p className="muted">Discount codes sellers can apply on checkout. Changes apply immediately — checkout checks the live list every time a code is applied and again at submit.</p>
        <div className="form-grid">
          <label>Promo code
            <input
              value={promoCodeInput}
              onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
              placeholder="e.g. AW-XXXXXX"
              autoComplete="off"
            />
          </label>
          <label>Discount percent (1–100)
            <input type="number" min="1" max="100" step="1" value={promoPercentInput} onChange={(e) => setPromoPercentInput(e.target.value)} />
          </label>
          <label>Expiry date (optional)
            <input type="date" value={promoExpiryInput} onChange={(e) => setPromoExpiryInput(e.target.value)} />
          </label>
          <label>Max uses (optional, blank = unlimited)
            <input type="number" min="1" step="1" value={promoMaxUsesInput} onChange={(e) => setPromoMaxUsesInput(e.target.value)} placeholder="Unlimited" />
          </label>
        </div>
        <div className="cta-row">
          <button className="btn" onClick={() => setPromoCodeInput(generatePromoCode())}>Generate code</button>
          <button className="btn primary" onClick={() => void runGuarded(submitPromo)} disabled={busy}>{busy ? 'Please wait…' : 'Add promo code'}</button>
        </div>
        {promoError && <p className="err feedback-banner" role="alert">{promoError}</p>}
        {promoMsg && <p className="ok feedback-banner" role="status">{promoMsg}</p>}
        {realMode && loading ? (
          <p className="muted">Loading promo codes…</p>
        ) : promos.length === 0 ? (
          <p className="muted">No promo codes yet. Generate or type a code above to create your first one.</p>
        ) : (
          <ul className="list">
            {promos.map((p) => {
              const editValue = percentEdits[p.id] ?? String(p.percentOff);
              const percentChanged = editValue.trim() !== String(p.percentOff);
              return (
                <li key={p.id} className="client-row">
                  <div className="client-main">
                    <strong>{p.code}</strong> {p.demo && <span className="tag">Demo</span>}{' '}
                    <span className="tag">{p.active ? 'Active' : 'Inactive'}</span>
                    <div className="muted small">Times used: {p.usedCount ?? usageFor(p.code)}{p.maxUses != null ? ` / ${p.maxUses}` : ''} · Created {p.createdAt}{p.expiresAt ? ` · Expires ${p.expiresAt.slice(0, 10)}` : ''}</div>
                    <div className="promo-edit-row">
                      <label className="promo-percent-label">Discount %
                        <input
                          type="number"
                          min="1"
                          max="100"
                          step="1"
                          value={editValue}
                          onChange={(e) => setPercentEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          aria-label={`Discount percent for ${p.code}`}
                        />
                      </label>
                      <button className="btn small primary" onClick={() => void runGuarded(() => savePromoPercent(p))} disabled={!percentChanged || busy}>Save %</button>
                    </div>
                  </div>
                  <div className="row-actions">
                    <button className="btn small" onClick={() => void runGuarded(() => togglePromo(p))} disabled={busy}>{p.active ? 'Deactivate' : 'Activate'}</button>
                    <button className="btn small" onClick={() => void runGuarded(() => removePromo(p))} disabled={busy}>Delete</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      )}

      {activeTab === 'leads' && (
      <div className="card wide">
        <h2>Platform Leads ({realMode ? realLeads.length : state.platformLeads.length})</h2>
        <p className="muted">Visitors who left their name and WhatsApp number with the landing page demo agent.</p>
        {realMode ? (
          loading ? (
            <p className="muted">Loading leads…</p>
          ) : realLeads.length === 0 ? (
            <p className="muted">No platform leads yet. When a visitor leaves their name and number with the landing page demo agent, the lead will appear here.</p>
          ) : (
            <ul className="list">
              {realLeads.map((l) => (
                <li key={l.id} className="client-row">
                  <div className="client-main">
                    <strong>{l.name}</strong>
                    <div className="muted small">{l.phone}{l.note?.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) ? ` · ${l.note.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0]}` : ''} · {l.created_at.slice(0, 16).replace('T', ' ')}</div>
                    {l.note && <div className="small">{l.note}</div>}
                  </div>
                  <div className="row-actions">
                    {waDigits(l.phone) && <a className="btn small primary" href={waLink(l.phone)} target="_blank" rel="noreferrer">Message on WhatsApp</a>}
                    {l.note?.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) && <a className="btn small" href={`mailto:${l.note.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0]}`}>Email</a>}
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : state.platformLeads.length === 0 ? (
          <p className="muted">No platform leads yet. Submit a name and number through the demo agent on the landing page and the lead will appear here.</p>
        ) : (
          <ul className="list">
            {state.platformLeads.map((l) => (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> {l.demo && <span className="tag">Demo</span>}
                  <div className="muted small">{l.phone}{l.interest.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) ? ` · ${l.interest.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0]}` : ''} · {l.at}</div>
                  <div className="small">{l.interest}</div>
                </div>
                <div className="row-actions">
                  {waDigits(l.phone) && <a className="btn small primary" href={waLink(l.phone)} target="_blank" rel="noreferrer">Message on WhatsApp</a>}
                  {l.interest.match(/[^\s@]+@[^\s@]+\.[^\s@]+/) && <a className="btn small" href={`mailto:${l.interest.match(/[^\s@]+@[^\s@]+\.[^\s@]+/)?.[0]}`}>Email</a>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      )}

      {activeTab === 'sellers' && (
      <div className="card wide">
        <h2>Sellers</h2>
        <p className="owner-summary-line">
          {oversightData.totals.sellers} sellers · {derivedActiveSellers} active · {oversightData.totals.clients} clients · {oversightData.totals.pendingPayments} pending payments · {oversightData.totals.expiringSoon} expiring soon / expired · {formatPkr(oversightData.totals.revenueCollectedPkr)} collected (PKR seller fees)
        </p>
        {!realMode && sellerMsg && <p className="ok feedback-banner" role="status">{sellerMsg}</p>}
        <div className="cta-row">
          <button type="button" className="btn small" disabled={(realMode && loading) || oversightData.sellers.length === 0} title={realMode && loading ? 'Wait for sellers to load before exporting' : oversightData.sellers.length === 0 ? 'No sellers to export yet' : undefined} onClick={() => downloadCsv('aw-sellers.csv', [['Name', 'Email', 'Phone', 'Status', 'Joined', 'Expires', 'Clients', 'Agents', 'Calls', 'Chats'], ...oversightData.sellers.map((s) => [s.name, s.email, s.phone ?? '', sellerDisplayStatus(s.status, s.expiresAt ?? null), s.joinedAt, s.expiresAt ?? '', s.clientsCount, s.agentsCount, s.calls, s.chats])])}>Export sellers CSV</button>
          <button type="button" className="btn small" disabled={(realMode && loading) || oversightData.clients.length === 0} title={realMode && loading ? 'Wait for clients to load before exporting' : oversightData.clients.length === 0 ? 'No clients to export yet' : undefined} onClick={() => downloadCsv('aw-clients.csv', [['Business', 'Industry', 'Status', 'Joined', 'Contact name', 'Contact email', 'Contact phone'], ...oversightData.clients.map((c) => [c.businessName, c.industry, c.status, c.createdAt, c.contactName ?? '', c.contactEmail ?? '', c.contactPhone ?? ''])])}>Export clients CSV</button>
        </div>

        {selectedClient && selectedSeller ? (
          <div>
            <button className="btn small" onClick={() => setSelectedClientId(null)}>← Back to seller</button>
            <h3 className="owner-detail-title">{selectedClient.businessName}</h3>
            <p className="muted">
              {selectedClient.industry} · Status: {selectedClient.status} · Joined {selectedClient.createdAt} · Seller: {selectedSeller.name}
            </p>
            <p className="muted small">Read-only owner view. Client data is managed by the seller.</p>

            <h3>Contact</h3>
            {selectedClient.contactName || selectedClient.contactEmail || selectedClient.contactPhone ? (
              <div className="owner-contact">
                {selectedClient.contactName && <p><strong>{selectedClient.contactName}</strong></p>}
                {selectedClient.contactPhone && <p className="muted">{selectedClient.contactPhone}</p>}
                {selectedClient.contactEmail && <p className="muted">{selectedClient.contactEmail}</p>}
                <div className="cta-row">
                  {selectedClient.contactPhone && waDigits(selectedClient.contactPhone) && <a className="btn small primary" href={waLink(selectedClient.contactPhone)} target="_blank" rel="noreferrer">WhatsApp</a>}
                  {selectedClient.contactEmail && <a className="btn small" href={`mailto:${selectedClient.contactEmail}`}>Email</a>}
                </div>
              </div>
            ) : (
              <p className="muted">No contact details recorded.</p>
            )}

            <h3>Subscription</h3>
            {(() => {
              const subs = oversightData.subscriptions
                .filter((s) => s.clientId === selectedClient.id)
                .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
              if (!subs.length) return <p className="muted">No subscription recorded.</p>;
              const latest = subs[0];
              return (
                <p>
                  Status: <strong>{subscriptionStatusLabel(latest.status, latest.periodEnd)}</strong> · {latest.amountPkr === 0 || latest.amountPkr > 5000 ? formatPkr(latest.amountPkr) : 'legacy amount — check record'} · Period ends {latest.periodEnd}
                </p>
              );
            })()}

            <h3>Agents ({oversightData.agents.filter((a) => a.clientId === selectedClient.id).length})</h3>
            {oversightData.agents.filter((a) => a.clientId === selectedClient.id).length === 0 ? (
              <p className="muted">No agents for this client yet.</p>
            ) : (
              <ul className="list">
                {oversightData.agents.filter((a) => a.clientId === selectedClient.id).map((a) => (
                  <li key={a.id} className="client-row">
                    <div className="client-main">
                      <strong>{a.name}</strong> <span className="tag">{a.status}</span>
                      <div className="muted small">{a.agentType} · {a.industry}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3>Recent leads</h3>
            {oversightData.leads.filter((l) => l.clientId === selectedClient.id).length === 0 ? (
              <p className="muted">No leads captured for this client yet.</p>
            ) : (
              <ul className="list">
                {oversightData.leads.filter((l) => l.clientId === selectedClient.id).slice(0, 10).map((l) => (
                  <li key={l.id} className="client-row">
                    <div className="client-main">
                      <strong>{l.name}</strong>
                      <div className="muted small">{l.phone}{l.email ? ` · ${l.email}` : ''} · {l.createdAt}</div>
                    </div>
                    <div className="row-actions">
                      {waDigits(l.phone) && <a className="btn small" href={waLink(l.phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
                      {l.email && <a className="btn small" href={`mailto:${l.email}`}>Email</a>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : selectedSeller ? (
          <div>
            <button className="btn small" onClick={() => { setSelectedSellerId(null); setSelectedClientId(null); }}>← Back to sellers</button>
            <h3 className="owner-detail-title">{selectedSeller.name}</h3>
            <p className="muted">
              {selectedSeller.email}
              {selectedSeller.phone ? ` · ${selectedSeller.phone}` : ''}
              {' '}· Status: {sellerDisplayStatus(selectedSeller.status, selectedSeller.expiresAt ?? null)} · Joined {selectedSeller.joinedAt}
              {selectedSeller.lastActivity ? ` · Last activity ${selectedSeller.lastActivity}` : ''}
              {realMode && !selectedSeller.userId ? ' · Not signed up yet' : ''}
            </p>
            <p className="muted">
              Yearly access: Paid {selectedSeller.paidAt ? selectedSeller.paidAt.slice(0, 10) : '—'} · Expires <strong>{selectedSeller.expiresAt ? selectedSeller.expiresAt.slice(0, 10) : '—'}</strong>
              {' '}· {expiryLabel(selectedSeller.expiresAt ?? null)}
              {selectedSeller.expiryStatus === 'expired' && (selectedSeller.status === 'active' ? ' — sign-in is blocked until renewed.' : ' — suspended and expired; renewing alone does not restore access.')}
            </p>
            <div className="cta-row">
              {selectedSeller.phone && waDigits(selectedSeller.phone) && <a className="btn small primary" href={waLink(selectedSeller.phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
              <a className="btn small" href={`mailto:${selectedSeller.email}`}>Email</a>
              <button className="btn small" onClick={() => void runGuarded(() => renewSeller(selectedSeller))} disabled={busy}>
                {busy ? 'Please wait…' : 'Renew 1 year'}
              </button>
              <button className="btn small" onClick={() => void runGuarded(() => toggleSellerById(selectedSeller))} disabled={busy}>
                {selectedSeller.status === 'active' ? 'Suspend seller' : 'Activate seller'}
              </button>
            </div>
            {sellerMsg && <p className="ok feedback-banner" role="status">{sellerMsg}</p>}
            {(() => {
              const platformSubs = oversightData.subscriptions
                .filter((sub) => sub.sellerId === selectedSeller.id && sub.kind === 'seller_platform')
                .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
              if (!platformSubs.length) {
                return realMode ? <p className="muted small">No platform subscription record for this seller yet — one is recorded when a yearly payment request is verified. Manual Add seller / Renew grants access without a payment, so no amount is recorded for those.</p> : null;
              }
              const latest = platformSubs[0];
              return (
                <p className="muted">
                  Platform subscription: <strong>{subscriptionStatusLabel(latest.status, latest.periodEnd)}</strong> · {latest.amountPkr === 0 || latest.amountPkr > 5000 ? formatPkr(latest.amountPkr) : 'legacy amount — check record'} · Period ends {latest.periodEnd}
                </p>
              );
            })()}

            <div className="owner-count-row">
              <div className="owner-count-card"><span>Clients</span><strong>{selectedSeller.clientsCount}</strong></div>
              {oversightData.hasSubscriptions && (
                <div className="owner-count-card">
                  <span>Active clients</span>
                  <strong>{new Set(oversightData.subscriptions.filter((s) => isSubscriptionLive(s.status, s.periodEnd) && oversightData.clients.some((c) => c.sellerId === selectedSeller.id && c.id === s.clientId)).map((s) => s.clientId)).size}</strong>
                </div>
              )}
              <div className="owner-count-card"><span>Agents</span><strong>{selectedSeller.agentsCount}</strong><small>{selectedSeller.activeAgents} active · {selectedSeller.draftAgents} draft</small></div>
              <div className="owner-count-card"><span>Demos created</span><strong>{selectedSeller.demosCreated}</strong></div>
              <div className="owner-count-card"><span>Leads captured</span><strong>{selectedSeller.leadsCount}</strong></div>
              <div className="owner-count-card"><span>Calls / Chats</span><strong>{selectedSeller.calls} / {selectedSeller.chats}</strong><small>Real telephony feeds these once provider keys are connected (Setup pending)</small></div>
            </div>
            {!oversightData.hasSubscriptions && <p className="muted small">No subscriptions recorded yet, so active-client counts are not shown.</p>}

            <h3>Clients ({oversightData.clients.filter((c) => c.sellerId === selectedSeller.id).length})</h3>
            {oversightData.clients.filter((c) => c.sellerId === selectedSeller.id).length === 0 ? (
              <p className="muted">No clients for this seller yet{!realMode ? ' in the demo workspace' : ''}.</p>
            ) : (
              <ul className="list">
                {oversightData.clients.filter((c) => c.sellerId === selectedSeller.id).map((c) => (
                  <li key={c.id} className="client-row">
                    <div className="client-main">
                      <button type="button" className="owner-name-link" onClick={() => setSelectedClientId(c.id)}>{c.businessName}</button>{' '}
                      <span className="tag">{c.status}</span>
                      <div className="muted small">{c.industry} · Joined {c.createdAt} · {c.agentsCount} agents · {c.leadsCount} leads</div>
                    </div>
                    <button className="btn small" onClick={() => setSelectedClientId(c.id)}>View</button>
                  </li>
                ))}
              </ul>
            )}

            <h3>Agents ({oversightData.agents.filter((a) => a.sellerId === selectedSeller.id).length})</h3>
            {oversightData.agents.filter((a) => a.sellerId === selectedSeller.id).length === 0 ? (
              <p className="muted">No agents for this seller yet.</p>
            ) : (
              <ul className="list">
                {oversightData.agents.filter((a) => a.sellerId === selectedSeller.id).map((a) => (
                  <li key={a.id} className="client-row">
                    <div className="client-main">
                      <strong>{a.name}</strong> <span className="tag">{a.status}</span>
                      <div className="muted small">{a.agentType} · {a.industry} · {oversightData.clients.find((c) => c.id === a.clientId)?.businessName ?? 'Client'}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3>Recent leads</h3>
            {oversightData.leads.filter((l) => l.sellerId === selectedSeller.id).length === 0 ? (
              <p className="muted">No leads captured for this seller yet.</p>
            ) : (
              <ul className="list">
                {oversightData.leads.filter((l) => l.sellerId === selectedSeller.id).slice(0, 10).map((l) => (
                  <li key={l.id} className="client-row">
                    <div className="client-main">
                      <strong>{l.name}</strong>
                      <div className="muted small">{l.phone}{l.email ? ` · ${l.email}` : ''} · {l.createdAt}</div>
                    </div>
                    <div className="row-actions">
                      {waDigits(l.phone) && <a className="btn small" href={waLink(l.phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
                      {l.email && <a className="btn small" href={`mailto:${l.email}`}>Email</a>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">Owner oversight is read-only here. The only owner action is Suspend / Activate above. Seller API keys are never shown in owner views.</p>
          </div>
        ) : (
          <>
            {oversightData.sellers.some((s) => s.expiryStatus === 'expiring-soon' || s.expiryStatus === 'expired') && (
              <>
                <h3>Expiring soon — renew before access stops</h3>
                <ul className="list">
                  {oversightData.sellers.filter((s) => s.expiryStatus === 'expiring-soon' || s.expiryStatus === 'expired').map((s) => (
                    <li key={s.id} className="client-row">
                      <div className="client-main">
                        <button type="button" className="owner-name-link" onClick={() => { setSelectedSellerId(s.id); setSelectedClientId(null); }}>{s.name}</button>{' '}
                        <span className="tag">{s.expiryStatus === 'expired' ? 'Expired' : 'Expiring soon'}</span>
                        {s.status !== 'active' && <span className="tag">Suspended</span>}
                        <div className="muted small">{s.email} · {expiryLabel(s.expiresAt ?? null)}</div>
                      </div>
                      <div className="row-actions">
                        <button className="btn small" onClick={() => void runGuarded(() => renewSeller(s))} disabled={busy}>Renew 1 year</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {realMode && (
              <>
                <p className="muted">Add a seller by name and email. They create their own account with that email, and the dashboard opens on first sign-in.</p>
                <div className="form-grid">
                  <label>Seller name
                    <input value={newSellerName} onChange={(e) => setNewSellerName(e.target.value)} placeholder="e.g. Lahore Digital Agency" />
                  </label>
                  <label>Seller email
                    <input value={newSellerEmail} onChange={(e) => setNewSellerEmail(e.target.value)} type="email" placeholder="seller@example.com" />
                  </label>
                </div>
                <button className="btn primary" onClick={() => void runGuarded(submitSeller)} disabled={busy}>{busy ? 'Please wait…' : 'Add seller'}</button>
                {sellerError && <p className="err feedback-banner" role="alert">{sellerError}</p>}
                {sellerMsg && <p className="ok feedback-banner" role="status">{sellerMsg}</p>}
              </>
            )}
            {oversightData.sellers.length > 0 && (
              <>
                <input
                  value={sellerSearch}
                  onChange={(e) => setSellerSearch(e.target.value)}
                  placeholder="Search sellers by name, email or phone..."
                  aria-label="Search sellers"
                  style={{ marginTop: 12 }}
                />
                {sellerSearch.trim() && (
                  <p className="muted small">Showing {visibleSellers.length} of {oversightData.sellers.length} sellers</p>
                )}
              </>
            )}
            {realMode && loading ? (
              <p className="muted">Loading sellers…</p>
            ) : oversightData.sellers.length === 0 ? (
              <p className="muted">No sellers yet.{realMode ? ' Add the first seller above, or verify a payment request.' : ''}</p>
            ) : visibleSellers.length === 0 ? (
              <p className="muted">
                No sellers match this search.{' '}
                <button className="btn small" type="button" onClick={() => setSellerSearch('')}>Clear search</button>
              </p>
            ) : (
              <ul className="list">
                {visibleSellers.map((s) => (
                  <li key={s.id} className="client-row">
                    <div className="client-main">
                      <button type="button" className="owner-name-link" onClick={() => { setSelectedSellerId(s.id); setSelectedClientId(null); }}>{s.name}</button>{' '}
                      {!realMode && state.sellers.find((x) => x.id === s.id)?.demo && <span className="tag">Demo</span>}{' '}
                      <span className="tag">{sellerDisplayStatus(s.status, s.expiresAt ?? null)}</span>
                      {s.status !== 'active' && s.expiryStatus === 'expired' && <span className="tag">Expired</span>}
                      {realMode && !s.userId && <span className="tag">Not signed up yet</span>}
                      <div className="muted">{s.email}{s.phone ? ` · ${s.phone}` : ''} · joined {s.joinedAt}</div>
                      <div className="muted small">{s.clientsCount} clients · {s.agentsCount} agents · {s.leadsCount} leads · {expiryLabel(s.expiresAt ?? null)}</div>
                    </div>
                    <div className="row-actions">
                      <button className="btn small" onClick={() => { setSelectedSellerId(s.id); setSelectedClientId(null); }}>View</button>
                      <button className="btn small" onClick={() => void runGuarded(() => toggleSellerById(s))} disabled={busy}>
                        {s.status === 'active' ? 'Suspend' : 'Activate'}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">
              {realMode
                ? 'Suspending a seller blocks their dashboard sign-in and pauses their public test links and client portals until they are activated again. An expired seller is blocked the same way until renewed. Click a seller name for full oversight detail.'
                : 'Demo mode: counts come from the demo store in this browser. Click a seller name for detail.'}
            </p>
          </>
        )}
      </div>
      )}

      {activeTab === 'requests' && (
      <div className="card wide">
        <h2>Payment Requests ({pendingCount} pending)</h2>
        <p className="muted">Checkout payments waiting for verification. Verify creates the seller account; the seller then signs up or signs in with the same email to claim it.</p>
        <div className="cta-row">
          <button type="button" className="btn small" disabled={(realMode && loading) || requests.length === 0} title={realMode && loading ? 'Wait for payment requests to load before exporting' : requests.length === 0 ? 'No payment requests to export yet' : undefined} onClick={() => downloadCsv('aw-payment-requests.csv', [['Name', 'Email', 'Phone', 'Amount PKR', 'Method', 'Status', 'Promo', 'At'], ...requests.map((r) => [r.name, r.email, r.phone, r.amountPkr, METHOD_LABELS[r.method], r.status, r.promoCode ?? '', r.at])])}>Export payment requests CSV</button>
        </div>
        {requestMsg && <p className="ok feedback-banner" role="status">{requestMsg}</p>}
        {requests.length > 0 && (
          <>
            <input
              value={requestSearch}
              onChange={(e) => setRequestSearch(e.target.value)}
              placeholder="Search payment requests by name, email or phone..."
              aria-label="Search payment requests"
              style={{ marginTop: 12 }}
            />
            {requestSearch.trim() && (
              <p className="muted small">Showing {visibleRequests.length} of {requests.length} payment requests</p>
            )}
          </>
        )}
        {realMode && loading ? (
          <p className="muted">Loading payment requests…</p>
        ) : requests.length === 0 ? (
          <p className="muted">No payment requests yet. When a seller completes checkout, their request will appear here for verification.</p>
        ) : visibleRequests.length === 0 ? (
          <p className="muted">
            No payment requests match this search.{' '}
            <button className="btn small" type="button" onClick={() => setRequestSearch('')}>Clear search</button>
          </p>
        ) : (
          <ul className="list">
            {visibleRequests.map((r) => (
              <li key={r.id} className="client-row">
                <div className="client-main">
                  <strong>{r.name}</strong> {r.demo && <span className="tag">Demo</span>}{' '}
                  <span className="tag">{r.status === 'pending' ? 'Pending' : r.status === 'verified' ? 'Verified' : 'Rejected'}</span>
                  <div className="muted small">
                    {r.email} · {r.phone} · {r.at}
                  </div>
                  <div className="small">
                    {!isLegacyAmountPkr(r.amountPkr) ? formatPkr(r.amountPkr) : 'Legacy USD-era amount — do not verify as PKR; ask seller to re-submit at the PKR fee'} · {METHOD_LABELS[r.method]}
                    {r.promoCode ? ` · Promo ${r.promoCode}${r.discountPercent !== null ? ` (−${r.discountPercent}%)` : ''}` : ''}
                    {r.referrerSellerId ? ` · Referred by seller ${r.referrerSellerId.slice(0, 8)}…` : ''}
                  </div>
                  {r.status === 'rejected' && r.note && <div className="small">Rejection note: {r.note}</div>}
                  {r.whatsappNotifiedAt && <div className="small">WhatsApp opened {r.whatsappNotifiedAt}</div>}
                </div>
                <div className="row-actions">
                  <button className="btn small" onClick={() => void runGuarded(() => viewReceipt(r))}>View receipt</button>
                  {r.status === 'pending' && (
                    <>
                      <button className="btn small primary" onClick={() => void runGuarded(() => verifyRequest(r))} disabled={busy}>Verify</button>
                      <button className="btn small" onClick={() => void runGuarded(() => rejectRequest(r))} disabled={busy}>Reject</button>
                    </>
                  )}
                  {r.status === 'pending' ? (
                    waDigits(r.phone) ? <a className="btn small" href={waLink(r.phone, `Assalam-o-Alaikum ${r.name}, we received your AW White Label Hub payment request${isLegacyAmountPkr(r.amountPkr) ? '' : ` (${formatPkr(r.amountPkr)})`}. It is pending owner verification — your account activates only after the payment is verified. We will message you here once it is done. — AW Tech Solutions`)} target="_blank" rel="noreferrer">WhatsApp</a> : <span className="muted small">No WhatsApp number in international format</span>
                  ) : (
                    <button className={r.whatsappNotifiedAt ? 'btn small' : 'btn small primary'} onClick={() => void runGuarded(() => notifyWhatsApp(r))}>
                      {r.whatsappNotifiedAt ? 'Open WhatsApp again' : 'Send WhatsApp'}
                    </button>
                  )}
                  <a className="btn small" href={`mailto:${r.email}`}>Email</a>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">
          {realMode
            ? 'Receipts open through a private signed link. Verifying creates an active seller for that email (skipped if the seller already exists).'
            : 'Demo mode: requests are saved in this browser and receipts are stored as file names only.'}
        </p>
      </div>
      )}
    </div>
  );
}
