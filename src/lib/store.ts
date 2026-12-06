import type { Agent, AppState } from './types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from './types';
import { PLATFORM_NAME } from './config';
import { generateSystemPrompt, industryTemplate } from './industries';

const KEY = 'awsp_state_v1';

function seedAgent(partial: Partial<Agent> & Pick<Agent, 'id' | 'clientId' | 'name' | 'greeting' | 'knowledge'>, businessName: string): Agent {
  const industry = partial.industry ?? 'Other';
  const t = industryTemplate(industry);
  const voiceGoal = partial.voiceGoal ?? t.voiceGoal;
  const chatbotGoal = partial.chatbotGoal ?? t.chatbotGoal;
  return {
    voice: 'Female — Urdu/English (demo)',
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
    timezone: 'Asia/Karachi',
    language: 'English+Urdu mix',
    llmModel: 'GPT-4.1 (recommended)',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: structuredClone(DEFAULT_DATA_FIELDS),
    widget: structuredClone(DEFAULT_WIDGET),
    callsCount: 1,
    chatsCount: 0,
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
    timezone: a.timezone ?? 'Asia/Karachi',
    language: a.language ?? 'English+Urdu mix',
    llmModel: a.llmModel ?? 'GPT-4.1 (recommended)',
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
  },
  platformLeads: [
    {
      id: 'demo-plead-1',
      name: 'Demo Visitor',
      phone: '0300-5556667',
      interest: 'Landing demo agent se lead: seller banna hai (Demo)',
      at: '2026-12-06 12:00',
      demo: true,
    },
  ],
  sellers: [
    {
      id: 'demo-seller-1',
      name: 'Lahore Digital Agency (Demo)',
      email: 'seller1@demo.pk',
      status: 'active',
      clientCountDemo: 4,
      joinedAt: '2026-12-01',
      demo: true,
    },
    {
      id: 'demo-seller-2',
      name: 'Karachi Freelancer (Demo)',
      email: 'seller2@demo.pk',
      status: 'active',
      clientCountDemo: 2,
      joinedAt: '2026-12-03',
      demo: true,
    },
  ],
  clients: [
    {
      id: 'demo-salon',
      businessName: 'Glow Studio Salon (Demo)',
      type: 'salon',
      phone: '0300-0000001',
      city: 'Karachi',
      monthlyPrice: 15000,
      demo: true,
      createdAt: '2026-12-01',
    },
    {
      id: 'demo-clinic',
      businessName: 'Care Dental Clinic (Demo)',
      type: 'clinic',
      phone: '0300-0000002',
      city: 'Lahore',
      monthlyPrice: 20000,
      demo: true,
      createdAt: '2026-12-02',
    },
    {
      id: 'demo-restaurant',
      businessName: 'Spice Route Restaurant (Demo)',
      type: 'restaurant',
      phone: '0300-0000003',
      city: 'Karachi',
      monthlyPrice: 12000,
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
        industry: 'Fitness & Wellness',
        greeting: 'Assalam-o-Alaikum! Glow Studio Salon mein khush amdeed. Main aapki booking aur sawalon mein madad kar sakti hoon.',
        knowledge: [
          'Q: Haircut price kya hai? A: Haircut Rs. 800 se shuru hai, styling ke saath Rs. 1,200.',
          'Q: Bridal package? A: Bridal package Rs. 25,000 se shuru hai, trial makeup included hai.',
          'Q: Timings kya hain? A: Hum roz subah 11 baje se raat 9 baje tak khule hain, Sunday 12 baje se 8 baje tak.',
          'Q: Location kahan hai? A: Hum Gulshan-e-Iqbal, Karachi mein hain, main road par asaan parking hai.',
          'Q: Facial price? A: HydraFacial Rs. 4,500 hai, cleanup Rs. 1,500.',
        ].join('\n'),
      },
      'Glow Studio Salon (Demo)',
    ),
    seedAgent(
      {
        id: 'demo-agent-clinic',
        clientId: 'demo-clinic',
        name: 'Care Assistant',
        industry: 'Healthcare & Medical',
        greeting: 'Assalam-o-Alaikum! Care Dental Clinic mein khush amdeed. Appointment ya fees ke baare mein pooch sakte hain.',
        knowledge: [
          'Q: Consultation fee kya hai? A: Consultation fee Rs. 1,000 hai, pehli visit par X-ray alag se Rs. 500.',
          'Q: Timings? A: Clinic Monday se Saturday subah 10 se raat 10 tak khula hai.',
          'Q: Root canal price? A: Root canal Rs. 12,000 se shuru hai, daant ki halat par depend karta hai.',
          'Q: Location? A: Hum DHA Phase 5, Lahore mein hain.',
        ].join('\n'),
        voiceName: 'Echo',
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
      content: 'Q: Bridal season offer kya hai? A: Is month bridal booking par trial makeup bilkul free hai aur party makeup par 20% off hai.',
      url: '',
      enabled: true,
      demo: true,
    },
  ],
  prospects: [
    {
      id: 'demo-prospect-1',
      businessName: 'Rose Salon (Demo Prospect)',
      email: 'rose@demo.pk',
      industry: 'Fitness & Wellness',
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
      amount: 15000,
      method: 'JazzCash',
      status: 'Paid',
      at: '2026-12-03',
      demo: true,
    },
  ],
  chats: {},
  leads: [
    {
      id: 'demo-lead-1',
      clientId: 'demo-salon',
      agentId: 'demo-agent-salon',
      name: 'Ayesha (Demo)',
      phone: '0300-9998887',
      note: 'Widget demo se lead: bridal booking poochi thi.',
      collectedData: { name: 'Ayesha (Demo)', phone: '0300-9998887', service: 'Bridal package', appointment: 'Kal 4 baje' },
      at: '2026-12-05 18:25',
      demo: true,
    },
  ],
  support: [
    {
      id: 'demo-support-1',
      clientId: 'demo-salon',
      from: 'client',
      text: 'Demo support message: kya agent Sunday ki timings bhi bata sakta hai?',
      at: '2026-12-05 19:10',
    },
  ],
  calls: [
    {
      id: 'demo-call-1',
      clientId: 'demo-salon',
      caller: '0300-1112223 (Demo)',
      summary: 'Demo call: caller ne bridal package poocha, agent ne price aur trial ki maloomat di.',
      durationSec: 84,
      at: '2026-12-05 18:20',
      demo: true,
    },
    {
      id: 'demo-call-2',
      clientId: 'demo-clinic',
      caller: '0321-4445556 (Demo)',
      summary: 'Demo call: caller ne consultation fee poochi, agent ne fee aur timings bataye.',
      durationSec: 61,
      at: '2026-12-05 19:05',
      demo: true,
    },
  ],
};

export function loadState(): AppState {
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
      settings: parsed.settings ?? structuredClone(seed.settings),
      sellers: parsed.sellers ?? structuredClone(seed.sellers),
      platformLeads: parsed.platformLeads ?? structuredClone(seed.platformLeads),
      agents: parsed.agents.map((a) =>
        normalizeAgent(a, clients.find((c) => c.id === a.clientId)?.businessName ?? 'Business'),
      ),
      knowledgeSources: parsed.knowledgeSources ?? structuredClone(seed.knowledgeSources),
      prospects: parsed.prospects ?? structuredClone(seed.prospects),
      payments: parsed.payments ?? structuredClone(seed.payments),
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
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or unavailable — demo keeps working in memory
  }
}

export function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
