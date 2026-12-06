// Industry templates for the agent builders (Phase 1.1).
// Selecting an industry prefills editable Voice Goal + Chatbot Goal text.
// "Let AI Suggest" is local template logic only — no API call is made.

export interface IndustryTemplate {
  name: string;
  voiceGoal: string;
  chatbotGoal: string;
  knowledge: string[];
}

export const INDUSTRIES: IndustryTemplate[] = [
  {
    name: 'Retail & E-commerce',
    voiceGoal: 'Answer calls about products, prices and delivery. Help callers place an order, check order status, and collect name, phone and address for delivery.',
    chatbotGoal: 'Answer product and price questions on the website, share delivery information, and collect order details with name, phone and address.',
    knowledge: [
      'Q: Delivery kitne din mein hoti hai? A: Shehar ke andar 1-2 din, doosre shehron mein 3-5 din lagte hain.',
      'Q: Payment kaise karun? A: Cash on delivery aur online payment dono available hain.',
      'Q: Return policy kya hai? A: 7 din ke andar unused product return ho sakta hai.',
    ],
  },
  {
    name: 'Healthcare & Medical',
    voiceGoal: 'Answer patient calls, share consultation fees and clinic timings, book appointments, and collect patient name, phone and preferred appointment date/time.',
    chatbotGoal: 'Answer fee and timing questions on the website, book appointments, and collect patient name, phone and appointment date/time.',
    knowledge: [
      'Q: Consultation fee kya hai? A: Consultation fee doctor ke hisaab se hoti hai, reception se confirm kar dein.',
      'Q: Timings kya hain? A: Clinic subah 10 baje se raat 10 baje tak khula hai.',
      'Q: Appointment kaise milegi? A: Naam, phone aur pasandeeda time bata dein, hum confirm kar dein ge.',
    ],
  },
  {
    name: 'Finance & Banking',
    voiceGoal: 'Answer calls about accounts, loans and services. Qualify callers politely and collect name, phone and the service they are interested in for a callback.',
    chatbotGoal: 'Answer general service questions, explain basic requirements, and collect name, phone and service requested for a callback.',
    knowledge: [
      'Q: Account kholne ke liye kya chahiye? A: CNIC aur ek recent bill chahiye hota hai.',
      'Q: Loan ki maloomat? A: Loan ki tafseel aapki income aur documents par depend karti hai, team callback par guide karegi.',
    ],
  },
  {
    name: 'Real Estate',
    voiceGoal: 'Answer calls about properties, prices and locations. Book site visits and collect name, phone, preferred area and visit date/time.',
    chatbotGoal: 'Answer property price and location questions, suggest matching options, and collect name, phone and visit date/time.',
    knowledge: [
      'Q: Visit kaise book karun? A: Apna naam, number aur pasandeeda din bata dein, hum visit confirm kar dein ge.',
      'Q: Prices kya hain? A: Prices area aur size par depend karti hain, team aapko matching options bhejegi.',
    ],
  },
  {
    name: 'Education & Training',
    voiceGoal: 'Answer calls about courses, fees and admissions. Book counselling sessions and collect name, phone and the course of interest.',
    chatbotGoal: 'Answer course, fee and timing questions, and collect name, phone and course requested for admission follow-up.',
    knowledge: [
      'Q: Admission kaise hoga? A: Form bhar dein, team aapko counselling ke liye call karegi.',
      'Q: Fees kya hain? A: Fees course par depend karti hai, tafseel counselling mein mil jayegi.',
    ],
  },
  {
    name: 'Hospitality & Travel',
    voiceGoal: 'Answer calls about rooms, packages and availability. Take reservations and collect name, phone, reservation date/time and party size.',
    chatbotGoal: 'Answer room and package questions, check availability requests, and collect name, phone, reservation date/time and party size.',
    knowledge: [
      'Q: Reservation kaise karun? A: Naam, number, date aur guests ki tadaad bata dein, hum confirm kar dein ge.',
      'Q: Check-in time kya hai? A: Check-in dopahar 2 baje se hai, check-out 12 baje tak.',
    ],
  },
  {
    name: 'Automotive',
    voiceGoal: 'Answer calls about services, repairs and prices. Book service appointments and collect name, phone, vehicle details and appointment date/time.',
    chatbotGoal: 'Answer service and price questions, book service appointments, and collect name, phone and service requested.',
    knowledge: [
      'Q: Service booking kaise hogi? A: Naam, number aur gaari ki tafseel bata dein, hum slot confirm kar dein ge.',
      'Q: Timings kya hain? A: Workshop subah 9 se shaam 7 tak khula hai, Sunday band.',
    ],
  },
  {
    name: 'Professional Services',
    voiceGoal: 'Answer calls, explain services briefly, book consultations, and collect name, phone, company name and the service requested.',
    chatbotGoal: 'Answer service questions, book consultations, and collect name, phone, company name and service requested.',
    knowledge: [
      'Q: Consultation kaise milegi? A: Naam, number aur apni requirement bata dein, hum time confirm kar dein ge.',
      'Q: Fees kya hain? A: Fees kaam ki type par depend karti hai, consultation mein exact quote mil jayega.',
    ],
  },
  {
    name: 'Technology & Software',
    voiceGoal: 'Answer calls about products and support. Book demos and collect name, phone, company name and what the caller wants to see.',
    chatbotGoal: 'Answer product questions, book demos, and collect name, phone, company name and service requested.',
    knowledge: [
      'Q: Demo kaise milega? A: Naam, number aur company bata dein, hum demo schedule kar dein ge.',
      'Q: Support timings? A: Support subah 9 se raat 9 tak available hai.',
    ],
  },
  {
    name: 'Food & Beverage',
    voiceGoal: 'Answer calls, take pickup orders, send the delivery link, confirm orders, and collect name, phone, order details and address for delivery.',
    chatbotGoal: 'Show menu highlights, answer price questions, take orders, and collect name, phone, order details and delivery address.',
    knowledge: [
      'Q: Order kaise karun? A: Apna order, naam aur number bata dein, hum confirm karke delivery link bhej dein ge.',
      'Q: Delivery time kitna hai? A: Aam tor par 40-60 minute lagte hain.',
      'Q: Timings kya hain? A: Hum dopahar 12 se raat 12 tak khule hain.',
    ],
  },
  {
    name: 'Fitness & Wellness',
    voiceGoal: 'Answer membership questions, book tours and classes, schedule consultations, share opening hours, and collect name, phone and appointment date/time.',
    chatbotGoal: 'Answer membership and class questions, book tours/consultations, and collect name, phone and appointment date/time.',
    knowledge: [
      'Q: Membership price kya hai? A: Monthly membership ki tafseel tour par mil jayegi, pehla tour free hai.',
      'Q: Timings kya hain? A: Subah 6 se raat 11 tak khule hain.',
      'Q: Tour kaise book karun? A: Naam, number aur pasandeeda time bata dein.',
    ],
  },
  {
    name: 'Legal Services',
    voiceGoal: 'Answer calls politely, explain consultation process, book appointments, and collect name, phone and a short note about the matter.',
    chatbotGoal: 'Answer general questions, book consultations, and collect name, phone and notes about the matter.',
    knowledge: [
      'Q: Consultation kaise hogi? A: Naam aur number bata dein, hum appointment confirm kar dein ge.',
      'Q: Fees kya hain? A: Fees case ki type par depend karti hai, consultation mein guide kar diya jayega.',
    ],
  },
  {
    name: 'Non-Profit',
    voiceGoal: 'Answer calls about programs and donations. Collect name, phone and how the caller wants to help or get help.',
    chatbotGoal: 'Answer program and donation questions, and collect name, phone and notes about the request.',
    knowledge: [
      'Q: Donation kaise dun? A: Aap bank transfer ya online donation kar sakte hain, tafseel team bhej degi.',
      'Q: Madad kaise milegi? A: Apna naam aur number chhod dein, team rabta karegi.',
    ],
  },
  {
    name: 'Media & Entertainment',
    voiceGoal: 'Answer calls about shows, bookings and services. Take booking requests and collect name, phone, date/time and party size.',
    chatbotGoal: 'Answer event and booking questions, and collect name, phone, reservation date/time and party size.',
    knowledge: [
      'Q: Booking kaise hogi? A: Naam, number, date aur guests bata dein, hum confirm kar dein ge.',
      'Q: Timings kya hain? A: Timings show ke hisaab se hoti hain, booking par confirm ho jayengi.',
    ],
  },
  {
    name: 'Other',
    voiceGoal: 'Answer calls politely, share basic business information, book appointments or take orders, and collect name and phone for follow-up.',
    chatbotGoal: 'Answer common questions, and collect name, phone and notes so the team can follow up.',
    knowledge: [
      'Q: Timings kya hain? A: Business timings team confirm kar degi, apna number chhod dein.',
      'Q: Rabta kaise hoga? A: Naam aur number bata dein, team jald call karegi.',
    ],
  },
];

export function industryTemplate(name: string): IndustryTemplate {
  return INDUSTRIES.find((i) => i.name === name) ?? INDUSTRIES[INDUSTRIES.length - 1];
}

// Local "Let AI Suggest" — a sensible goal from industry + business name.
// This is template logic in the browser, clearly labeled a suggestion in the UI.
export function suggestGoal(industry: string, businessName: string, kind: 'voice' | 'chat'): string {
  const t = industryTemplate(industry);
  const base = kind === 'voice' ? t.voiceGoal : t.chatbotGoal;
  const biz = businessName.trim();
  if (!biz) return base;
  return `For ${biz}: ${base.charAt(0).toLowerCase()}${base.slice(1)} Always be polite, confirm details back to the customer, and hand over to the team when unsure.`;
}

export function generateSystemPrompt(opts: {
  businessName: string;
  agentName: string;
  industry: string;
  voiceGoal: string;
  chatbotGoal: string;
  knowledge: string;
}): string {
  const facts = opts.knowledge
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12)
    .join('\n');
  return [
    `You are ${opts.agentName || 'the AI assistant'} for ${opts.businessName || 'this business'} (${opts.industry}).`,
    `Voice goal: ${opts.voiceGoal}`,
    `Chatbot goal: ${opts.chatbotGoal}`,
    'Answer only from the business facts below. If a fact is missing, say the team will confirm and collect the customer name and phone.',
    'Business facts:',
    facts || '(Business facts agent builder mein likhein.)',
    'Keep replies short, polite and helpful. Confirm bookings/orders back to the customer before finishing.',
  ].join('\n');
}
