export type BusinessType = 'salon' | 'clinic' | 'restaurant' | 'gym' | 'other';

export type AgentType = 'voice' | 'chat' | 'both';
export type AgentStatus = 'draft' | 'active' | 'paused';
export type VoiceProvider = 'OpenAI' | 'ElevenLabs';
export type WidgetSize = 'compact' | 'normal' | 'large';
export type WidgetIcon = 'dots' | 'stack' | 'bubbles' | 'phone';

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
}

export const DEFAULT_DATA_FIELDS: DataField[] = [
  { key: 'name', label: 'Name', enabled: true },
  { key: 'email', label: 'Email', enabled: false },
  { key: 'address', label: 'Address', enabled: false },
  { key: 'company', label: 'Company/Business Name', enabled: false },
  { key: 'order', label: 'Order Details', enabled: false },
  { key: 'appointment', label: 'Appointment Date & Time', enabled: true },
  { key: 'reservation', label: 'Reservation Date & Time', enabled: false },
  { key: 'phone', label: 'Phone Number', enabled: true },
  { key: 'partySize', label: 'Party Size', enabled: false },
  { key: 'service', label: 'Service Requested', enabled: true },
  { key: 'notes', label: 'Notes/Special Requests', enabled: false },
];

export const DEFAULT_WIDGET: WidgetSettings = {
  size: 'normal',
  icon: 'bubbles',
  avatarUrl: '',
  shade: '#111111',
};

export interface Client {
  id: string;
  businessName: string;
  type: BusinessType;
  phone: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  city: string;
  monthlyPrice: number; // PKR, seller sets this
  demo: boolean;
  createdAt: string;
}

export interface Agent {
  id: string;
  clientId: string;
  sellerId?: string; // real mode only: owning seller (public.leads insert needs it)
  name: string;
  greeting: string;
  knowledge: string; // one fact per line, or "Q: ... A: ..." lines
  voice: string;
  llmKey: string; // demo only, localStorage
  voiceKey: string; // demo only, localStorage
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
  llmModel: string; // stored setting only — no real API call in demo
  responsiveness: number; // 0 Fast … 100 Thoughtful
  voiceProvider: VoiceProvider;
  voiceName: string;
  dataFields: DataField[];
  widget: WidgetSettings;
  callsCount: number;
  chatsCount: number;
}

export interface KnowledgeSource {
  id: string;
  agentId: string;
  kind: 'text' | 'url' | 'file';
  title: string;
  content: string; // text/file body; '' for URL sources (Phase 2 auto-read)
  url: string;
  enabled: boolean;
  demo: boolean;
}

export type ProspectStatus = 'New' | 'Demo Sent' | 'Replied' | 'Closed' | 'Lost';

export interface Prospect {
  id: string;
  businessName: string;
  email: string;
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
  method: 'JazzCash' | 'Bank' | 'Cash' | 'Other';
  status: 'Paid' | 'Pending';
  at: string;
  demo: boolean;
}

export interface ChatMessage {
  role: 'user' | 'agent';
  text: string;
  at: string;
}

export interface DemoCall {
  id: string;
  clientId: string;
  caller: string;
  summary: string;
  durationSec: number;
  at: string;
  demo: boolean;
}

export interface Brand {
  name: string;
  accent: string; // monochrome shade only: #111111 | #3f3f46 | #6b7280
  logoUrl: string; // seller logo (data URL in demo, empty = default AW Tech logo)
}

export interface Lead {
  id: string;
  clientId: string;
  agentId?: string;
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
  // Checkout payment details (DELTA #3) + support email (DELTA #3b).
  // null = not set; checkout hides methods with empty details, and the
  // support email is shown only when set (never defaults to the owner login).
  bankName: string | null;
  accountTitle: string | null;
  iban: string | null;
  jazzcash: string | null;
  easypaisa: string | null;
  supportEmail: string | null;
}

export type CheckoutMethod = 'bank' | 'jazzcash' | 'easypaisa';

export interface PromoCode {
  id: string;
  code: string;
  percentOff: number; // 1–100
  active: boolean;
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
  amountPkr: number;
  method: CheckoutMethod;
  receiptPath: string | null; // real: storage path; demo: receipt file name
  status: PaymentRequestStatus;
  note: string | null; // rejection note
  whatsappNotifiedAt: string | null; // when owner opened the WhatsApp notify link (opened, not delivered)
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
  chats: Record<string, ChatMessage[]>; // by clientId
  calls: DemoCall[];
  leads: Lead[];
  support: SupportMessage[];
}
