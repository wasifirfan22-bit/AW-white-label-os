import { useEffect, useState } from 'react';
import type { AppState, PaymentRequest, PlatformSettings, PromoCode } from '../lib/types';
import { MAX_YEARLY_FEE_PKR, MIN_YEARLY_FEE_PKR, PLATFORM_NAME, effectiveYearlyFee, formatPkr, sanePkrFee } from '../lib/config';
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
import { clearSettingsDraft, loadSettingsDraft, saveSettingsDraft } from '../lib/drafts';
import { addYear, expiryLabel, expiryStatus, isSubscriptionLive, sellerDisplayStatus, subscriptionStatusLabel } from '../lib/expiry';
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
  const esc = (v: string | number) => {
    const raw = String(v);
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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
  const [fee, setFee] = useState(String(sanePkrFee(state.settings.yearlyFeePkr) ?? effectiveYearlyFee(state.settings)));
  const [foundingFee, setFoundingFee] = useState(
    sanePkrFee(state.settings.foundingFeePkr) === null ? '' : String(state.settings.foundingFeePkr),
  );
  const [foundingLabel, setFoundingLabel] = useState(state.settings.foundingLabel);
  const [phonePrice, setPhonePrice] = useState(String(state.settings.phonePriceUsd));
  const [domainPrice, setDomainPrice] = useState(String(state.settings.domainPriceUsd));
  const [usdPkrRate, setUsdPkrRate] = useState(state.settings.usdPkrRate === null ? '' : String(state.settings.usdPkrRate));
  const [bankName, setBankName] = useState(state.settings.bankName ?? '');
  const [accountTitle, setAccountTitle] = useState(state.settings.accountTitle ?? '');
  const [iban, setIban] = useState(state.settings.iban ?? '');
  const [jazzcashNum, setJazzcashNum] = useState(state.settings.jazzcash ?? '');
  const [easypaisaNum, setEasypaisaNum] = useState(state.settings.easypaisa ?? '');
  const [supportEmail, setSupportEmail] = useState(state.settings.supportEmail ?? '');
  const [affiliatePercent, setAffiliatePercent] = useState(String(state.settings.affiliateCommissionPercent ?? 0));
  const [landingHeadline, setLandingHeadline] = useState(state.settings.landingHeadline ?? '');
  const [landingFeatures, setLandingFeatures] = useState(state.settings.landingFeatures ?? '');
  const [landingFaq, setLandingFaq] = useState(state.settings.landingFaq ?? '');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Real-mode data (loaded from Supabase; demo mode uses App state instead).
  const [oversight, setOversight] = useState<OwnerOversight | null>(null);
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(null);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [realLeads, setRealLeads] = useState<PlatformLeadRow[]>([]);
  const [realPromos, setRealPromos] = useState<PromoCode[]>([]);
  const [promoUsage, setPromoUsage] = useState<Record<string, number>>({});
  const [realRequests, setRealRequests] = useState<PaymentRequest[]>([]);
  const [loading, setLoading] = useState(Boolean(realMode));
  const [newSellerName, setNewSellerName] = useState('');
  const [newSellerEmail, setNewSellerEmail] = useState('');
  const [sellerMsg, setSellerMsg] = useState('');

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
  const [percentEdits, setPercentEdits] = useState<Record<string, string>>({});
  const [requestMsg, setRequestMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'requests' | 'withdrawals' | 'sellers' | 'leads' | 'promos' | 'announcements' | 'settings' | 'audit'>('requests');

  // Wave 7 (Owner A-Z item 9): one announcement to all sellers, shown as
  // a banner in every seller dashboard. In-app only — no email/WhatsApp
  // is sent. Real mode: announcements table (DELTA 18); demo mode: the
  // same-browser local store in announcements.ts.
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [annLoaded, setAnnLoaded] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annExpiry, setAnnExpiry] = useState('');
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
    setAnnMsg(data.active
      ? 'Announcement reactivated — sellers see the banner again.'
      : 'Announcement deactivated — the banner no longer shows in seller dashboards.');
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
    const firstError = oversightRes.error || leadsRes.error || promosRes.error || requestsRes.error || auditRes.error;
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
    const settings: PlatformSettings = {
      yearlyFeePkr: feeNum,
      foundingFeePkr: foundingNum,
      foundingLabel: foundingLabel.trim() || 'Founding seller offer',
      phonePriceUsd: Math.max(0, Number(phonePrice) || 0),
      domainPriceUsd: Math.max(0, Number(domainPrice) || 0),
      usdPkrRate: rateNum,
      bankName: blankToNull(bankName),
      accountTitle: blankToNull(accountTitle),
      iban: blankToNull(iban),
      jazzcash: blankToNull(jazzcashNum),
      easypaisa: blankToNull(easypaisaNum),
      supportEmail: blankToNull(supportEmail),
      affiliateCommissionPercent: Math.max(0, Math.min(100, Number(affiliatePercent) || 0)),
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
    setMsg('Settings saved. The pricing and checkout pages now show these values — open them to verify.');
  }

  async function toggleRealSeller(s: OversightSeller) {
    const next: 'active' | 'suspended' = s.status === 'active' ? 'suspended' : 'active';
    const { error: toggleError } = await setSellerStatus(s.id, next);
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
    if (!window.confirm(`Renew ${s.name} (${s.email}) for 1 year? Amount recorded: ${formatPkr(amount)}. Only confirm if payment is received.`)) return;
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
    const next = addYear(s.expiresAt && new Date(s.expiresAt) > new Date() ? new Date(s.expiresAt) : new Date()).toISOString().slice(0, 10);
    appendAudit(demoAuditEntry('renew_seller', 'seller', s.id, `${s.name} (${s.email}) — renewed 1 year, amount ${formatPkr(amount)}, expires ${next}`));
    setSellerMsg(`Renewed (demo) — ${s.name}'s access now runs to ${next}.`);
  }

  async function submitSeller() {
    setSellerMsg('');
    setError('');
    if (!newSellerName.trim() || !newSellerEmail.trim()) {
      setSellerMsg('Please enter the seller name and email.');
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
    setError('');
    const code = promoCodeInput.trim().toUpperCase();
    const percent = Number(promoPercentInput);
    if (!code) {
      setPromoMsg('Please enter a promo code, or use Generate code.');
      return;
    }
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
      setPromoMsg('Discount percent must be a whole number between 1 and 100.');
      return;
    }
    if (promos.some((p) => p.code.trim().toUpperCase() === code)) {
      setPromoMsg('A promo code with this code already exists.');
      return;
    }
    const maxUses = promoMaxUsesInput.trim() === '' ? null : Number(promoMaxUsesInput);
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      setPromoMsg('Max uses must be a whole number of 1 or more, or left blank for unlimited.');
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
    setPromoMsg(`Promo code ${code} added (${percent}% off, demo). It works on checkout immediately.`);
  }

  async function togglePromo(p: PromoCode) {
    setPromoMsg('');
    if (realMode) {
      const { error: toggleError } = await setPromoActive(p.id, !p.active);
      if (toggleError) {
        setError(`Promo code could not be updated: ${toggleError}`);
        return;
      }
      setRealPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x)));
      return;
    }
    onSavePromoCodes(state.promoCodes.map((x) => (x.id === p.id ? { ...x, active: !x.active } : x)));
    appendAudit(demoAuditEntry('promo_change', 'promo', p.id, `${p.code} — ${!p.active ? 'activated' : 'deactivated'}`));
  }

  async function savePromoPercent(p: PromoCode) {
    const percent = Number(percentEdits[p.id] ?? p.percentOff);
    setPromoMsg('');
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
      setPromoMsg('Discount percent must be a whole number between 1 and 100.');
      return;
    }
    if (realMode) {
      const { error: updateError } = await updatePromoPercent(p.id, percent);
      if (updateError) {
        setError(`Promo percent could not be updated: ${updateError}`);
        return;
      }
      setRealPromos((prev) => prev.map((x) => (x.id === p.id ? { ...x, percentOff: percent } : x)));
    } else {
      onSavePromoCodes(state.promoCodes.map((x) => (x.id === p.id ? { ...x, percentOff: percent } : x)));
      appendAudit(demoAuditEntry('promo_change', 'promo', p.id, `${p.code} — discount -> ${percent}%`));
    }
    setPercentEdits((prev) => {
      const next = { ...prev };
      delete next[p.id];
      return next;
    });
    setPromoMsg(`${p.code} is now ${percent}% off. Checkout uses the new percent immediately.`);
  }

  async function removePromo(p: PromoCode) {
    setPromoMsg('');
    if (realMode) {
      const { error: deleteError } = await deletePromoCode(p.id);
      if (deleteError) {
        setError(`Promo code could not be deleted: ${deleteError}`);
        return;
      }
      setRealPromos((prev) => prev.filter((x) => x.id !== p.id));
      return;
    }
    onSavePromoCodes(state.promoCodes.filter((x) => x.id !== p.id));
    appendAudit(demoAuditEntry('promo_delete', 'promo', p.id, `${p.code} — deleted`));
  }

  // ---- Payment requests ----

  async function viewReceipt(r: PaymentRequest) {
    setRequestMsg('');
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
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function verifyRequest(r: PaymentRequest) {
    setRequestMsg('');
    setError('');
    if (r.status !== 'pending') {
      setError('This payment request is no longer pending (already verified or rejected), so it was not verified again.');
      return;
    }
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
    const note = window.prompt('Reason for rejection (optional):', '');
    if (note === null) return;
    setRequestMsg('');
    setError('');
    if (realMode) {
      setBusy(true);
      const { error: rejectError } = await rejectPaymentRequest(r.id, note);
      setBusy(false);
      if (rejectError) {
        setError(`Payment request could not be rejected: ${rejectError}`);
        return;
      }
      setRequestMsg(`Request from ${r.email} rejected.`);
      loadReal();
      return;
    }
    onRejectPaymentRequest(r.id, note);
    appendAudit(demoAuditEntry('reject_payment', 'payment_request', r.id, `${r.name} (${r.email}) — ${note.trim() || 'rejected'}`));
    setRequestMsg(`Request from ${r.email} rejected (demo).`);
  }

  // ---- Seller oversight bundle (real: Supabase; demo: demo store) ----
  function waLink(phone: string, text?: string): string {
    // Same normalisation as the seller side: keep the full international
    // number as entered (+1/+44/+971/+92 …), never prepend a country code
    // to a number that already has one.
    const intl = waDigits(phone);
    return text ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : `https://wa.me/${intl}`;
  }

  // One-tap WhatsApp notify (wa.me prefilled message). The owner still presses
  // send inside WhatsApp, so tracking is labelled "opened", not delivered.
  // Fully automatic sending needs the WhatsApp Business (Meta Cloud) API with
  // an approved template — Phase 2.
  async function notifyWhatsApp(r: PaymentRequest) {
    const text = r.status === 'verified'
      ? `Assalam-o-Alaikum ${r.name}, your AW White Label Hub seller account is verified for ${formatPkr(r.amountPkr)}. Your account is now active. Sign in with ${r.email} to open your dashboard: ${window.location.origin}. Welcome to AW Tech Solutions.`
      : `Assalam-o-Alaikum ${r.name}, we could not verify your payment for AW White Label Hub. Please check your receipt and contact us on WhatsApp so we can help. — AW Tech Solutions`;
    window.open(waLink(r.phone, text), '_blank', 'noopener,noreferrer');
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    if (realMode) {
      setRealRequests((prev) => prev.map((x) => (x.id === r.id ? { ...x, whatsappNotifiedAt: stamp } : x)));
      const { error: markError } = await markWhatsAppNotified(r.id);
      if (markError) setError(`WhatsApp opened, but tracking could not be saved: ${markError}`);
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

      {error && <p className="err">{error}</p>}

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
          <button className="btn primary" onClick={submitAnnouncement} disabled={busy}>{busy ? 'Please wait…' : 'Publish announcement'}</button>
        </div>
        {annError && <p className="err">{annError}</p>}
        {annMsg && <p className="ok">{annMsg}</p>}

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
                    <button className="btn small" onClick={() => toggleAnnouncement(a)} disabled={busy}>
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
            <input value={foundingLabel} onChange={(e) => setFoundingLabel(e.target.value)} />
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
        <p className="muted">Optional. Shown on the public landing page below the main cards. Leave blank to hide a section.</p>
        <div className="form-grid">
          <label>Landing headline
            <input value={landingHeadline} onChange={(e) => setLandingHeadline(e.target.value)} placeholder="e.g. Sell AI agents under your own brand" />
          </label>
        </div>
        <label>Landing features (one per line)
          <textarea value={landingFeatures} onChange={(e) => setLandingFeatures(e.target.value)} rows={4} placeholder={'White-label dashboard\nAI calling agents\nWebsite chatbots'} />
        </label>
        <label>Landing FAQ (one question/answer per line)
          <textarea value={landingFaq} onChange={(e) => setLandingFaq(e.target.value)} rows={4} placeholder="Q: How do I start? A: Take a yearly account and add your first client." />
        </label>

        <h3>Checkout payment details</h3>
        <p className="muted">Shown to sellers on checkout Step 2, bank transfer (PKR) first with copy buttons for bank name, account title and IBAN. The seller transfers the PKR fee, uploads the payment screenshot below, and the account activates only after you verify it here. JazzCash/Easypaisa can stay as extra PKR options. A method with empty details is hidden on checkout — enter your real IBAN/account title before selling.</p>
        <div className="form-grid">
          <label>Bank name
            <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Chase / Barclays / Emirates NBD" />
          </label>
          <label>Account title
            <input value={accountTitle} onChange={(e) => setAccountTitle(e.target.value)} placeholder="e.g. AW Tech Solutions" />
          </label>
          <label>IBAN
            <input value={iban} onChange={(e) => setIban(e.target.value)} placeholder="GB00 XXXX 0000 0000 0000 00 / account number" />
          </label>
          <label>JazzCash number (Pakistan, optional)
            <input value={jazzcashNum} onChange={(e) => setJazzcashNum(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" />
          </label>
          <label>Easypaisa number (Pakistan, optional)
            <input value={easypaisaNum} onChange={(e) => setEasypaisaNum(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" />
          </label>
          <label>Support email (optional)
            <input value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} type="email" placeholder="Leave blank to hide" />
          </label>
        </div>
        <p className="muted small">Support email is shown in the pricing footer and on checkout only when set. It never defaults to your login email.</p>

        <p className="muted">
          Currently live: <strong>{formatPkr(effectiveFee)}/year</strong>
          {sanePkrFee(state.settings.foundingFeePkr) !== null && <> ({state.settings.foundingLabel}, standard fee {formatPkr(sanePkrFee(state.settings.yearlyFeePkr) ?? effectiveFee)})</>}
          {' '}· Phone ${state.settings.phonePriceUsd}/month · Domain ${state.settings.domainPriceUsd}/month
          {' '}· Checkout methods: {methodsSet.length ? methodsSet.join(', ') : 'none set yet'}
        </p>
        <OwnerPhoneRatesEditor realMode={Boolean(realMode)} />
        <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        {msg && <p className="ok">{msg}</p>}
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
                  <div className="muted small">{e.at.slice(0, 16).replace('T', ' ')} · {e.actor}</div>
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
          <button className="btn primary" onClick={submitPromo} disabled={busy}>{busy ? 'Please wait…' : 'Add promo code'}</button>
        </div>
        {promoMsg && <p className="ok">{promoMsg}</p>}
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
                    <div className="muted small">Times used: {usageFor(p.code)}{p.maxUses != null ? ` / ${p.maxUses}` : ''} · Created {p.createdAt}{p.expiresAt ? ` · Expires ${p.expiresAt.slice(0, 10)}` : ''}</div>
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
                      <button className="btn small primary" onClick={() => savePromoPercent(p)} disabled={!percentChanged}>Save %</button>
                    </div>
                  </div>
                  <div className="row-actions">
                    <button className="btn small" onClick={() => togglePromo(p)}>{p.active ? 'Deactivate' : 'Activate'}</button>
                    <button className="btn small" onClick={() => removePromo(p)}>Delete</button>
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
                    <a className="btn small primary" href={waLink(l.phone)} target="_blank" rel="noreferrer">Message on WhatsApp</a>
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
                  <a className="btn small primary" href={waLink(l.phone)} target="_blank" rel="noreferrer">Message on WhatsApp</a>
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
        <div className="cta-row">
          <button type="button" className="btn small" onClick={() => downloadCsv('aw-sellers.csv', [['Name', 'Email', 'Phone', 'Status', 'Joined', 'Expires', 'Clients', 'Agents', 'Calls', 'Chats'], ...oversightData.sellers.map((s) => [s.name, s.email, s.phone ?? '', sellerDisplayStatus(s.status, s.expiresAt ?? null), s.joinedAt, s.expiresAt ?? '', s.clientsCount, s.agentsCount, s.calls, s.chats])])}>Export sellers CSV</button>
          <button type="button" className="btn small" onClick={() => downloadCsv('aw-clients.csv', [['Business', 'Industry', 'Status', 'Joined', 'Contact name', 'Contact email', 'Contact phone'], ...oversightData.clients.map((c) => [c.businessName, c.industry, c.status, c.createdAt, c.contactName ?? '', c.contactEmail ?? '', c.contactPhone ?? ''])])}>Export clients CSV</button>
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
                  {selectedClient.contactPhone && <a className="btn small primary" href={waLink(selectedClient.contactPhone)} target="_blank" rel="noreferrer">WhatsApp</a>}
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
                      <a className="btn small" href={waLink(l.phone)} target="_blank" rel="noreferrer">WhatsApp</a>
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
              {selectedSeller.phone && <a className="btn small primary" href={waLink(selectedSeller.phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
              <a className="btn small" href={`mailto:${selectedSeller.email}`}>Email</a>
              <button className="btn small" onClick={() => renewSeller(selectedSeller)} disabled={busy}>
                {busy ? 'Please wait…' : 'Renew 1 year'}
              </button>
              <button className="btn small" onClick={() => toggleSellerById(selectedSeller)}>
                {selectedSeller.status === 'active' ? 'Suspend seller' : 'Activate seller'}
              </button>
            </div>
            {sellerMsg && <p className="ok">{sellerMsg}</p>}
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
                      <a className="btn small" href={waLink(l.phone)} target="_blank" rel="noreferrer">WhatsApp</a>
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
                        <div className="muted small">{s.email} · {expiryLabel(s.expiresAt ?? null)}</div>
                      </div>
                      <div className="row-actions">
                        <button className="btn small" onClick={() => renewSeller(s)} disabled={busy}>Renew 1 year</button>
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
                <button className="btn primary" onClick={submitSeller} disabled={busy}>{busy ? 'Please wait…' : 'Add seller'}</button>
                {sellerMsg && <p className="ok">{sellerMsg}</p>}
              </>
            )}
            {realMode && loading ? (
              <p className="muted">Loading sellers…</p>
            ) : oversightData.sellers.length === 0 ? (
              <p className="muted">No sellers yet.{realMode ? ' Add the first seller above, or verify a payment request.' : ''}</p>
            ) : (
              <ul className="list">
                {oversightData.sellers.map((s) => (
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
                      <button className="btn small" onClick={() => toggleSellerById(s)}>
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
          <button type="button" className="btn small" onClick={() => downloadCsv('aw-payment-requests.csv', [['Name', 'Email', 'Phone', 'Amount PKR', 'Method', 'Status', 'Promo', 'At'], ...requests.map((r) => [r.name, r.email, r.phone, r.amountPkr, METHOD_LABELS[r.method], r.status, r.promoCode ?? '', r.at])])}>Export payment requests CSV</button>
        </div>
        {requestMsg && <p className="ok">{requestMsg}</p>}
        {realMode && loading ? (
          <p className="muted">Loading payment requests…</p>
        ) : requests.length === 0 ? (
          <p className="muted">No payment requests yet. When a seller completes checkout, their request will appear here for verification.</p>
        ) : (
          <ul className="list">
            {requests.map((r) => (
              <li key={r.id} className="client-row">
                <div className="client-main">
                  <strong>{r.name}</strong> {r.demo && <span className="tag">Demo</span>}{' '}
                  <span className="tag">{r.status === 'pending' ? 'Pending' : r.status === 'verified' ? 'Verified' : 'Rejected'}</span>
                  <div className="muted small">
                    {r.email} · {r.phone} · {r.at}
                  </div>
                  <div className="small">
                    {r.amountPkr === 0 || r.amountPkr > 5000 ? formatPkr(r.amountPkr) : 'Legacy USD-era amount — do not verify as PKR; ask seller to re-submit at the PKR fee'} · {METHOD_LABELS[r.method]}
                    {r.promoCode ? ` · Promo ${r.promoCode}${r.discountPercent !== null ? ` (−${r.discountPercent}%)` : ''}` : ''}
                    {r.referrerSellerId ? ` · Referred by seller ${r.referrerSellerId.slice(0, 8)}…` : ''}
                  </div>
                  {r.status === 'rejected' && r.note && <div className="small">Rejection note: {r.note}</div>}
                  {r.whatsappNotifiedAt && <div className="small">WhatsApp opened {r.whatsappNotifiedAt}</div>}
                </div>
                <div className="row-actions">
                  <button className="btn small" onClick={() => viewReceipt(r)}>View receipt</button>
                  {r.status === 'pending' && (
                    <>
                      <button className="btn small primary" onClick={() => verifyRequest(r)} disabled={busy}>Verify</button>
                      <button className="btn small" onClick={() => rejectRequest(r)} disabled={busy}>Reject</button>
                    </>
                  )}
                  {r.status === 'pending' ? (
                    <a className="btn small" href={waLink(r.phone)} target="_blank" rel="noreferrer">WhatsApp</a>
                  ) : (
                    <button className={r.whatsappNotifiedAt ? 'btn small' : 'btn small primary'} onClick={() => notifyWhatsApp(r)}>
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
