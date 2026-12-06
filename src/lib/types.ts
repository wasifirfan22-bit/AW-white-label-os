export type BusinessType = 'salon' | 'clinic' | 'restaurant' | 'gym' | 'other';

export interface Client {
  id: string;
  businessName: string;
  type: BusinessType;
  phone: string;
  city: string;
  monthlyPrice: number; // PKR, seller sets this
  demo: boolean;
  createdAt: string;
}

export interface Agent {
  id: string;
  clientId: string;
  name: string;
  greeting: string;
  knowledge: string; // one fact per line, or "Q: ... A: ..." lines
  voice: string;
  llmKey: string; // demo only, localStorage
  voiceKey: string; // demo only, localStorage
  active: boolean;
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
  name: string;
  phone: string;
  note: string;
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
}

export interface SellerAccount {
  id: string;
  name: string;
  email: string;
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
  clients: Client[];
  agents: Agent[];
  chats: Record<string, ChatMessage[]>; // by clientId
  calls: DemoCall[];
  leads: Lead[];
  support: SupportMessage[];
}
