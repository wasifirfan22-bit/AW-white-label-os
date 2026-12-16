import type { AppState } from './types';
import { demoSeedState } from './store';
import { generateSystemPrompt, industryTemplate } from './industries';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from './types';

// Public demo dashboard (#/demo): a prospect opens it with no signup and
// explores a seller workspace filled with SAMPLE data only. Everything
// here is invented, clearly labelled "(Sample)", and lives only in the
// visitor's browser memory — no Supabase reads or writes, no real
// seller/owner data, and Reset restores this exact state.

export const DEMO_ROUTE = '#/demo';
export const DEMO_SELLER_NAME = 'Demo Seller (Sample)';
export const DEMO_WALLET_BALANCE_CENTS = 4250;
export const DEMO_WALLET_LEDGER = [
  { id: 'sample-wallet-1', label: 'Wallet top-up (Sample)', amountCents: 5000, balanceAfterCents: 5000, at: 'Sample · Dec 1' },
  { id: 'sample-wallet-2', label: 'Phone number rent (Sample)', amountCents: -500, balanceAfterCents: 4500, at: 'Sample · Dec 1' },
  { id: 'sample-wallet-3', label: 'Inbound call minutes (Sample)', amountCents: -186, balanceAfterCents: 4314, at: 'Sample · Dec 5' },
  { id: 'sample-wallet-4', label: 'SMS messages (Sample)', amountCents: -64, balanceAfterCents: 4250, at: 'Sample · Dec 6' },
] as const;

export function buildDemoDashboardState(): AppState {
  const s = demoSeedState();
  const t = industryTemplate('Real Estate');
  s.brand = { name: 'AW White Label Hub', accent: '#111111', logoUrl: '' };
  // No owner/platform records in the public demo sandbox.
  s.sellers = [];
  s.paymentRequests = [];
  s.platformLeads = [];
  s.promoCodes = [];

  s.clients.push({
    id: 'demo-realty',
    businessName: 'Harbour Homes Realty (Sample)',
    type: 'other',
    phone: '+44 20 7946 0000004',
    contactName: 'Harbour Homes Owner (Sample)',
    contactEmail: 'harbour@example.com',
    contactPhone: '+44 20 7946 0000004',
    city: 'London',
    monthlyPrice: 599,
    demo: true,
    status: 'active',
    createdAt: '2026-12-04',
  });
  for (const c of s.clients) c.status = 'active';

  const knowledge = [
    'Q: Do you offer free valuations? A: Yes, home valuations are free and take about 30 minutes.',
    'Q: What areas do you cover? A: We cover central and west London.',
    'Q: Opening hours? A: Monday to Saturday, 9 AM to 6 PM.',
  ].join('\n');
  s.agents.push({
    id: 'demo-agent-realty',
    clientId: 'demo-realty',
    name: 'Harbour Assistant',
    greeting: 'Hello! Welcome to Harbour Homes Realty. I can book a free valuation or answer your questions.',
    knowledge,
    voice: 'Female — English (demo)',
    llmKey: '',
    voiceKey: '',
    active: true,
    demo: true,
    industry: 'Real Estate',
    agentType: 'both',
    status: 'active',
    voiceGoal: t.voiceGoal,
    chatbotGoal: t.chatbotGoal,
    firstMessage: 'Hello! Welcome to Harbour Homes Realty. I can book a free valuation or answer your questions.',
    systemPrompt: generateSystemPrompt({ businessName: 'Harbour Homes Realty (Sample)', agentName: 'Harbour Assistant', industry: 'Real Estate', voiceGoal: t.voiceGoal, chatbotGoal: t.chatbotGoal, knowledge }),
    personalityDefault: true,
    timezone: 'Europe/London',
    language: 'English',
    llmModel: 'gemini-3.5-flash-lite',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: structuredClone(DEFAULT_DATA_FIELDS),
    widget: structuredClone(DEFAULT_WIDGET),
    callsCount: 1,
    chatsCount: 1,
    createdAt: '2026-12-04',
  });
  // Counters match the sample call/chat records below exactly, so the
  // dashboard, portal Usage and the Chats/Calls lists tell one story.
  const counts: Record<string, [number, number]> = {
    'demo-agent-salon': [2, 1],
    'demo-agent-clinic': [1, 1],
  };
  for (const a of s.agents) {
    const c = counts[a.id];
    if (c) { a.callsCount = c[0]; a.chatsCount = c[1]; }
  }

  s.calls.push(
    { id: 'demo-call-3', clientId: 'demo-realty', agentId: 'demo-agent-realty', caller: '+44 20 7946 3334445 (Sample)', summary: 'Sample call: the caller booked a free home valuation for Saturday morning.', durationSec: 132, at: '2026-12-06 10:15', demo: true },
    { id: 'demo-call-4', clientId: 'demo-salon', agentId: 'demo-agent-salon', caller: '+44 20 7946 5556667 (Sample)', summary: 'Sample call: the caller moved a haircut appointment and asked about parking.', durationSec: 74, at: '2026-12-06 12:40', demo: true },
  );
  s.leads.push(
    { id: 'demo-lead-2', clientId: 'demo-clinic', agentId: 'demo-agent-clinic', status: 'contacted', name: 'Sample Patient', phone: '+44 20 7946 7778889', note: 'Sample lead: asked about root canal pricing.', collectedData: { name: 'Sample Patient', service: 'Root canal' }, at: '2026-12-06 11:05', demo: true },
    { id: 'demo-lead-3', clientId: 'demo-realty', agentId: 'demo-agent-realty', status: 'booked', name: 'Sample Seller', phone: '+44 20 7946 2223334', note: 'Sample lead: free valuation booked.', collectedData: { name: 'Sample Seller', service: 'Home valuation', appointment: 'Saturday at 10 AM' }, at: '2026-12-06 10:16', demo: true },
  );
  s.bookings = [
    { id: 'demo-booking-1', clientId: 'demo-salon', agentId: 'demo-agent-salon', name: 'Ayesha (Sample)', phone: '+44 20 7946 9998887', service: 'Bridal package trial', appointment: 'Tomorrow at 4 PM', appointmentAt: null, status: 'confirmed', source: 'chat_widget', at: '2026-12-05 18:25', demo: true },
    { id: 'demo-booking-2', clientId: 'demo-realty', agentId: 'demo-agent-realty', name: 'Sample Seller', phone: '+44 20 7946 2223334', service: 'Home valuation', appointment: 'Saturday at 10 AM', appointmentAt: null, status: 'booked', source: 'test_call', at: '2026-12-06 10:16', demo: true },
    { id: 'demo-booking-3', clientId: 'demo-clinic', agentId: 'demo-agent-clinic', name: 'Sample Patient', phone: '+44 20 7946 7778889', service: 'Dental consultation', appointment: 'Monday at 11 AM', appointmentAt: null, status: 'booked', source: 'chat_widget', at: '2026-12-06 11:06', demo: true },
  ];
  s.payments.push(
    { id: 'demo-payment-2', clientId: 'demo-clinic', label: 'December monthly (Sample)', amount: 499, method: 'Bank', status: 'Paid', at: '2026-12-03', demo: true },
    { id: 'demo-payment-3', clientId: 'demo-realty', label: 'December monthly (Sample)', amount: 599, method: 'Bank', status: 'Pending', at: '2026-12-05', demo: true },
  );
  s.paymentLinks = [
    { id: 'demo-link-1', token: 'sample-demo-link', sellerId: '', clientId: 'demo-realty', label: 'December monthly (Sample)', amountPkr: 599, currency: 'USD', method: 'Bank', status: 'active', createdAt: '2026-12-05', demo: true },
  ];
  s.phoneSetups = [
    { id: 'demo-phone-1', clientId: 'demo-salon', agentId: 'demo-agent-salon', kind: 'new', country: 'United Kingdom', status: 'setup_pending', createdAt: '2026-12-04', demo: true },
  ];
  s.prospects.push(
    { id: 'demo-prospect-2', businessName: 'Sample Gym (Sample Prospect)', email: 'gym@example.com', city: 'London', industry: 'Fitness & Wellness', testAgentId: '', status: 'Demo Sent', demo: true, createdAt: '2026-12-05' },
  );
  s.chats = {
    'demo-salon': [
      { role: 'user', text: 'How much is a bridal package? (Sample chat)', at: '2026-12-05 18:20' },
      { role: 'agent', text: 'Bridal packages start at $499 and include a trial makeup session. Would you like to book a trial? (Sample)', at: '2026-12-05 18:20' },
    ],
    'demo-clinic': [
      { role: 'user', text: 'What is the consultation fee? (Sample chat)', at: '2026-12-06 11:04' },
      { role: 'agent', text: 'The consultation fee is $60. Would you like me to book an appointment? (Sample)', at: '2026-12-06 11:04' },
    ],
    'demo-realty': [
      { role: 'user', text: 'Do you offer free valuations? (Sample chat)', at: '2026-12-06 10:10' },
      { role: 'agent', text: 'Yes, home valuations are free and take about 30 minutes. Shall I book one for Saturday? (Sample)', at: '2026-12-06 10:10' },
    ],
  };
  return s;
}
