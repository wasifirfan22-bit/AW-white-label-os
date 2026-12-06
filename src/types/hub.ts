export type UserRole = 'owner' | 'seller' | 'client';

export type AppView =
  | 'landing'
  | 'owner-dashboard'
  | 'owner-settings'
  | 'seller-dashboard'
  | 'client-dashboard'
  | 'chatbot-demo'
  | 'call-simulator';

export type SellerTab =
  | 'overview'
  | 'clients'
  | 'agents'
  | 'add-client'
  | 'agent-builder'
  | 'branding'
  | 'pricing';

export type AgentType = 'calling' | 'chatbot';
export type RecordStatus = 'active' | 'paused' | 'draft';

export interface PlatformSettings {
  platformName: string;
  yearlyPlatformFee: number;
  includedClientSeats: number;
  extraSeatMonthlyFee: number;
  supportDomain: string;
  allowCustomDomains: boolean;
  defaultTrialDays: number;
}

export interface SellerAccount {
  id: string;
  agencyName: string;
  ownerName: string;
  email: string;
  customDomain: string;
  activeClients: number;
  activeAgents: number;
  monthlyBillingTotal: number;
  licenseStatus: RecordStatus;
  joinedDate: string;
}

export interface SellerBranding {
  agencyName: string;
  tagline: string;
  customDomain: string;
  supportEmail: string;
  primaryColor: string;
  accentStyle: 'cobalt' | 'navy' | 'steel';
  logoMonogram: string;
  widgetGreeting: string;
}

export interface PricingTier {
  id: string;
  name: string;
  audience: string;
  monthlyPrice: number;
  setupFee: number;
  includedMinutes: number;
  includedChats: number;
  agentLimit: number;
  isFeatured: boolean;
}

export interface BusinessClient {
  id: string;
  businessName: string;
  contactName: string;
  contactEmail: string;
  phone: string;
  niche: string;
  planId: string;
  monthlyRate: number;
  status: RecordStatus;
  createdAt: string;
}

export interface AIAgent {
  id: string;
  clientId: string;
  name: string;
  type: AgentType;
  voiceOrPersona: string;
  greetingMessage: string;
  systemGoal: string;
  businessHours: string;
  bookingUrl: string;
  status: RecordStatus;
  totalInteractions: number;
  conversionRate: number;
  lastUpdated: string;
}

export interface ChatMessage {
  id: string;
  sender: 'visitor' | 'agent';
  text: string;
  timestamp: string;
}

export interface TranscriptLine {
  id: string;
  speaker: 'Caller' | 'AI Agent';
  text: string;
  timecode: string;
}

export interface HubState {
  platformSettings: PlatformSettings;
  sellers: SellerAccount[];
  sellerBranding: SellerBranding;
  pricingTiers: PricingTier[];
  clients: BusinessClient[];
  agents: AIAgent[];
}
