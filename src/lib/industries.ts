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
      'Q: How long does delivery take shipping time? A: Delivery takes 1–2 days within the city and 3–5 days to other cities.',
      'Q: How can I pay payment methods? A: Cash on delivery and online payment are both available.',
      'Q: What is your return policy? A: Unused products can be returned within 7 days.',
    ],
  },
  {
    name: 'Healthcare & Medical',
    voiceGoal: 'Answer patient calls, share consultation fees and clinic timings, book appointments, and collect patient name, phone and preferred appointment date/time.',
    chatbotGoal: 'Answer fee and timing questions on the website, book appointments, and collect patient name, phone and appointment date/time.',
    knowledge: [
      'Q: What is the consultation fee price cost? A: The consultation fee depends on the doctor; please confirm with reception.',
      'Q: What are your timings hours opening times? A: The clinic is open from 10 am to 10 pm.',
      'Q: How can I book an appointment booking? A: Please share your name, phone number and preferred time, and we will confirm.',
    ],
  },
  {
    name: 'Finance & Banking',
    voiceGoal: 'Answer calls about accounts, loans and services. Qualify callers politely and collect name, phone and the service they are interested in for a callback.',
    chatbotGoal: 'Answer general service questions, explain basic requirements, and collect name, phone and service requested for a callback.',
    knowledge: [
      'Q: What do I need to open an account signup requirements? A: You will need your CNIC and a recent utility bill.',
      'Q: Loan information services? A: Loan details depend on your income and documents; our team will guide you on a callback.',
    ],
  },
  {
    name: 'Real Estate',
    voiceGoal: 'Answer calls about properties, prices and locations. Book site visits and collect name, phone, preferred area and visit date/time.',
    chatbotGoal: 'Answer property price and location questions, suggest matching options, and collect name, phone and visit date/time.',
    knowledge: [
      'Q: How can I book a visit booking appointment? A: Please share your name, number and preferred day, and we will confirm your visit.',
      'Q: What are your prices property rates location? A: Prices depend on the area and size; our team will send you matching options.',
    ],
  },
  {
    name: 'Education & Training',
    voiceGoal: 'Answer calls about courses, fees and admissions. Book counselling sessions and collect name, phone and the course of interest.',
    chatbotGoal: 'Answer course, fee and timing questions, and collect name, phone and course requested for admission follow-up.',
    knowledge: [
      'Q: How does admission signup work? A: Please fill in the form and our team will call you for counselling.',
      'Q: What are the fees price cost? A: Fees depend on the course; full details are shared during counselling.',
    ],
  },
  {
    name: 'Hospitality & Travel',
    voiceGoal: 'Answer calls about rooms, packages and availability. Take reservations and collect name, phone, reservation date/time and party size.',
    chatbotGoal: 'Answer room and package questions, check availability requests, and collect name, phone, reservation date/time and party size.',
    knowledge: [
      'Q: How can I make a reservation booking? A: Please share your name, number, date and number of guests, and we will confirm.',
      'Q: What are your check-in timings hours? A: Check-in is from 2 pm and check-out is by 12 noon.',
    ],
  },
  {
    name: 'Automotive',
    voiceGoal: 'Answer calls about services, repairs and prices. Book service appointments and collect name, phone, vehicle details and appointment date/time.',
    chatbotGoal: 'Answer service and price questions, book service appointments, and collect name, phone and service requested.',
    knowledge: [
      'Q: How can I book a service appointment booking? A: Please share your name, number and vehicle details, and we will confirm your slot.',
      'Q: What are your timings hours opening times? A: The workshop is open from 9 am to 7 pm and closed on Sundays.',
    ],
  },
  {
    name: 'Professional Services',
    voiceGoal: 'Answer calls, explain services briefly, book consultations, and collect name, phone, company name and the service requested.',
    chatbotGoal: 'Answer service questions, book consultations, and collect name, phone, company name and service requested.',
    knowledge: [
      'Q: How can I book a consultation appointment booking? A: Please share your name, number and your requirement, and we will confirm a time.',
      'Q: What are your fees price charges? A: Fees depend on the type of work; you will receive an exact quote during the consultation.',
    ],
  },
  {
    name: 'Technology & Software',
    voiceGoal: 'Answer calls about products and support. Book demos and collect name, phone, company name and what the caller wants to see.',
    chatbotGoal: 'Answer product questions, book demos, and collect name, phone, company name and service requested.',
    knowledge: [
      'Q: How can I get a demo trial? A: Please share your name, number and company, and we will schedule your demo.',
      'Q: What are your support timings hours? A: Support is available from 9 am to 9 pm.',
    ],
  },
  {
    name: 'Food & Beverage',
    voiceGoal: 'Answer calls, take pickup orders, send the delivery link, confirm orders, and collect name, phone, order details and address for delivery.',
    chatbotGoal: 'Show menu highlights, answer price questions, take orders, and collect name, phone, order details and delivery address.',
    knowledge: [
      'Q: How can I place an order booking? A: Please share your order, name and number; we will confirm and send you the delivery link.',
      'Q: How long does delivery take delivery time? A: Delivery usually takes 40–60 minutes.',
      'Q: What are your timings hours opening times? A: We are open from 12 noon to 12 midnight.',
    ],
  },
  {
    name: 'Fitness & Wellness',
    voiceGoal: 'Answer membership questions, book tours and classes, schedule consultations, share opening hours, and collect name, phone and appointment date/time.',
    chatbotGoal: 'Answer membership and class questions, book tours/consultations, and collect name, phone and appointment date/time.',
    knowledge: [
      'Q: What is the membership price fee cost? A: Full membership details are shared on your tour, and your first tour is free.',
      'Q: What are your timings hours opening times? A: We are open from 6 am to 11 pm.',
      'Q: How can I book a tour booking appointment? A: Please share your name, number and preferred time.',
    ],
  },
  {
    name: 'Legal Services',
    voiceGoal: 'Answer calls politely, explain consultation process, book appointments, and collect name, phone and a short note about the matter.',
    chatbotGoal: 'Answer general questions, book consultations, and collect name, phone and notes about the matter.',
    knowledge: [
      'Q: How can I book a consultation appointment booking? A: Please share your name and number, and we will confirm your appointment.',
      'Q: What are your fees price charges? A: Fees depend on the type of case; you will be guided during the consultation.',
    ],
  },
  {
    name: 'Non-Profit',
    voiceGoal: 'Answer calls about programs and donations. Collect name, phone and how the caller wants to help or get help.',
    chatbotGoal: 'Answer program and donation questions, and collect name, phone and notes about the request.',
    knowledge: [
      'Q: How can I donate donation payment? A: You can donate by bank transfer or online; our team will send you the details.',
      'Q: How can I get help support services? A: Please leave your name and number, and our team will contact you.',
    ],
  },
  {
    name: 'Media & Entertainment',
    voiceGoal: 'Answer calls about shows, bookings and services. Take booking requests and collect name, phone, date/time and party size.',
    chatbotGoal: 'Answer event and booking questions, and collect name, phone, reservation date/time and party size.',
    knowledge: [
      'Q: How can I make a booking reservation? A: Please share your name, number, date and number of guests, and we will confirm.',
      'Q: What are your timings hours show times? A: Timings depend on the show and will be confirmed at booking.',
    ],
  },
  {
    name: 'Salon & Beauty',
    voiceGoal: 'Answer calls about services, prices and timings. Book appointments and collect customer name, phone, service requested and preferred date/time.',
    chatbotGoal: 'Answer service and price questions on the website, book appointments, and collect customer name, phone, service requested and preferred date/time.',
    knowledge: [
      'Q: What are your prices charges rates? A: Prices depend on the service; our team will confirm the exact price for your booking.',
      'Q: What are your timings hours opening times? A: We are open from 11 am to 9 pm.',
      'Q: How can I book an appointment booking? A: Please share your name, phone number, service and preferred time, and we will confirm.',
    ],
  },
  {
    name: 'Other',
    voiceGoal: 'Answer calls politely, share basic business information, book appointments or take orders, and collect name and phone for follow-up.',
    chatbotGoal: 'Answer common questions, and collect name, phone and notes so the team can follow up.',
    knowledge: [
      'Q: What are your timings hours opening times? A: Our team will confirm business timings; please leave your number.',
      'Q: How can I contact you location address? A: Please share your name and number, and our team will call you shortly.',
    ],
  },
];

export function industryTemplate(name: string): IndustryTemplate {
  return INDUSTRIES.find((i) => i.name === name) ?? INDUSTRIES[INDUSTRIES.length - 1];
}

// Prospect demo knowledge (gap-hunt 2026-12-21x). A prospect demo is
// built for a business we know nothing about, so the industry
// template's concrete facts (timings, delivery days, return window,
// check-in times…) must never be presented as that business's own.
// Answers carrying a specific number are replaced with a clearly
// labelled sample placeholder; generic process answers ("share your
// name and number, we will confirm", "depends — the team will
// confirm") stay, and a header line tells the brain this is a
// sample demo whose real details the business confirms.
export function prospectDemoKnowledge(industry: string, businessName: string): string {
  const biz = businessName.trim() || 'this business';
  const lines = industryTemplate(industry).knowledge.map((line) => {
    const split = line.indexOf(' A: ');
    if (split < 0) return line;
    const question = line.slice(0, split);
    const answer = line.slice(split + 4);
    // Keep only generic process answers (collect details / depends /
    // team confirms). Anything asserting a concrete fact — a number,
    // an available payment method, a document requirement, a free
    // offer — is invented for this business, so it becomes sample.
    const processOnly = /\b(depends|share your|fill in|leave your|will confirm|will be confirmed|will guide|will call|will send you matching)\b/i.test(answer);
    if (processOnly && !/\d/.test(answer)) return line;
    return `${question} A: This is a sample demo answer — ${biz}'s real details will be confirmed by their team. Please share your name and number and they will confirm.`;
  });
  return [
    `Note: This is a sample demo for ${biz}. Sample answers are placeholders only — real prices, timings and policies are confirmed by ${biz}, never invented.`,
    ...lines,
  ].join('\n');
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

// Changing industry must never silently destroy goals/knowledge the
// seller already edited. A field is only replaced with the new
// industry template when it is empty or still exactly an unedited
// template/suggestion; anything else is the seller's own words and
// is kept (named in `kept` so the UI can say so honestly).
export function industryChangeUpdate(opts: {
  from: string;
  to: string;
  businessName?: string;
  voiceGoal: string;
  chatbotGoal: string;
  knowledge?: string;
}): { voiceGoal: string; chatbotGoal: string; knowledge?: string; kept: string[] } {
  const biz = opts.businessName ?? '';
  const unedited = (current: string, kind: 'voice' | 'chat') => {
    const cur = current.trim();
    if (!cur) return true;
    return INDUSTRIES.some((i) => cur === (kind === 'voice' ? i.voiceGoal : i.chatbotGoal)
      || cur === suggestGoal(i.name, biz, kind).trim());
  };
  const t = industryTemplate(opts.to);
  const kept: string[] = [];
  const voiceGoal = unedited(opts.voiceGoal, 'voice') ? t.voiceGoal : (kept.push('voice goal'), opts.voiceGoal);
  const chatbotGoal = unedited(opts.chatbotGoal, 'chat') ? t.chatbotGoal : (kept.push('chatbot goal'), opts.chatbotGoal);
  let knowledge = opts.knowledge;
  if (knowledge !== undefined) {
    const cur = knowledge.trim();
    const templateKnowledge = INDUSTRIES.some((i) => cur === i.knowledge.join('\n').trim());
    if (!cur || templateKnowledge) knowledge = t.knowledge.join('\n');
    else kept.push('knowledge');
  }
  return { voiceGoal, chatbotGoal, knowledge, kept };
}

export function generateSystemPrompt(opts: {
  businessName: string;
  agentName: string;
  industry: string;
  voiceGoal: string;
  chatbotGoal: string;
  knowledge: string;
}): string {
  const factLines = opts.knowledge
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  // Cap the prompt, but never silently: facts past the cap used to
  // vanish with no sign, so a price on line 13 was simply never in
  // the prompt the seller saw/copied. Say how many lines were left
  // out so the seller can trim or reorder the Knowledge Base.
  const FACT_LINE_CAP = 40;
  const facts = [
    ...factLines.slice(0, FACT_LINE_CAP),
    ...(factLines.length > FACT_LINE_CAP
      ? [`(Note for the seller: ${factLines.length - FACT_LINE_CAP} more Knowledge Base lines did not fit here — the first ${FACT_LINE_CAP} lines are included. Move the most important facts to the top.)`]
      : []),
  ].join('\n');
  return [
    `You are ${opts.agentName || 'the AI assistant'} for ${opts.businessName || 'this business'} (${opts.industry}).`,
    `Voice goal: ${opts.voiceGoal}`,
    `Chatbot goal: ${opts.chatbotGoal}`,
    'Answer only from the business facts below. If a fact is missing, say the team will confirm and collect the customer name and phone.',
    'Business facts:',
    facts || '(Write the business facts in the agent builder.)',
    'Keep replies short, polite and helpful. Confirm bookings/orders back to the customer before finishing.',
  ].join('\n');
}
