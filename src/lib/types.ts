export type BusinessType = 'salon' | 'clinic' | 'restaurant' | 'gym' | 'other';

export type AgentType = 'voice' | 'chat' | 'both';
export type AgentStatus = 'draft' | 'active' | 'paused';

// A freshly created record: the id is known immediately (guided flows
// chain client -> agent -> knowledge source on it), while saveDone
// resolves false when the real-mode server write failed. Callers must
// await saveDone before claiming success or clearing the form that
// created it. Absent in demo/local mode, where the write cannot fail.
export interface CreatedRecord {
  id: string;
  saveDone?: Promise<boolean>;
}
export type VoiceProvider = 'OpenAI' | 'ElevenLabs';
export type WidgetSize = 'compact' | 'normal' | 'large' | 'custom';
export type WidgetIcon = 'dots' | 'stack' | 'bubbles' | 'phone' | 'doodle' | 'upload';

export type WidgetThemeName =
  | 'Classic' | 'Dark Night' | 'Ocean' | 'Sunset' | 'Forest' | 'Royal' | 'Rose' | 'Neon' | 'Custom';

// Colour themes for the CLIENT's chat widget (the widget a visitor sees on a
// client website). The seller dashboard itself always stays monochrome
// black/white — these colours only style the client-facing widget.
export const WIDGET_THEMES: { name: WidgetThemeName; color: string }[] = [
  { name: 'Classic', color: '#111111' },
  { name: 'Dark Night', color: '#1e293b' },
  { name: 'Ocean', color: '#0e7490' },
  { name: 'Sunset', color: '#ea580c' },
  { name: 'Forest', color: '#15803d' },
  { name: 'Royal', color: '#6d28d9' },
  { name: 'Rose', color: '#e11d48' },
  { name: 'Neon', color: '#65a30d' },
  { name: 'Custom', color: '' },
];

export function widgetThemeColor(w: WidgetSettings): string {
  if (w.theme === 'Custom') return w.customColor || w.shade;
  const t = WIDGET_THEMES.find((x) => x.name === w.theme);
  return t && t.color ? t.color : w.shade;
}

export interface DataField {
  key: string;
  label: string;
  enabled: boolean;
  custom?: boolean;
}

export interface WidgetSettings {
  size: WidgetSize;
  icon: WidgetIcon;
  avatarUrl: string; // data URL in demo, '' = initials fallback
  shade: string; // monochrome only: #111111 | #3f3f46 | #6b7280
  // Client widget appearance (Bot Builder → Appearance). Dashboard stays B/W.
  theme?: WidgetThemeName;
  customColor?: string; // used when theme is 'Custom'
  customWidth?: number; // px, used when size is 'custom'
  iconUrl?: string; // data URL for a custom uploaded fab icon (icon === 'upload')
  position?: 'right' | 'left';
  // Bot Builder fields with no agents-table column: persisted inside the
  // widget_settings jsonb so real-mode edits survive reload (2026-12-12 audit).
  bot?: {
    llmModel?: string; personality?: string; goal?: string;
    additionalInfo?: string; waitTime?: string; answerStyle?: string;
    offlineMessage?: string; leadCapture?: boolean;
  };
}

export const DEFAULT_DATA_FIELDS: DataField[] = [
  { key: 'name', label: 'Name', enabled: true },
  { key: 'email', label: 'Email', enabled: false },
  { key: 'address', label: 'Address', enabled: false },
  { key: 'company', label: 'Company/Business Name', enabled: false },
  { key: 'order', label: 'Order Details', enabled: false },
  { key: 'appointment', label: 'Appointment Date & Time', enabled: true },
  { key: 'reservation', label: 'Reservation Date & Time', enabled: false },
  { key: 'phone', label: 'Phone Number (if different)', enabled: true },
  { key: 'partySize', label: 'Party Size', enabled: false },
  { key: 'service', label: 'Service Requested', enabled: true },
  { key: 'notes', label: 'Notes/Special Requests', enabled: false },
];

export const DEFAULT_WIDGET: WidgetSettings = {
  size: 'normal',
  icon: 'bubbles',
  avatarUrl: '',
  shade: '#111111',
  theme: 'Classic',
  customColor: '',
  customWidth: 360,
  iconUrl: '',
  position: 'right',
};

export interface Client {
  id: string;
  businessName: string;
  type: BusinessType;
  phone: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  // Linked client login (real mode): the Auth user id claimed by the client
  // when they sign in with the contact email. Null = no client login yet.
  userId?: string | null;
  website?: string; // business website (clients.website, DELTA #13; demo keeps it in local state)
  reviewUrl?: string; // Google review link — used by "Ask for review" (clients.review_url, DELTA #6)
  city: string;
  monthlyPrice: number; // in seller currency (USD default), seller sets this
  demo: boolean;
  // Batch 6 client self-signup: a client who joins from the seller's signup
  // link starts as 'pending' — the seller approves them in the Clients tab,
  // and only then can their account claim the portal (claim matches on
  // contact_email AND status = 'active').
  status?: 'pending' | 'active' | 'suspended';
  createdAt: string;
}

export interface TransferAction {
  id: string;
  name: string;
  phone: string;
}

export interface SmsAction {
  id: string;
  name: string;
  message: string;
}

export interface Agent {
  id: string;
  clientId: string;
  sellerId?: string; // real mode only: owning seller (public.leads insert needs it)
  name: string;
  greeting: string;
  knowledge: string; // one fact per line, or "Q: ... A: ..." lines
  voice: string;
  llmKey: string; // SECURITY (Batch 9): ALWAYS '' — never set, never stored,
  // never sent anywhere. A seller's own key lives only in encrypted
  // server-side storage behind a server proxy (Phase 2, not built yet).
  // Kept only so older saved state still parses; scrubbed on load.
  voiceKey: string; // SECURITY (Batch 9): ALWAYS '' — same rule as llmKey.
  active: boolean; // legacy mirror of status === 'active'
  demo: boolean;
  // Phase 1.1 studio fields
  industry: string;
  agentType: AgentType;
  status: AgentStatus;
  voiceGoal: string;
  chatbotGoal: string;
  firstMessage: string;
  systemPrompt: string;
  personalityDefault: boolean;
  timezone: string;
  language: string;
  llmModel: string; // Gemini model actually called for this agent (Batch 9: only real Gemini models are offered)
  responsiveness: number; // 0 Fast … 100 Thoughtful
  voiceProvider: VoiceProvider;
  voiceName: string;
  dataFields: DataField[];
  widget: WidgetSettings;
  callsCount: number;
  chatsCount: number;
  website?: string; // business website entered in the build form (optional)
  createdAt?: string; // ISO date; real mode maps agents.created_at
  // SMS & Transfer (Studio tab): stored with the agent in demo mode.
  // Live transfer and SMS sending need Phase 2 telephony.
  transferPhone?: string;
  smsEnabled?: boolean;
  transferActions?: TransferAction[];
  smsActions?: SmsAction[];
  // Bot Builder (Chatbot Builder tab). These fields are not columns in
  // the agents table, so in real mode they persist inside the
  // widget_settings jsonb under `bot` (agentEditableFields writes them,
  // agentFromRow/mapAgentRow read them back) and survive reload.
  botLlmModel?: string;
  botPersonality?: string;
  botGoal?: string; // Bot Builder → Bot Goals tab (chatbot goal text)
  botAdditionalInfo?: string;
  botWaitTime?: string;
  botAnswerStyle?: string;
  botOfflineMessage?: string;
  botLeadCapture?: boolean;
  integrationRequest?: string;
  /** Per-item Q&A with channel (DELTA #20); knowledge string stays the both-channel view. */
  knowledgeItems?: KnowledgeItem[];
}

export type KnowledgeChannel = 'voice' | 'chat' | 'both';

export interface KnowledgeSource {
  id: string;
  agentId: string;
  kind: 'text' | 'url' | 'file';
  title: string;
  content: string; // text/file body; '' for URL sources (Phase 2 auto-read)
  url: string;
  enabled: boolean;
  /** Which agent surface may use this item (DELTA #20). Default both. */
  channel?: KnowledgeChannel;
  demo: boolean;
}

export interface KnowledgeItem {
  id?: string;
  question: string;
  answer: string;
  channel: KnowledgeChannel;
}

export type ProspectStatus = 'New' | 'Demo Sent' | 'Replied' | 'Closed' | 'Lost';

export interface Prospect {
  id: string;
  businessName: string;
  email: string;
  /** Contact WhatsApp number for the demo send (DELTA #20 column). */
  whatsapp?: string;
  city?: string;
  industry: string;
  testAgentId: string; // '' until a demo agent is created
  status: ProspectStatus;
  demo: boolean;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  clientId: string; // '' = platform-level / other
  label: string;
  amount: number;
  method: 'Card' | 'Safepay' | 'PayPal' | 'Bank' | 'Cash' | 'JazzCash' | 'Easypaisa' | 'Other';
  provider?: 'safepay' | null;
  status: 'Paid' | 'Pending';
  at: string;
  /** Batch 9: payment-link id this record verifies (double-verify guard). */
  linkId?: string;
  demo: boolean;
}

export interface ChatMessage {
  role: 'user' | 'agent';
  text: string;
  at: string;
}

// What a finished test call reports: the collected booking fields, the full
// spoken transcript, and the real duration in seconds.
export interface CallDoneResult {
  collected: Record<string, string>;
  transcript: Array<{ who: 'agent' | 'caller'; text: string }>;
  durationSec: number;
}

export interface DemoCall {
  id: string;
  clientId: string;
  agentId?: string;
  caller: string;
  summary: string;
  durationSec: number;
  at: string;
  demo: boolean;
  // Full spoken transcript (test calls only; real-call audio recordings
  // arrive with Phase 2 telephony — transcripts are shown, never faked).
  transcript?: Array<{ who: 'agent' | 'caller'; text: string }>;
  // Real call recording URL (Phase 2 telephony + calls.recording_url).
  // Null until then — the UI says "not available yet", never faked.
  recordingUrl?: string | null;
}

export interface Brand {
  name: string;
  accent: string; // monochrome shade only: #111111 | #3f3f46 | #6b7280
  logoUrl: string; // seller logo (data URL in demo, empty = default AW Tech logo)
  // Payment details the seller receives client payments on — shown on the
  // seller's payment links so a client can pay by JazzCash, Easypaisa or bank.
  currency?: string; // seller billing currency code, USD default
  payJazzcash?: string;
  payEasypaisa?: string;
  payBankName?: string;
  payAccountTitle?: string;
  payAccountNumber?: string;
  // Batch 6: custom domain + WhatsApp channel (seller branding, DELTA #7).
  // domainStatus stays 'pending' until a DNS check verifies the domain
  // (Phase 2) — the UI never claims a domain is live before that.
  // whatsappStatus stays 'not_connected' until a WhatsApp Business API
  // connection is verified (Phase 2); saving the number alone does not
  // connect anything.
  customDomain?: string;
  domainStatus?: 'pending' | 'verified';
  whatsappNumber?: string;
  whatsappStatus?: 'not_connected' | 'pending' | 'connected';
  // Google Calendar (Batch 6, Step 6): the seller's calendar email, so the
  // agent knows which calendar a booking belongs to. Live calendar writes
  // are Phase 2 (Google OAuth) — bookings are saved in the app until then.
  googleCalendarEmail?: string;
}

// A direct payment link a seller creates for one client (seller dashboard →
// client pays → seller verifies). The link itself carries no money: the
// client pays by JazzCash / Easypaisa / bank using the seller's details on
// the pay page, then confirms with a reference. Safepay links are priced
// in USD for US/UK clients; Safepay charges/settles PKR at the owner
// USD/PKR rate snapshot below, into the seller earnings wallet
// (Setup pending until the rate + Safepay are configured).
export interface PaymentLink {
  id: string;
  token: string; // public, unguessable part of the pay URL (#/pay/<token>)
  sellerId: string; // '' in demo mode
  clientId: string;
  label: string;
  amountPkr: number; // manual links: USD amount; Safepay: PKR charge (whole Rs, legacy column)
  currency?: string; // priced currency: USD (Safepay links are USD-priced, PKR-charged)
  method: 'Card' | 'Safepay' | 'PayPal' | 'Bank' | 'Cash' | 'JazzCash' | 'Easypaisa' | 'Other';
  provider?: 'safepay' | null;
  /** Safepay snapshot: USD price in cents. */
  amountUsdMinor?: number | null;
  /** Safepay snapshot: owner USD/PKR rate at link creation. */
  fxRatePkrPerUsd?: number | null;
  /** Safepay snapshot: exact PKR charge in paisa. */
  amountPkrMinor?: number | null;
  // 'claimed' = payer tapped "I Have Paid" (unverified); 'paid' =
  // seller-verified or Stripe-confirmed. Never conflate the two.
  status: 'active' | 'claimed' | 'paid' | 'cancelled' | 'refunded' | 'disputed';
  reference?: string; // client-entered payment reference
  paidAt?: string;
  createdAt: string;
  demo: boolean;
}

export interface Lead {
  id: string;
  clientId: string;
  agentId?: string;
  status?: 'new' | 'contacted' | 'booked' | 'closed' | 'lost';
  name: string;
  phone: string;
  note: string;
  collectedData?: Record<string, string>; // data-collection schema answers
  at: string;
  demo: boolean;
}

export interface SupportMessage {
  id: string;
  clientId: string;
  from: 'client' | 'seller';
  text: string;
  at: string;
}

export interface PlatformSettings {
  yearlyFeePkr: number;
  foundingFeePkr: number | null;
  foundingLabel: string;
  phonePriceUsd: number;
  domainPriceUsd: number;
  /** Owner-controlled USD/PKR rate for Safepay USD-priced links.
   *  null = not set: Safepay link creation/checkout is Setup pending.
   *  No live FX is ever fetched. */
  usdPkrRate: number | null;
  // Checkout payment details (DELTA #3) + support email (DELTA #3b).
  // null = not set; checkout hides methods with empty details, and the
  // support email is shown only when set (never defaults to the owner login).
  bankName: string | null;
  accountTitle: string | null;
  iban: string | null;
  jazzcash: string | null;
  easypaisa: string | null;
  supportEmail: string | null;
  /** Owner-set affiliate commission percent (DELTA #20); 0 = none. */
  affiliateCommissionPercent?: number;
  /** Owner-editable landing copy (DELTA #20); empty = built-in copy. */
  landingHeadline?: string | null;
  landingFeatures?: string | null;
  landingFaq?: string | null;
}

export type CheckoutMethod = 'bank' | 'jazzcash' | 'easypaisa';

export interface PromoCode {
  id: string;
  code: string;
  percentOff: number; // 1–100
  active: boolean;
  /** DELTA #20: optional expiry + usage cap, enforced server-side. */
  expiresAt?: string | null;
  maxUses?: number | null;
  usedCount?: number;
  createdAt: string;
  demo: boolean;
}

export type PaymentRequestStatus = 'pending' | 'verified' | 'rejected';

export interface PaymentRequest {
  id: string;
  name: string;
  email: string;
  phone: string;
  promoCode: string | null;
  discountPercent: number | null; // snapshot of percent at submit time
  amountPkr: number; // amount in `currency` (DB column name kept)
  currency?: string;
  method: CheckoutMethod;
  receiptPath: string | null; // real: storage path; demo: receipt file name
  status: PaymentRequestStatus;
  note: string | null; // rejection note
  whatsappNotifiedAt: string | null; // when owner opened the WhatsApp notify link (opened, not delivered)
  // Affiliate (Batch 6, Step 7): the seller whose referral link (#/checkout?ref=<sellerId>)
  // brought this signup. Recorded on verify as a referral row; commission
  // stays 0 until the owner sets a rate.
  referrerSellerId?: string | null;
  at: string;
  demo: boolean;
}

export interface SellerAccount {
  id: string;
  name: string;
  email: string;
  phone?: string;
  status: 'active' | 'suspended';
  clientCountDemo: number; // demo seed count; real count comes from clients table in Phase 2
  joinedAt: string;
  /** Batch 9: yearly access window (demo dates are YYYY-MM-DD). */
  paidAt?: string | null;
  expiresAt?: string | null;
  demo: boolean;
}

export interface PlatformLead {
  id: string;
  name: string;
  phone: string;
  interest: string;
  at: string;
  demo: boolean;
}

// A booking the agent collected (chat widget or test call). Bookings are
// real records: they come from a lead's collected appointment/reservation,
// never invented. Status is changed by the seller in the Calendar tab.
// Google Calendar sync needs OAuth and arrives in Phase 2 — until then the
// seller confirms/cancels here and messages the client on WhatsApp.
export interface Booking {
  id: string;
  leadId?: string; // the lead this booking came from, when there is one
  clientId: string;
  agentId?: string;
  name: string;
  phone: string;
  service?: string;
  appointment: string; // as the caller said it, e.g. "Tomorrow at 4 PM"
  // Structured start instant (ISO 8601 UTC), captured at booking time
  // when the visitor's words carried an unambiguous date AND time
  // (lib/bookings parseAppointmentDateTime). null = not captured — the
  // free text above is all we honestly know (legacy rows, vague times
  // like "tomorrow evening"); never guessed after the fact, because
  // "tomorrow" only means something relative to when it was said.
  // undefined = an older saved/demo record that predates the field.
  appointmentAt?: string | null;
  // IANA timezone the visitor's date/time was read in (the agent's
  // timezone), kept so the Calendar shows the wall time the visitor
  // meant. Set exactly when appointmentAt is set.
  appointmentTimezone?: string | null;
  status: 'booked' | 'confirmed' | 'cancelled';
  source: 'chat_widget' | 'test_call';
  at: string;
  demo: boolean;
}

export type WebhookEvent = 'call_ended' | 'lead_captured' | 'booking_created' | 'payment_paid';

export interface Webhook {
  id: string;
  url: string;
  events: WebhookEvent[];
  active: boolean;
  demo: boolean;
  createdAt: string;
}

// A seller who joined through another seller's referral link
// (#/checkout?ref=<sellerId>). The referral is recorded when the new
// seller's payment is verified; the commission rate is set by the platform
// owner, so commissionPkr stays 0 until the owner sets it — it is never
// shown as earned money before that.
export interface Referral {
  id: string;
  referredEmail: string;
  referredName?: string;
  status: 'signed_up' | 'paid';
  commissionPkr: number;
  at: string;
  demo: boolean;
}

// A request to connect a phone number to an agent (Phone Numbers tab).
// Real mode: one row in public.phone_setup_requests (DELTA #10/#12),
// scoped to the seller by RLS. Status starts at 'setup_pending' (DB
// default — the client never sends a status) and only a verified live
// connection may move it to 'connected'; the UI renders "Connected" only
// for that DB status. A SIP password is NEVER part of this record.
export type PhoneSetupKind = 'new' | 'forwarding' | 'sip';
export type PhoneSetupStatus = 'setup_pending' | 'in_progress' | 'connected' | 'rejected' | 'cancelled';

export interface PhoneSetup {
  id: string;
  sellerId?: string; // real mode only
  clientId?: string; // the agent's client, when known
  agentId: string;
  kind: PhoneSetupKind;
  country: string;
  existingNumber?: string; // forwarding / SIP number, international format
  sipHost?: string;
  sipUsername?: string; // username only — never a SIP password
  status: PhoneSetupStatus;
  createdAt: string;
  demo: boolean;
}

export interface AppState {
  brand: Brand;
  settings: PlatformSettings;
  sellers: SellerAccount[];
  platformLeads: PlatformLead[];
  promoCodes: PromoCode[]; // demo mode only; real mode uses promo_codes table
  paymentRequests: PaymentRequest[]; // demo mode only; real mode uses payment_requests table
  clients: Client[];
  agents: Agent[];
  knowledgeSources: KnowledgeSource[];
  prospects: Prospect[];
  payments: PaymentRecord[];
  paymentLinks: PaymentLink[];
  bookings: Booking[];
  phoneSetups: PhoneSetup[];
  // Real mode only: true when phone_setup_requests could not be read
  // (DELTA #10/#12 not run yet). The dashboard shows an honest
  // unavailable note instead of crashing or faking saved setups.
  phoneSetupsUnavailable?: boolean;
  webhooks: Webhook[];
  referrals: Referral[];
  chats: Record<string, ChatMessage[]>; // by clientId
  chatsByAgent?: Record<string, ChatMessage[]>; // by agentId (Studio filtering)
  calls: DemoCall[];
  leads: Lead[];
  support: SupportMessage[];
}
