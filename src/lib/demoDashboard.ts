import type { AppState } from './types';
import { demoSeedState, sampleAtStr, sampleDateStr, sampleDayLabel, sampleMonthName, sampleWeekdayAhead } from './store';
import { generateSystemPrompt, industryTemplate } from './industries';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from './types';

// Public demo dashboard (#/demo): a prospect opens it with no signup and
// explores a seller workspace filled with SAMPLE data only. Everything
// here is invented, clearly labelled "(Sample)", and lives only in the
// visitor's browser memory — no Supabase reads or writes, no real
// seller/owner data, and Reset restores this exact state.

export const DEMO_ROUTE = '#/demo';
export const DEMO_SELLER_NAME = 'Demo Seller (Sample)';
// Sample wallet story must match the sample usage story: the sample
// calls total 8 billed minutes (per-client whole minutes, as Usage
// shows), so inbound minutes charge 8 x $0.03 = $0.24 — not 62 minutes
// of calls that never appear. Dates are relative to the open day.
export const DEMO_WALLET_BALANCE_CENTS = 4412;
export const DEMO_WALLET_LEDGER = Object.freeze([
  { id: 'sample-wallet-1', label: 'Wallet top-up (Sample)', amountCents: 5000, balanceAfterCents: 5000, at: `Sample · ${sampleDayLabel(5)}` },
  { id: 'sample-wallet-2', label: 'Phone number rent (Sample)', amountCents: -500, balanceAfterCents: 4500, at: `Sample · ${sampleDayLabel(5)}` },
  { id: 'sample-wallet-3', label: 'Inbound call minutes — 8 min (Sample)', amountCents: -24, balanceAfterCents: 4476, at: `Sample · ${sampleDayLabel(0)}` },
  { id: 'sample-wallet-4', label: 'SMS messages (Sample)', amountCents: -64, balanceAfterCents: 4412, at: `Sample · ${sampleDayLabel(0)}` },
].map((row) => Object.freeze(row)));

export function buildDemoDashboardState(): AppState {
  const s = demoSeedState();
  const t = industryTemplate('Real Estate');
  // Sample brand in the builder itself, so no consumer can render the
  // real platform brand dressed up as a seller (DemoDashboard also
  // re-asserts it on Reset).
  s.brand = { name: DEMO_SELLER_NAME, accent: '#111111', logoUrl: '' };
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
    createdAt: sampleDateStr(2),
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
    createdAt: sampleDateStr(2),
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
    { id: 'demo-call-3', clientId: 'demo-realty', agentId: 'demo-agent-realty', caller: '+44 20 7946 3334445 (Sample)', summary: `Sample call: the caller booked a free home valuation for ${sampleWeekdayAhead(3)} morning.`, durationSec: 132, at: sampleAtStr(0, '10:15'), demo: true },
    { id: 'demo-call-4', clientId: 'demo-salon', agentId: 'demo-agent-salon', caller: '+44 20 7946 5556667 (Sample)', summary: 'Sample call: the caller moved a haircut appointment and asked about parking.', durationSec: 74, at: sampleAtStr(0, '12:40'), demo: true },
  );
  s.leads.push(
    { id: 'demo-lead-2', clientId: 'demo-clinic', agentId: 'demo-agent-clinic', status: 'contacted', name: 'Sample Patient', phone: '+44 20 7946 7778889', note: 'Sample lead: asked about root canal pricing.', collectedData: { name: 'Sample Patient', service: 'Root canal' }, at: sampleAtStr(0, '11:05'), demo: true },
    { id: 'demo-lead-3', clientId: 'demo-realty', agentId: 'demo-agent-realty', status: 'booked', name: 'Sample Seller', phone: '+44 20 7946 2223334', note: 'Sample lead: free valuation booked.', collectedData: { name: 'Sample Seller', service: 'Home valuation', appointment: `${sampleWeekdayAhead(3)} at 10 AM` }, at: sampleAtStr(0, '10:16'), demo: true },
  );
  s.bookings = [
    // Weekday computed ahead of today, so sample appointments are
    // always upcoming and match their leads whenever the demo opens.
    { id: 'demo-booking-1', clientId: 'demo-salon', agentId: 'demo-agent-salon', name: 'Ayesha (Sample)', phone: '+44 20 7946 9998887', service: 'Bridal package trial', appointment: `${sampleWeekdayAhead(1)} at 4 PM`, appointmentAt: null, status: 'confirmed', source: 'chat_widget', at: sampleAtStr(1, '18:25'), demo: true },
    { id: 'demo-booking-2', clientId: 'demo-realty', agentId: 'demo-agent-realty', name: 'Sample Seller', phone: '+44 20 7946 2223334', service: 'Home valuation', appointment: `${sampleWeekdayAhead(3)} at 10 AM`, appointmentAt: null, status: 'booked', source: 'test_call', at: sampleAtStr(0, '10:16'), demo: true },
    { id: 'demo-booking-3', clientId: 'demo-clinic', agentId: 'demo-agent-clinic', name: 'Sample Patient', phone: '+44 20 7946 7778889', service: 'Dental consultation', appointment: `${sampleWeekdayAhead(2)} at 11 AM`, appointmentAt: null, status: 'booked', source: 'chat_widget', at: sampleAtStr(0, '11:06'), demo: true },
  ];
  s.payments.push(
    { id: 'demo-payment-2', clientId: 'demo-clinic', label: `${sampleMonthName(3)} monthly (Sample)`, amount: 499, method: 'Bank', status: 'Paid', at: sampleDateStr(3), demo: true },
    { id: 'demo-payment-3', clientId: 'demo-realty', label: `${sampleMonthName(1)} monthly (Sample)`, amount: 599, method: 'Bank', status: 'Pending', at: sampleDateStr(1), demo: true },
  );
  s.paymentLinks = [
    { id: 'demo-link-1', token: 'sample-demo-link', sellerId: '', clientId: 'demo-realty', label: `${sampleMonthName(1)} monthly (Sample)`, amountPkr: 599, currency: 'USD', method: 'Bank', status: 'active', createdAt: sampleDateStr(1), demo: true },
  ];
  s.phoneSetups = [
    { id: 'demo-phone-1', clientId: 'demo-salon', agentId: 'demo-agent-salon', kind: 'new', country: 'United Kingdom', status: 'setup_pending', createdAt: sampleDateStr(2), demo: true },
  ];
  s.prospects.push(
    // 'New', not 'Demo Sent': no demo agent/test link exists for this
    // prospect, so claiming a demo was sent contradicted the row's own
    // "Create demo" action.
    { id: 'demo-prospect-2', businessName: 'Sample Gym (Sample Prospect)', email: 'gym@example.com', city: 'London', industry: 'Fitness & Wellness', testAgentId: '', status: 'New', demo: true, createdAt: sampleDateStr(1) },
  );
  // Align the seed salon lead with booking-1's weekday so lead and
  // booking tell one story on any open date.
  for (const l of s.leads) {
    if (l.id === 'demo-lead-1' && l.collectedData) l.collectedData = { ...l.collectedData, appointment: `${sampleWeekdayAhead(1)} at 4 PM` };
  }
  s.chats = {
    'demo-salon': [
      { role: 'user', text: 'How much is a bridal package? (Sample chat)', at: sampleAtStr(1, '18:20') },
      { role: 'agent', text: 'Bridal packages start at $499 and include a trial makeup session. Would you like to book a trial? (Sample)', at: sampleAtStr(1, '18:20') },
    ],
    'demo-clinic': [
      { role: 'user', text: 'What is the consultation fee? (Sample chat)', at: sampleAtStr(0, '11:04') },
      { role: 'agent', text: 'The consultation fee is $60. Would you like me to book an appointment? (Sample)', at: sampleAtStr(0, '11:04') },
    ],
    'demo-realty': [
      { role: 'user', text: 'Do you offer free valuations? (Sample chat)', at: sampleAtStr(0, '10:10') },
      { role: 'agent', text: `Yes, home valuations are free and take about 30 minutes. Shall I book one for ${sampleWeekdayAhead(3)}? (Sample)`, at: sampleAtStr(0, '10:10') },
    ],
  };
  return s;
}
