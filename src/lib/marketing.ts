// Public marketing content for AW White Label Hub — our own words,
// our own brand. Prices are never hard-coded here: pages receive the
// live platform settings and read the same fee source as landing,
// pricing and checkout (effectiveYearlyFee in config.ts), so the FAQ,
// calculator and pricing page can never disagree.

export type MarketingSlug =
  | 'white-label'
  | 'platform-overview'
  | 'ai-call-agents'
  | 'website-chatbots'
  | 'ai-powered-landing-page'
  | 'client-portal'
  | 'how-it-works'
  | 'use-cases'
  | 'ai-voice-library'
  | 'ai-integrations'
  | 'income-calculator'
  | 'faq'
  | 'affiliate'
  | 'playbook'
  | 'sales-resources'
  | 'learn-more'
  | 'help'
  | 'tutorials'
  | 'support'
  | 'community'
  | 'terms'
  | 'privacy'
  | 'refund-policy'
  | 'cookie-policy'
  | 'acceptable-use'
  | 'data-processing';

export const MARKETING_SLUGS: MarketingSlug[] = [
  'white-label', 'platform-overview', 'ai-call-agents', 'website-chatbots',
  'ai-powered-landing-page', 'client-portal', 'how-it-works', 'use-cases',
  'ai-voice-library', 'ai-integrations', 'income-calculator', 'faq',
  'affiliate', 'playbook', 'sales-resources', 'learn-more', 'help',
  'tutorials', 'support', 'community',
  'terms', 'privacy', 'refund-policy', 'cookie-policy', 'acceptable-use',
  'data-processing',
];

export function isMarketingSlug(v: string): v is MarketingSlug {
  return (MARKETING_SLUGS as string[]).includes(v);
}

// Friendly aliases people actually type/share. They resolve to the one
// canonical page so content never forks (legal aliases included).
export const MARKETING_ALIASES: Record<string, MarketingSlug> = {
  'terms-of-service': 'terms',
  'privacy-policy': 'privacy',
  refund: 'refund-policy',
  refunds: 'refund-policy',
  cookies: 'cookie-policy',
  'acceptable-use-policy': 'acceptable-use',
  dpa: 'data-processing',
  'data-processing-addendum': 'data-processing',
  affiliates: 'affiliate',
  referrals: 'affiliate',
  resources: 'sales-resources',
  guides: 'playbook',
  guide: 'playbook',
  learn: 'learn-more',
  'help-center': 'help',
  'help-centre': 'help',
  tutorial: 'tutorials',
  videos: 'tutorials',
  contact: 'support',
  'contact-us': 'support',
  'seller-community': 'community',
};

export function resolveMarketingSlug(v: string): MarketingSlug | null {
  const key = v.trim().toLowerCase();
  if (isMarketingSlug(key)) return key;
  return MARKETING_ALIASES[key] ?? null;
}

export interface MarketingSection { heading: string; body: string; bullets?: string[] }
export interface MarketingPage {
  slug: MarketingSlug;
  eyebrow: string;
  title: string;
  intro: string;
  sections: MarketingSection[];
}

export const MARKETING_PAGES: Record<string, MarketingPage> = {
  'white-label': {
    slug: 'white-label', eyebrow: 'White label', title: 'Your name on the door. Our engine inside.',
    intro: 'You sell AI agents as your own product. Clients see your brand, your prices and your support — never ours.',
    sections: [
      { heading: 'Branded everywhere it matters', body: 'Your dashboard, client portal, landing page, payment pages and test links carry your business name, logo and accent colour.', bullets: ['Seller dashboard under your brand', 'Client portal under your brand', 'Your own landing page to win clients', 'Payment links in your name'] },
      { heading: 'You set the prices', body: 'Charge each client what your market supports — monthly, yearly or per package. The platform fee you pay us stays the same however many clients you sign.' },
      { heading: 'Custom domain', body: 'Run your seller pages on your own domain. Domain routing is Setup pending until it is switched on for your account; the platform pages work from day one.' },
    ],
  },
  'platform-overview': {
    slug: 'platform-overview', eyebrow: 'Platform overview', title: 'One dashboard to build, sell and manage agents.',
    intro: 'Everything a seller needs in one place: build agents, onboard clients, take payments and watch results.',
    sections: [
      { heading: 'Build', body: 'Create a call agent, a website chatbot, or both — from a website link, pasted text or your own knowledge files. One trained brain answers on voice and chat, grounded in the business prices and timings you enter.', bullets: ['Agent builder with knowledge base', 'Chatbot builder with live preview', 'Test links before you publish'] },
      { heading: 'Sell', body: 'A branded landing page, demo links, payment links and a prospects tracker help you turn conversations into paying clients.' },
      { heading: 'Manage', body: 'Clients, leads, bookings, conversations, usage and billing sit in one dashboard. Clients get their own portal, so they never see another client’s data.' },
    ],
  },
  'ai-call-agents': {
    slug: 'ai-call-agents', eyebrow: 'AI call agents', title: 'An agent that answers, qualifies and books.',
    intro: 'Your clients’ callers reach a polite AI receptionist that knows the business, answers from its real prices and timings, and books appointments field by field. Browser test calls work today; real phone calls are Setup pending until telephony is connected.',
    sections: [
      { heading: 'Grounded answers', body: 'The agent answers from the knowledge you train it on. If it does not know, it says so and takes a name and number instead of inventing an answer.' },
      { heading: 'Bookings and leads', body: 'Appointments land in the calendar view; every enquiry becomes a lead with contact details your client can follow up.' },
      { heading: 'Phone numbers and minutes', body: 'Buy a number once, then pay per minute from a wallet — number rent and call minutes are billed separately from the yearly platform fee. Real phone calls are Setup pending until telephony is connected for your account; test calls work in the browser today.' },
    ],
  },
  'website-chatbots': {
    slug: 'website-chatbots', eyebrow: 'Website chatbots', title: 'A chatbot that sells while the site sleeps.',
    intro: 'Add a chat widget to any client website. It answers questions, captures leads and books appointments using the same trained brain as the call agent.',
    sections: [
      { heading: 'Fully editable', body: 'Greeting, personality, goals, colours, position, offline message and lead-capture behaviour are all yours to set, with a live preview over the client’s real website.' },
      { heading: 'Simple to install', body: 'One embed snippet, or a direct link. Conversations and leads appear in the dashboard and the client portal.' },
    ],
  },
  'ai-powered-landing-page': {
    slug: 'ai-powered-landing-page', eyebrow: 'AI landing page', title: 'A landing page that demos itself.',
    intro: 'Your seller landing page lets a prospect talk to a demo agent and picture it answering for their business — before you ever get on a call.',
    sections: [
      { heading: 'Prospects build their own demo', body: 'A visitor picks their industry, adds their business name, website and goal, and tries a sandbox demo agent and chatbot under your brand — right on the page, no signup.' },
      { heading: 'Honest about the sandbox', body: 'The demo answers from starter knowledge for that industry, not from reading the visitor’s website, and it says so. Nothing is sent anywhere unless the visitor chooses to contact you or create an account.' },
    ],
  },
  'client-portal': {
    slug: 'client-portal', eyebrow: 'Client portal', title: 'Every client gets their own front door.',
    intro: 'Clients sign in to a portal under your brand to see their agents, calls, chats, leads, bookings and billing — and nothing belonging to anyone else.',
    sections: [
      { heading: 'Clear for non-technical owners', body: 'Plain screens, real numbers: enquiries captured, appointments booked, payments due.' },
      { heading: 'Support built in', body: 'Clients message you from inside the portal; you reply from your dashboard.' },
    ],
  },
  'how-it-works': {
    slug: 'how-it-works', eyebrow: 'How it works', title: 'From sign-up to first client in seven steps.',
    intro: 'No software to build and nothing to install. This is the whole journey:',
    sections: [
      { heading: 'The seven steps', body: '', bullets: [
        '1. Create your seller account and pay the yearly platform fee by bank transfer — it activates once we verify your payment.',
        '2. Add your brand — name, logo and colour.',
        '3. Build a demo agent from a prospect’s website link.',
        '4. Send the demo and let the prospect talk to it.',
        '5. Agree your price and send a payment link.',
        '6. Onboard the client into their own portal and publish their agent.',
        '7. Watch leads, bookings and usage from your dashboard, and repeat.',
      ] },
    ],
  },
  'use-cases': {
    slug: 'use-cases', eyebrow: 'Use cases', title: 'Built for businesses that live on enquiries.',
    intro: 'Any business that misses calls or answers the same questions all day is a candidate:',
    sections: [
      { heading: 'Where it earns its keep', body: '', bullets: ['Clinics and dentists — appointment booking and timings', 'Salons and barbers — services, prices and chair bookings', 'Restaurants — menus, hours and reservations', 'Real estate — viewing requests and lead capture', 'Gyms and studios — membership questions and trials', 'Home services — quotes, call-backs and job bookings'] },
    ],
  },
  'ai-voice-library': {
    slug: 'ai-voice-library', eyebrow: 'Voice library', title: 'Pick a voice that fits the business.',
    intro: 'Choose the agent’s voice and speaking style in the builder, and preview it before you publish.',
    sections: [
      { heading: 'Preview before you publish', body: 'Hear the greeting and answers in the test call, adjust the voice, greeting and tone, then publish when it sounds right.' },
      { heading: 'Honest status', body: 'Browser test calls work today. Real phone-call voices go live when telephony is connected for your account — Setup pending until then.' },
    ],
  },
  'ai-integrations': {
    slug: 'ai-integrations', eyebrow: 'Integrations', title: 'Connects to the tools around it.',
    intro: 'The platform is designed to sit inside a seller’s existing workflow, not replace it.',
    sections: [
      { heading: 'Available now', body: '', bullets: ['Website embed widget for any site', 'Webhooks for lead and booking events', 'Calendar export for bookings', 'Your own Gemini API key (bring your own key)', 'CSV export of leads and contacts'] },
      { heading: 'Setup pending', body: 'Real phone calls, WhatsApp Business messaging, card checkout and live calendar sync switch on when the provider accounts are connected. We label them Setup pending rather than pretend they are live.' },
    ],
  },
  affiliate: {
    slug: 'affiliate', eyebrow: 'Affiliate', title: 'Refer sellers. Get credited honestly.',
    intro: 'Every seller account includes a referral link. Share it, and referred signups are recorded against your account when their payment is verified.',
    sections: [
      { heading: 'How it works', body: '', bullets: ['Copy your referral link from the dashboard Referrals tab', 'The link tags the checkout — the buyer pays the normal yearly fee', 'When we verify their payment, the referral shows in your dashboard'] },
      { heading: 'Commission, plainly', body: 'Commission uses the rate set by the platform owner at verification time. If no rate is set, no commission is promised — we will never advertise a percentage we have not actually set. Payout method and timing are agreed with us directly on WhatsApp.' },
      { heading: 'Fair promotion', body: 'Promote honestly: no invented earnings, no fake discounts, no impersonating the platform. Referrals from misleading promotion can be removed.' },
    ],
  },
  playbook: {
    slug: 'playbook', eyebrow: 'Seller playbook', title: 'A simple way to land your first clients.',
    intro: 'No hype — the same steps the platform is built around, in order.',
    sections: [
      { heading: 'Pick one niche first', body: 'Clinics, salons, restaurants or home services — businesses that live on calls and bookings. One niche means one demo, one price story, faster learning.' },
      { heading: 'Lead with their pain, not the product', body: 'Missed calls after hours, the same price questions all day, bookings lost in chat threads. Name the daily loss, then show the agent fixing it.' },
      { heading: 'Demo before you pitch price', body: 'Build a demo agent for the prospect, send the test link, and let them talk to it. A working demo answers objections a brochure cannot.' },
      { heading: 'Price against one customer', body: 'If one extra booking a month covers your fee, say exactly that. Use the income calculator for your own maths — it is an example, not a promise.' },
      { heading: 'Onboard cleanly', body: 'Payment link, client portal, agent trained on their real prices and timings. Check the first leads and bookings with them in week one.' },
    ],
  },
  'sales-resources': {
    slug: 'sales-resources', eyebrow: 'Sales resources', title: 'Everything you need to sell with confidence.',
    intro: 'Guides and tools already inside your seller account — no extra purchase.',
    sections: [
      { heading: 'Inside your dashboard', body: '', bullets: ['Demo builder and shareable test links for prospects', 'Prospects tracker so follow-ups do not get lost', 'Tutorial videos for setup, demos, payments and phone numbers', 'Income calculator and FAQ for pricing conversations'] },
      { heading: 'Start here', body: 'Read the playbook, watch the “Send a demo and close” tutorial, then build one demo for a real prospect in your niche.' },
    ],
  },
  'learn-more': {
    slug: 'learn-more', eyebrow: 'Learn more', title: 'See it working before you decide.',
    intro: 'Honest ways to judge the platform before you buy.',
    sections: [
      { heading: 'Buy and start selling', body: 'Take the yearly seller account; once your payment is verified and the account is activated, your branded dashboard is ready. Inside, you build demo agents for your own clients and send them test links.' },
      { heading: 'Talk to Ava', body: 'Ava is our demo assistant on the home page. She explains the seller offer, the yearly fee and what your agents can do for clients. She is a demo — answers are grounded in the platform details we gave her. Demo agents for your own clients are built inside your seller account.' },
      { heading: 'Read the plain answers', body: 'The FAQ and pricing page state the yearly fee, the optional extras, and exactly what is still Setup pending.' },
    ],
  },
  help: {
    slug: 'help', eyebrow: 'Help', title: 'Help, without the runaround.',
    intro: 'Most setup questions are answered in the tutorials and FAQ. For anything else, a human is one message away.',
    sections: [
      { heading: 'Self-serve first', body: '', bullets: ['Tutorials — short videos for each setup step', 'FAQ — pricing, phone numbers, domains, exports and refunds', 'Income calculator — example maths with costs included'] },
      { heading: 'Still stuck?', body: 'Message us on WhatsApp from the site footer, or use the Support page. Tell us your account email and what you clicked — screenshots help us fix it faster.' },
    ],
  },
  tutorials: {
    slug: 'tutorials', eyebrow: 'Tutorials', title: 'Short videos, one job each.',
    intro: 'The same tutorial videos that live inside the seller dashboard, listed here so you know what guidance is included.',
    sections: [
      { heading: 'Included tutorials', body: '', bullets: ['Create your first agent', 'Send a demo and close', 'Add the chatbot to a website', 'Phone numbers and wallet', 'Payment links and client billing', 'Your seller landing page'] },
      { heading: 'Where to watch', body: 'Videos play inside your dashboard next to the feature they teach, with captions/transcripts where provided. New sellers start with “Create your first agent”.' },
    ],
  },
  support: {
    slug: 'support', eyebrow: 'Support', title: 'Talk to a human.',
    intro: 'Support is direct from the AW Tech Solutions team — no ticket maze.',
    sections: [
      { heading: 'Fastest route', body: 'WhatsApp us from the site footer. Include your account email, the page you were on, and a screenshot if something looks wrong.' },
      { heading: 'Honest hours', body: 'We reply as soon as we can during our working hours. We do not promise 24/7 live support — if it is urgent and payment-related, say so in your first message.' },
      { heading: 'Your clients’ support', body: 'Clients message you from inside their portal; you reply from your dashboard, under your brand.' },
    ],
  },
  community: {
    slug: 'community', eyebrow: 'Seller community', title: 'The seller community is on the waitlist.',
    intro: 'We are not going to pretend a community exists before it does. It is planned — join the waitlist and we will tell you when it opens.',
    sections: [
      { heading: 'Join the waitlist', body: 'Message us on WhatsApp from the site footer with “Community waitlist” and your seller email. No fee, no obligation.' },
      { heading: 'Until it opens', body: 'Setup help and selling ideas come direct from us on WhatsApp, plus the playbook, tutorials and FAQ on this site.' },
    ],
  },
};

export interface FaqItem { q: string; a: string }

/** FAQ answers read prices from the same settings source as pricing. */
export function buildFaq(feePkr: number, phoneUsd: number, domainUsd: number, feeIndicative = false): FaqItem[] {
  const fee = `Rs ${feePkr.toLocaleString('en-US')}`;
  return [
    { q: 'What exactly am I buying?', a: `A white-label seller account on AW White Label Hub for one year: your own dashboard, agent and chatbot builders, client portals, landing page and payment links, all under your brand.` },
    { q: 'How much does it cost?', a: `${fee} Pakistani rupees per year${feeIndicative ? ' (indicative — the final fee is confirmed at checkout before you pay)' : ''}. That is the only platform fee — unlimited agents and clients for the full year.` },
    { q: 'Is there a monthly plan?', a: 'No. One yearly plan keeps it simple and keeps your cost per client low.' },
    { q: 'What else might I pay for?', a: `Optional extras are billed separately: a phone number is about $${phoneUsd}/month plus per-minute call usage from your wallet, and a custom domain is about $${domainUsd}/month. AI usage is included, or bring your own Gemini key and pay your provider directly.` },
    { q: 'How do phone numbers and minutes work?', a: 'Buy a number once, then pay per minute for calls from a prepaid wallet. You set the markup your clients pay. Real calls are Setup pending until telephony is connected for your account.' },
    { q: 'Can I use my own AI key?', a: 'Yes. Connect your own Gemini API key in Settings; it is stored encrypted on the server, never in the browser, and usage bills to your provider account.' },
    { q: 'Do my clients see your brand?', a: 'No. Dashboards, portals, landing pages and payment pages carry your name and logo.' },
    { q: 'How many clients can I add?', a: 'As many as you can sell. The yearly fee does not change with client count.' },
    { q: 'How many agents can I build?', a: 'Unlimited agents and chatbots within your year.' },
    { q: 'What do I charge my clients?', a: 'Your price is your decision. Many sellers charge a monthly retainer per client; the income calculator shows example maths, not a promise.' },
    { q: 'How do clients pay me?', a: 'Send a payment link from your dashboard; clients pay by the manual methods you set up (JazzCash, Easypaisa, bank, cash) and you verify receipt, or by Safepay card checkout into your USD Wallet once Safepay is configured: links are priced in USD, Safepay charges/settles PKR at the owner USD/PKR rate locked on the link — Safepay card checkout is Setup pending until the owner rate, production approval and keys are in place.' },
    { q: 'How do I pay for my seller account?', a: 'At checkout you enter your details, then pay by normal bank transfer to the payment details confirmed at checkout before you pay (IBAN with a copy button, once set up), upload your payment screenshot below the details, and your account stays pending until the owner verifies the payment — only then is it activated.' },
    { q: 'How long does activation take?', a: 'After we verify your payment, your seller account is activated and you sign in with the same email you used at checkout.' },
    { q: 'Can the agent book appointments?', a: 'Yes — it collects details field by field, reads the booking back for confirmation, and the appointment appears in the calendar view.' },
    { q: 'What if the agent does not know an answer?', a: 'It says so honestly and takes a name and phone number as a lead instead of inventing prices or timings.' },
    { q: 'Can I test before I sell?', a: 'Yes. Every agent has a test call and a shareable test link, and chatbots preview live over the client website.' },
    { q: 'Does the chatbot work on any website?', a: 'Yes — one embed snippet works on most websites, and there is also a direct chat link.' },
    { q: 'Can a client use their existing phone number?', a: 'Not yet. Once telephony is connected (Setup pending today), an existing number will be able to forward to the agent number.' },
    { q: 'Is WhatsApp included?', a: 'WhatsApp Business messaging is Setup pending. Prepared WhatsApp messages for demos and payment links work today.' },
    { q: 'What support do I get?', a: 'Message us on WhatsApp from the site footer, and use the in-platform support tools for your clients.' },
    { q: 'What happens when my year ends?', a: 'Renew for another year to keep selling. Expired seller accounts are paused until renewed; your data is kept for renewal.' },
    { q: 'Can I get a refund?', a: 'See the refund policy page. In short: talk to us first — if the platform cannot be activated for you, we make it right.' },
    { q: 'Is there an affiliate or referral program?', a: 'Sellers get a referral link in the dashboard (Referrals tab). A referred signup is recorded when their payment is verified, and any commission uses the rate set by the platform owner at that time — if no rate is set, no commission is promised. Payout timing is agreed with us directly; we do not advertise a fixed rate we have not set.' },
    { q: 'Is a custom domain included?', a: `No — it is an optional extra at about $${domainUsd}/month, billed separately from the yearly fee. Domain routing is Setup pending until it is switched on for your account; your seller pages work on the platform address from day one.` },
    { q: 'What support hours do you offer?', a: 'Message us on WhatsApp from the site footer or the Support page. We reply as soon as we can during our working hours — we do not promise 24/7 live support. Tutorial videos inside the dashboard cover the common setup steps.' },
    { q: 'Can I export my data?', a: 'Yes — leads and contacts export to CSV from the dashboard, and bookings can be exported for your calendar. For a full account export or deletion, message us on WhatsApp and we will help.' },
    { q: 'What is still Setup pending?', a: 'Real phone calls and numbers, WhatsApp Business messaging, Safepay card checkout for client payment links, and custom-domain routing. Browser test calls, chatbots, client portals, manual payment links and PKR bank-transfer seller checkout work today. We label pending items instead of selling them as live.' },
    { q: 'Is there a seller community?', a: 'Not yet — the community is on the waitlist. Join via WhatsApp from the Community page and we will tell you when it opens; until then, setup help comes direct from us.' },
  ];
}

export interface CalculatorInput {
  clients: number;
  pricePerClient: number;
  // AW platform fee is PKR and intentionally NOT added into these USD
  // client-economics totals (no FX conversion anywhere in the product).
  yearlyFeePkr: number;
  numberPerClientUsd: number;
  usagePerClientUsd: number;
  domainUsd: number;
}

export interface CalculatorResult {
  monthlyRevenue: number;
  monthlyCosts: number;
  monthlyProfit: number;
  yearlyProfit: number;
  breakEvenClients: number | null;
}

/** Example USD client-economics maths only. The PKR platform fee is
 * shown separately by the UI and never mixed into USD totals. */
export function incomeCalculator(i: CalculatorInput): CalculatorResult {
  const sane = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
  const clients = Math.floor(sane(i.clients));
  const monthlyRevenue = clients * sane(i.pricePerClient);
  const monthlyCosts =
    clients * (sane(i.numberPerClientUsd) + sane(i.usagePerClientUsd)) +
    sane(i.domainUsd);
  const monthlyProfit = monthlyRevenue - monthlyCosts;
  const marginPerClient =
    sane(i.pricePerClient) -
    (sane(i.numberPerClientUsd) + sane(i.usagePerClientUsd));
  const fixedMonthly = sane(i.domainUsd);
  // At least 1: "break-even: 0 clients" reads as a bug when there is no
  // fixed cost — the first client is the one that puts you ahead.
  const breakEvenClients = marginPerClient > 0 ? Math.max(1, Math.ceil(fixedMonthly / marginPerClient)) : null;
  return { monthlyRevenue, monthlyCosts, monthlyProfit, yearlyProfit: monthlyProfit * 12, breakEvenClients };
}

export const LEGAL_PAGES: Record<string, MarketingPage> = {
  terms: {
    slug: 'terms', eyebrow: 'Legal', title: 'Terms of Service',
    intro: 'Plain-language terms for using AW White Label Hub, provided by AW Tech Solutions.',
    sections: [
      { heading: 'The service', body: 'AW White Label Hub gives sellers a white-label dashboard to build and resell AI call agents and website chatbots. Features marked Setup pending are not yet live and are not part of the paid service until switched on.' },
      { heading: 'Your account', body: 'You are responsible for your login, your clients, the prices you charge them, and the content you train agents on. Keep your password and API keys private.' },
      { heading: 'Fees', body: 'The seller platform fee is charged yearly in Pakistani rupees (PKR) at the price shown at checkout, paid by bank transfer to the IBAN shown; the seller uploads the payment screenshot and the account is activated only after owner verification. Phone numbers, call minutes, domains and third-party usage are billed separately where shown. Client card payments collected through Safepay, once configured, are USD-priced and PKR-charged/settled at the owner USD/PKR rate snapshot on the payment link; the seller USD Wallet is credited from the actual PKR net settled, and PKR payouts are sent after a withdrawal request is processed by the owner.' },
      { heading: 'Fair use', body: 'Do not use the platform for spam, fraud, impersonation, or anything unlawful. We may suspend accounts that put other sellers, clients or callers at risk.' },
      { heading: 'Availability', body: 'We work to keep the platform running and updated, but no online service is guaranteed uninterrupted. Planned changes that affect sellers will be announced in the dashboard where practical.' },
      { heading: 'Contact', body: 'Questions about these terms: message us on WhatsApp using the number in the site footer.' },
    ],
  },
  privacy: {
    slug: 'privacy', eyebrow: 'Legal', title: 'Privacy Policy',
    intro: 'What we collect, why, and the choices you have.',
    sections: [
      { heading: 'What we collect', body: 'Account details (name, email, phone), business and client information you enter, agent knowledge you provide, and records the platform creates for you such as leads, bookings, conversations and payment requests.' },
      { heading: 'Why', body: 'To run your seller account, power your agents, show your clients their portal, process payments you request, and support you.' },
      { heading: 'API keys', body: 'Seller API keys are stored encrypted on the server and are never shown in the browser or to other sellers.' },
      { heading: 'Sharing', body: 'We do not sell personal data. Data is shared only with the service providers needed to run the platform (hosting, database, AI and payment providers you connect).' },
      { heading: 'Your choices', body: 'Ask us to export or delete your account data via WhatsApp. Client data you control as a seller is yours to manage in your dashboard.' },
    ],
  },
  'refund-policy': {
    slug: 'refund-policy', eyebrow: 'Legal', title: 'Refund Policy',
    intro: 'How refunds work for the yearly seller fee.',
    sections: [
      { heading: 'Before activation', body: 'If you paid and your seller account cannot be activated, contact us and we will refund the platform fee to the original payment method where possible.' },
      { heading: 'After activation', body: 'The yearly fee covers a year of platform access and is generally non-refundable once your account is active and usable. If something is genuinely broken and we cannot fix it, talk to us — we will make it right fairly.' },
      { heading: 'Usage charges', body: 'Phone number rent, call minutes and third-party usage already consumed cannot be refunded. Unused wallet balance can be reviewed on request when an account closes.' },
    ],
  },
  'cookie-policy': {
    slug: 'cookie-policy', eyebrow: 'Legal', title: 'Cookie Policy',
    intro: 'The small files this site stores in your browser.',
    sections: [
      { heading: 'What we store', body: 'Sign-in session data, your navigation and draft state so work is not lost when you leave and return, and basic preferences such as Ava’s listening language.' },
      { heading: 'What we do not do', body: 'We do not use advertising trackers on the platform pages. Clearing your browser storage signs you out and removes local drafts.' },
    ],
  },
  'acceptable-use': {
    slug: 'acceptable-use', eyebrow: 'Legal', title: 'Acceptable Use Policy',
    intro: 'Rules that keep sellers, clients and callers safe.',
    sections: [
      { heading: 'Not allowed', body: '', bullets: ['Spam calls, messages or lead harvesting without consent', 'Impersonating another business or person', 'Deceptive pricing, fake reviews or invented claims in agent answers', 'Collecting card numbers or passwords through agents or chatbots', 'Any unlawful, harassing or discriminatory use'] },
      { heading: 'Your responsibility', body: 'You are responsible for what your agents say and for having permission to contact the people your clients reach. Repeated or serious breaches can suspend your account.' },
    ],
  },
  'data-processing': {
    slug: 'data-processing', eyebrow: 'Legal', title: 'Data Processing Addendum',
    intro: 'How client data is handled when you resell the platform.',
    sections: [
      { heading: 'Roles', body: 'For your clients’ data, you are the controller and AW Tech Solutions processes it only to provide the platform. For your own seller account data, we are the controller.' },
      { heading: 'Security', body: 'Access is role-based with row-level security between sellers and clients. Secrets are encrypted server-side and never rendered in owner or seller views.' },
      { heading: 'Sub-processors', body: 'Hosting, database, AI model and payment providers process data only as needed to run the service. Provider features marked Setup pending process nothing until connected.' },
      { heading: 'Requests', body: 'Data export or deletion requests: contact us on WhatsApp and we will help you fulfil them for your clients.' },
    ],
  },
};


// ---- Per-page SEO (title / description / Open Graph) ----
// Hash-routed SPA: crawlers see index.html defaults; these update the
// live document per page so shared/bookmarked tabs and JS-rendering
// crawlers get the right title and summary. Own words, fee-free copy
// (the live fee lives on pricing/checkout, never baked into meta).
export interface PageSeo { title: string; description: string }
export const DEFAULT_SEO: PageSeo = {
  title: 'AW White Label Hub — Sell AI agents under your own brand',
  description: 'Your brand, your clients, your prices. AI call agents and website chatbots you resell as your own product.',
};
export function seoForSlug(slug: string): PageSeo {
  const canonical = resolveMarketingSlug(slug) ?? slug;
  const page = MARKETING_PAGES[canonical] ?? LEGAL_PAGES[canonical];
  if (canonical === 'faq') return { title: 'FAQ — AW White Label Hub', description: 'Plain answers on the yearly fee, phone numbers, domains, affiliate referrals, support, exports and what is still Setup pending.' };
  if (canonical === 'income-calculator') return { title: 'Income calculator — AW White Label Hub', description: 'Example seller maths with platform, number, usage and domain costs included. Illustrative only, not a guarantee.' };
  if (!page) return DEFAULT_SEO;
  return { title: `${page.eyebrow} — AW White Label Hub`, description: page.intro };
}
export function applyPageSeo(seo: PageSeo): void {
  if (typeof document === 'undefined') return;
  document.title = seo.title;
  const set = (selector: string, attr: string, value: string) => {
    let el = document.head.querySelector(selector) as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      const m = selector.match(/\[(name|property)="([^"]+)"\]/);
      if (m) el.setAttribute(m[1], m[2]);
      document.head.appendChild(el);
    }
    el.setAttribute(attr, value);
  };
  set('meta[name="description"]', 'content', seo.description);
  set('meta[property="og:title"]', 'content', seo.title);
  set('meta[property="og:description"]', 'content', seo.description);
  set('meta[name="twitter:title"]', 'content', seo.title);
  set('meta[name="twitter:description"]', 'content', seo.description);
}
