import type { Agent, AppState } from './types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from './types';
import { resolveGeminiModel } from './gemini';
import { PLATFORM_NAME, defaultTimezone } from './config';
import { generateSystemPrompt, industryTemplate } from './industries';
import { isRealMode } from './supabase';

const KEY = 'awsp_state_v1';

function seedAgent(partial: Partial<Agent> & Pick<Agent, 'id' | 'clientId' | 'name' | 'greeting' | 'knowledge'>, businessName: string): Agent {
  const industry = partial.industry ?? 'Other';
  const t = industryTemplate(industry);
  const voiceGoal = partial.voiceGoal ?? t.voiceGoal;
  const chatbotGoal = partial.chatbotGoal ?? t.chatbotGoal;
  return {
    voice: 'Female — English (demo)',
    llmKey: '',
    voiceKey: '',
    active: true,
    demo: true,
    industry,
    agentType: 'both',
    status: 'active',
    voiceGoal,
    chatbotGoal,
    firstMessage: partial.greeting,
    systemPrompt: generateSystemPrompt({
      businessName,
      agentName: partial.name,
      industry,
      voiceGoal,
      chatbotGoal,
      knowledge: partial.knowledge,
    }),
    personalityDefault: true,
    timezone: defaultTimezone(),
    language: 'English',
    llmModel: 'gemini-3.5-flash-lite',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: structuredClone(DEFAULT_DATA_FIELDS),
    widget: structuredClone(DEFAULT_WIDGET),
    callsCount: 1,
    chatsCount: 0,
    createdAt: new Date().toISOString().slice(0, 10),
    ...partial,
  };
}

// Fill Phase 1.1 fields on agents saved by older Phase 1 builds.
export function normalizeAgent(a: Agent, businessName: string): Agent {
  const industry = a.industry ?? 'Other';
  const t = industryTemplate(industry);
  const voiceGoal = a.voiceGoal ?? t.voiceGoal;
  const chatbotGoal = a.chatbotGoal ?? t.chatbotGoal;
  const status = a.status ?? (a.active ? 'active' : 'paused');
  return {
    ...a,
    // SECURITY (Batch 9): scrub any API key saved by an older build out of
    // this browser's stored state — keys are never stored in the browser.
    llmKey: '',
    voiceKey: '',
    industry,
    agentType: a.agentType ?? 'both',
    status,
    active: status === 'active',
    voiceGoal,
    chatbotGoal,
    firstMessage: a.firstMessage ?? a.greeting,
    systemPrompt:
      a.systemPrompt ??
      generateSystemPrompt({ businessName, agentName: a.name, industry, voiceGoal, chatbotGoal, knowledge: a.knowledge }),
    personalityDefault: a.personalityDefault ?? true,
    timezone: a.timezone ?? defaultTimezone(),
    language: a.language === 'English+Urdu mix' ? 'English' : a.language ?? 'English',
    llmModel: resolveGeminiModel(a.llmModel),
    responsiveness: a.responsiveness ?? 50,
    voiceProvider: a.voiceProvider ?? 'OpenAI',
    voiceName: a.voiceName ?? 'Alloy',
    dataFields: a.dataFields?.length ? a.dataFields : structuredClone(DEFAULT_DATA_FIELDS),
    widget: { ...structuredClone(DEFAULT_WIDGET), ...(a.widget ?? {}) },
    callsCount: a.callsCount ?? 0,
    chatsCount: a.chatsCount ?? 0,
  };
}

const seed: AppState = {
  brand: { name: PLATFORM_NAME, accent: '#111111', logoUrl: '' },
  settings: {
    yearlyFeePkr: 69900,
    foundingFeePkr: null,
    foundingLabel: 'Founding seller offer',
    phonePriceUsd: 5,
    domainPriceUsd: 1,
    usdPkrRate: 280, // sample/demo rate only — owner sets the real rate
    // Demo payment details (clearly labelled demo; owner edits them in the
    // owner dashboard). Support email stays blank by default.
    bankName: 'Demo Bank (Demo)',
    accountTitle: 'AW Tech Solutions (Demo)',
    iban: 'PK00 DEMO 0000 0000 0000 0000 (Demo)',
    jazzcash: '',
    easypaisa: '',
    supportEmail: null,
  },
  promoCodes: [
    {
      id: 'demo-promo-welcome10',
      code: 'WELCOME10',
      percentOff: 10,
      active: true,
      createdAt: '2026-12-06',
      demo: true,
    },
  ],
  paymentRequests: [
    {
      id: 'demo-payreq-1',
      name: 'Demo Applicant (Demo)',
      email: 'demo.applicant@example.com',
      phone: '+44 20 7946 1234567',
      promoCode: 'WELCOME10',
      discountPercent: 10,
      amountPkr: 62910,
      method: 'bank',
      receiptPath: 'demo-receipt.jpg',
      status: 'pending',
      note: null,
      whatsappNotifiedAt: null,
      at: '2026-12-06 12:30',
      demo: true,
    },
  ],
  platformLeads: [
    {
      id: 'demo-plead-1',
      name: 'Demo Visitor',
      phone: '+44 20 7946 5556667',
      interest: 'Lead from the landing demo agent: interested in becoming a seller (Demo)',
      at: '2026-12-06 12:00',
      demo: true,
    },
  ],
  sellers: [
    {
      id: 'demo-seller-1',
      name: 'Lahore Digital Agency (Demo)',
      email: 'seller1@example.com',
      phone: '+44 20 7946 1112223 (Demo)',
      status: 'active',
      clientCountDemo: 4,
      joinedAt: '2026-12-01',
      paidAt: '2026-12-01',
      expiresAt: '2027-12-01',
      demo: true,
    },
    {
      id: 'demo-seller-2',
      name: 'London Freelancer (Demo)',
      email: 'seller2@example.com',
      phone: '0321-4445556 (Demo)',
      status: 'active',
      clientCountDemo: 2,
      joinedAt: '2026-12-03',
      paidAt: '2026-12-03',
      expiresAt: '2027-12-03',
      demo: true,
    },
  ],
  clients: [
    {
      id: 'demo-salon',
      businessName: 'Glow Studio Salon (Demo)',
      type: 'salon',
      phone: '+44 20 7946 0000001',
      contactName: 'Glow Studio Owner (Demo)',
      contactEmail: 'glow@example.com',
      contactPhone: '+44 20 7946 0000001',
      city: 'London',
      monthlyPrice: 499,
      demo: true,
      createdAt: '2026-12-01',
    },
    {
      id: 'demo-clinic',
      businessName: 'Care Dental Clinic (Demo)',
      type: 'clinic',
      phone: '+44 20 7946 0000002',
      contactName: 'Care Dental Manager (Demo)',
      contactEmail: 'care@example.com',
      contactPhone: '+44 20 7946 0000002',
      city: 'Lahore',
      monthlyPrice: 499,
      demo: true,
      createdAt: '2026-12-02',
    },
    {
      id: 'demo-restaurant',
      businessName: 'Spice Route Restaurant (Demo)',
      type: 'restaurant',
      phone: '+44 20 7946 0000003',
      contactName: 'Spice Route Owner (Demo)',
      contactEmail: 'spice@example.com',
      contactPhone: '+44 20 7946 0000003',
      city: 'London',
      monthlyPrice: 399,
      demo: true,
      createdAt: '2026-12-03',
    },
  ],
  agents: [
    seedAgent(
      {
        id: 'demo-agent-salon',
        clientId: 'demo-salon',
        name: 'Glow Assistant',
        industry: 'Salon & Beauty',
        greeting: 'Hello! Welcome to Glow Studio Salon. I can help you with bookings and answer your questions.',
        knowledge: [
          'Q: What is the haircut price? A: Haircuts start at $25, or $40 with styling.',
          'Q: Bridal package? A: Bridal packages start at $499 and include a trial makeup session.',
          'Q: What are your opening hours? A: We are open daily from 11 AM to 9 PM, and on Sundays from 12 PM to 8 PM.',
          'Q: Where are you located? A: We are in Mayfair, London, on the main road with easy parking.',
          'Q: Facial price? A: HydraFacial is $120 and a cleanup is $45.',
        ].join('\n'),
        createdAt: '2026-12-06',
      },
      'Glow Studio Salon (Demo)',
    ),
    seedAgent(
      {
        id: 'demo-agent-clinic',
        clientId: 'demo-clinic',
        name: 'Care Assistant',
        industry: 'Healthcare & Medical',
        greeting: 'Hello! Welcome to Care Dental Clinic. Feel free to ask about appointments or fees.',
        knowledge: [
          'Q: What is the consultation fee? A: The consultation fee is $60; an X-ray on your first visit is $30.',
          'Q: Opening hours? A: The clinic is open Monday to Saturday, 10 AM to 10 PM.',
          'Q: Root canal price? A: Root canal treatment starts at $450, depending on the condition of the tooth.',
          'Q: Location? A: We are located in DHA Phase 5, Lahore.',
        ].join('\n'),
        voiceName: 'Echo',
        createdAt: '2026-12-02',
      },
      'Care Dental Clinic (Demo)',
    ),
  ],
  knowledgeSources: [
    {
      id: 'demo-source-1',
      agentId: 'demo-agent-salon',
      kind: 'text',
      title: 'Bridal season offer (Demo)',
      content: 'Q: What is the bridal season offer? A: This month, bridal bookings include a free trial makeup session, and party makeup is 20% off.',
      url: '',
      enabled: true,
      demo: true,
    },
  ],
  prospects: [
    {
      id: 'demo-prospect-1',
      businessName: 'Rose Salon (Demo Prospect)',
      email: 'rose@example.com',
      industry: 'Salon & Beauty',
      testAgentId: '',
      status: 'New',
      demo: true,
      createdAt: '2026-12-06',
    },
  ],
  payments: [
    {
      id: 'demo-payment-1',
      clientId: 'demo-salon',
      label: 'December monthly (Demo)',
      amount: 499,
      method: 'Bank',
      status: 'Paid',
      at: '2026-12-03',
      demo: true,
    },
  ],
  paymentLinks: [],
  bookings: [],
  phoneSetups: [],
  webhooks: [],
  referrals: [],
  chats: {},
  leads: [
    {
      id: 'demo-lead-1',
      clientId: 'demo-salon',
      agentId: 'demo-agent-salon',
      name: 'Ayesha (Demo)',
      phone: '+44 20 7946 9998887',
      note: 'Lead from the widget demo: asked about a bridal booking.',
      collectedData: { name: 'Ayesha (Demo)', phone: '+44 20 7946 9998887', service: 'Bridal package', appointment: 'Tomorrow at 4 PM' },
      at: '2026-12-05 18:25',
      demo: true,
    },
  ],
  support: [
    {
      id: 'demo-support-1',
      clientId: 'demo-salon',
      from: 'client',
      text: 'Demo support message: can the agent also share Sunday opening hours?',
      at: '2026-12-05 19:10',
    },
  ],
  calls: [
    {
      id: 'demo-call-1',
      clientId: 'demo-salon',
      caller: '+44 20 7946 1112223 (Demo)',
      summary: 'Demo call: the caller asked about the bridal package; the agent shared the price and trial details.',
      durationSec: 84,
      at: '2026-12-05 18:20',
      demo: true,
    },
    {
      id: 'demo-call-2',
      clientId: 'demo-clinic',
      caller: '0321-4445556 (Demo)',
      summary: 'Demo call: the caller asked about the consultation fee; the agent shared the fee and opening hours.',
      durationSec: 61,
      at: '2026-12-05 19:05',
      demo: true,
    },
  ],
};

// Fresh clone of the labelled demo seed (public demo dashboard sandbox).
export function demoSeedState(): AppState {
  return structuredClone(seed);
}

// Real mode starts empty: no demo sellers, leads, clients, or agents.
// Live data comes from Supabase (settings, owner lists, portal, test links).
export function emptyState(): AppState {
  return {
    brand: { name: PLATFORM_NAME, accent: '#111111', logoUrl: '' },
    settings: {
      yearlyFeePkr: 69900,
      foundingFeePkr: null,
      foundingLabel: 'Founding seller offer',
      phonePriceUsd: 5,
      domainPriceUsd: 1,
      usdPkrRate: null,
      bankName: null,
      accountTitle: null,
      iban: null,
      jazzcash: null,
      easypaisa: null,
      supportEmail: null,
    },
    promoCodes: [],
    paymentRequests: [],
    platformLeads: [],
    sellers: [],
    clients: [],
    agents: [],
    knowledgeSources: [],
    prospects: [],
    payments: [],
    paymentLinks: [],
    bookings: [],
    phoneSetups: [],
    webhooks: [],
    referrals: [],
    chats: {},
    leads: [],
    support: [],
    calls: [],
  };
}

export function loadState(): AppState {
  // Demo seed data is used ONLY when Supabase env vars are missing.
  if (isRealMode) return emptyState();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(seed);
    const parsed = JSON.parse(raw) as AppState;
    if (!parsed.clients || !parsed.agents) return structuredClone(seed);
    const clients = parsed.clients;
    // Fill fields added after first save so older demo data keeps working.
    return {
      ...structuredClone(seed),
      ...parsed,
      brand: { ...structuredClone(seed.brand), ...(parsed.brand ?? {}), accent: '#111111' },
      settings: { ...structuredClone(seed.settings), ...(parsed.settings ?? {}) },
      promoCodes: parsed.promoCodes ?? structuredClone(seed.promoCodes),
      paymentRequests: parsed.paymentRequests ?? structuredClone(seed.paymentRequests),
      sellers: parsed.sellers ?? structuredClone(seed.sellers),
      platformLeads: parsed.platformLeads ?? structuredClone(seed.platformLeads),
      agents: parsed.agents.map((a) =>
        normalizeAgent(a, clients.find((c) => c.id === a.clientId)?.businessName ?? 'Business'),
      ),
      knowledgeSources: parsed.knowledgeSources ?? structuredClone(seed.knowledgeSources),
      prospects: parsed.prospects ?? structuredClone(seed.prospects),
      payments: parsed.payments ?? structuredClone(seed.payments),
      paymentLinks: parsed.paymentLinks ?? structuredClone(seed.paymentLinks),
      bookings: parsed.bookings ?? [],
      phoneSetups: parsed.phoneSetups ?? [],
      webhooks: parsed.webhooks ?? [],
      referrals: parsed.referrals ?? [],
      leads: parsed.leads ?? structuredClone(seed.leads),
      support: parsed.support ?? structuredClone(seed.support),
      chats: parsed.chats ?? {},
      calls: parsed.calls ?? structuredClone(seed.calls),
    };
  } catch {
    return structuredClone(seed);
  }
}

export function saveState(state: AppState): void {
  // Real mode never persists local/demo state to the browser store.
  if (isRealMode) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or unavailable — demo keeps working in memory
  }
}

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
