import React, { useState } from 'react';
import { ArrowRight, Building2, Check, Menu, MessageSquare, PhoneCall, ShieldCheck, X } from 'lucide-react';
import { HERO_IMAGE, NICHE_IMAGES } from '../data/initialState';
import { useHub } from '../context/HubContext';

interface MediaFrameProps {
  src: string;
  alt: string;
  fallbackTitle: string;
  aspectClass?: string;
}

function MediaFrame({ src, alt, fallbackTitle, aspectClass = 'aspect-[4/3]' }: MediaFrameProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`${aspectClass} w-full bg-gradient-to-br from-slate-100 via-slate-200 to-blue-50 border border-slate-200 flex flex-col items-center justify-center p-6 text-center`}
      >
        <Building2 className="w-8 h-8 text-blue-700 mb-2" strokeWidth={1.5} />
        <p className="text-sm font-medium text-slate-700">{fallbackTitle}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function LandingPage() {
  const { state, setActiveView, navigateToRoleHome } = useHub();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const yearlyFee = state.platformSettings.yearlyPlatformFee;
  const monthlyEquivalent = Math.round(yearlyFee / 12);
  const includedSeats = state.platformSettings.includedClientSeats;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: Zone 1 Brand — Zone 2 Links — Zone 3 Single Primary CTA */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveView('landing')}
            className="text-lg font-display font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            {state.platformSettings.platformName}
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#how-it-works"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How It Works
            </a>
            <a
              href="#niches"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Niches
            </a>
            <a
              href="#pricing"
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <button
              type="button"
              onClick={() => setActiveView('chatbot-demo')}
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Chatbot Demo
            </button>
            <button
              type="button"
              onClick={() => setActiveView('call-simulator')}
              className="hover:text-blue-700 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Call Simulator
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigateToRoleHome('seller')}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              Open Workspace
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle menu"
              className="md:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-2">
            <a
              href="#how-it-works"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-md"
            >
              How It Works
            </a>
            <a
              href="#niches"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-md"
            >
              Business Niches
            </a>
            <a
              href="#pricing"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-md"
            >
              Pricing
            </a>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setActiveView('chatbot-demo');
              }}
              className="w-full text-left py-2.5 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-md"
            >
              Chatbot Widget Demo
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setActiveView('call-simulator');
              }}
              className="w-full text-left py-2.5 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 rounded-md"
            >
              Test Call Simulator
            </button>
            <div className="pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigateToRoleHome('seller');
                }}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-700 rounded-lg"
              >
                Open Workspace
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center">
                <p className="text-sm font-medium text-blue-700 mb-4">
                  White-Label Voice & Web AI Infrastructure
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-slate-950 leading-[1.1] mb-5"
                  style={{ fontSize: 'clamp(2.25rem, 3.8vw, 3.5rem)', textWrap: 'balance' }}
                >
                  Sell AI phone receptionists and website chatbots under your own brand.
                </h1>
                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl mb-8">
                  AW White Label Hub gives agencies and local consultants a complete reseller portal: customize your domain, set your own client subscription pricing, configure voice and chat agents, and hand each business its own live dashboard.
                </p>

                <div className="flex flex-wrap items-center gap-4 mb-8">
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('seller')}
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    Launch Seller Portal
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('call-simulator')}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <PhoneCall className="w-4 h-4 text-blue-700" />
                    Test Call Simulator
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('chatbot-demo')}
                    className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap shrink-0"
                  >
                    <MessageSquare className="w-4 h-4" />
                    Preview Chat Widget
                  </button>
                </div>

                {/* Role Switcher Shortcuts */}
                <div className="pt-6 border-t border-slate-200 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
                  <span className="font-medium text-slate-900">Explore role dashboards:</span>
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('owner')}
                    className="text-slate-700 hover:text-blue-700 underline underline-offset-4 whitespace-nowrap"
                  >
                    Platform Owner
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('seller')}
                    className="text-slate-700 hover:text-blue-700 underline underline-offset-4 whitespace-nowrap"
                  >
                    Seller Agency
                  </button>
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('client')}
                    className="text-slate-700 hover:text-blue-700 underline underline-offset-4 whitespace-nowrap"
                  >
                    Business Client
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="h-full min-h-[280px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <MediaFrame
                    src={HERO_IMAGE}
                    alt="Modern agency studio workspace with blue acoustic panels and brushed silver desks"
                    fallbackTitle="AW White Label Hub Agency Workspace"
                    aspectClass="h-full min-h-[280px]"
                  />
                </div>
              </div>
            </div>

            {/* Full-width 4-column metric strip directly below hero split */}
            <div className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
              <div>
                <p className="text-2xl sm:text-3xl font-display font-bold text-slate-950 tabular-nums">
                  ${yearlyFee.toLocaleString()}/yr
                </p>
                <p className="text-sm text-slate-600 mt-1">Flat annual reseller license</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-display font-bold text-slate-950 tabular-nums">
                  {includedSeats} Clients
                </p>
                <p className="text-sm text-slate-600 mt-1">Included per seller license</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-display font-bold text-slate-950 tabular-nums">
                  100% Branded
                </p>
                <p className="text-sm text-slate-600 mt-1">Custom domain, logo, and pricing</p>
              </div>
              <div>
                <p className="text-2xl sm:text-3xl font-display font-bold text-slate-950 tabular-nums">
                  2 Channels
                </p>
                <p className="text-sm text-slate-600 mt-1">Inbound voice & website chat</p>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section id="how-it-works" className="py-16 lg:py-24 bg-slate-50 border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-medium text-blue-700 mb-2">How the Platform Works</p>
              <h2
                className="font-display font-bold text-slate-950 tracking-tight"
                style={{ fontSize: 'clamp(1.75rem, 2.8vw, 2.5rem)', textWrap: 'balance' }}
              >
                Four steps from platform license to recurring client revenue.
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  num: '01',
                  title: 'Configure Your Agency Brand',
                  desc: 'Set your agency name, monogram, cobalt or navy palette, support email, and custom client portal domain.',
                  action: 'Open Branding Settings',
                  onClick: () => navigateToRoleHome('seller'),
                },
                {
                  num: '02',
                  title: 'Define Client Packages',
                  desc: 'Set monthly retainer rates, setup fees, and included call minutes or chat quotas for local businesses.',
                  action: 'Edit Pricing Controls',
                  onClick: () => navigateToRoleHome('seller'),
                },
                {
                  num: '03',
                  title: 'Build Voice & Chat Agents',
                  desc: 'Create an AI calling receptionist or website chat widget tailored to each client’s hours, tone, and booking link.',
                  action: 'Try Agent Builder',
                  onClick: () => navigateToRoleHome('seller'),
                },
                {
                  num: '04',
                  title: 'Deliver Client Reporting',
                  desc: 'Give every business client a clean portal to review conversations, test live calls, and track booked leads.',
                  action: 'View Client Portal',
                  onClick: () => navigateToRoleHome('client'),
                },
              ].map((step) => (
                <div
                  key={step.num}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <p className="font-mono text-sm font-semibold text-blue-700 tabular-nums mb-3">
                      {step.num}.
                    </p>
                    <h3 className="font-display text-lg font-semibold text-slate-950 mb-2">
                      {step.title}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed mb-6">{step.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={step.onClick}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:text-blue-900 transition-colors text-left"
                  >
                    {step.action}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Business Niches */}
        <section id="niches" className="py-16 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
              <div className="max-w-2xl">
                <p className="text-sm font-medium text-blue-700 mb-2">Built for High-Value Local Niches</p>
                <h2
                  className="font-display font-bold text-slate-950 tracking-tight"
                  style={{ fontSize: 'clamp(1.75rem, 2.8vw, 2.5rem)', textWrap: 'balance' }}
                >
                  Pre-structured agent workflows for industries that miss calls every day.
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveView('chatbot-demo')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 self-start md:self-auto"
              >
                Open Live Widget Demo
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {[
                {
                  niche: 'Dental & Medical Clinics',
                  meta: 'Inbound Voice · Patient Triage',
                  image: NICHE_IMAGES.dental,
                  alt: 'Minimalist silver and white dental clinic reception desk',
                  summary:
                    'Answer new-patient inquiries after hours, verify accepted PPO plans, and route urgent pain requests straight to morning openings.',
                  metric: '+34% booked hygiene visits',
                  demoAction: () => setActiveView('call-simulator'),
                  demoLabel: 'Simulate Clinic Call',
                },
                {
                  niche: 'Real Estate Brokerages',
                  meta: 'Website Chat · Buyer Qualification',
                  image: NICHE_IMAGES.realEstate,
                  alt: 'Modern glass real estate brokerage lounge with silver stone conference table',
                  summary:
                    'Engage listing visitors around the clock, capture financing status and neighborhood preferences, and schedule private showings.',
                  metric: 'Under 4 sec first response',
                  demoAction: () => setActiveView('chatbot-demo'),
                  demoLabel: 'Test Listing Chat',
                },
                {
                  niche: 'Automotive & EV Service',
                  meta: 'Service Bay Voice · Recall Intake',
                  image: NICHE_IMAGES.automotive,
                  alt: 'Modern electric vehicle showroom and brushed steel service reception desk',
                  summary:
                    'Log vehicle model, mileage, and repair symptoms while technicians are on the floor, then book drop-off bay windows automatically.',
                  metric: '46% bay booking conversion',
                  demoAction: () => setActiveView('call-simulator'),
                  demoLabel: 'Simulate Service Call',
                },
              ].map((item) => (
                <article
                  key={item.niche}
                  className="bg-slate-50 border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] bg-slate-200 overflow-hidden border-b border-slate-200">
                    <MediaFrame src={item.image} alt={item.alt} fallbackTitle={item.niche} />
                  </div>
                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-xs font-medium text-slate-500 mb-2">{item.meta}</p>
                      <h3 className="font-display text-xl font-semibold text-slate-950 mb-2">
                        {item.niche}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed mb-5">{item.summary}</p>
                    </div>
                    <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-4">
                      <span className="text-xs font-mono font-medium text-slate-700 tabular-nums">
                        {item.metric}
                      </span>
                      <button
                        type="button"
                        onClick={item.demoAction}
                        className="text-sm font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                      >
                        {item.demoLabel}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            {/* Secondary Niches Strip */}
            <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
              {[
                {
                  title: 'Home Services & HVAC',
                  detail: 'Emergency dispatch triage by ZIP code during peak summer and winter call spikes.',
                },
                {
                  title: 'Law Firms & Intake',
                  detail: 'Confidential conflict checks and consultation scheduling without front-desk bottlenecks.',
                },
                {
                  title: 'Hospitality & MedSpas',
                  detail: 'Treatment package explanations, deposit policy answers, and calendar booking.',
                },
              ].map((extra) => (
                <div
                  key={extra.title}
                  className="bg-white border border-slate-200 rounded-xl p-5"
                >
                  <h4 className="font-display font-semibold text-slate-950 mb-1.5">{extra.title}</h4>
                  <p className="text-sm text-slate-600 leading-relaxed">{extra.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing Section */}
        <section id="pricing" className="py-16 lg:py-24 bg-slate-50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl mb-12">
              <p className="text-sm font-medium text-blue-700 mb-2">Transparent Platform & Reseller Economics</p>
              <h2
                className="font-display font-bold text-slate-950 tracking-tight"
                style={{ fontSize: 'clamp(1.75rem, 2.8vw, 2.5rem)', textWrap: 'balance' }}
              >
                One predictable annual platform license. Keep 100% of your client markups.
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              {/* Platform Owner License Card */}
              <div className="lg:col-span-5 bg-slate-950 text-white rounded-xl p-8 flex flex-col justify-between border border-slate-800">
                <div>
                  <p className="text-sm font-medium text-blue-300 mb-2">AW White Label Hub License</p>
                  <div className="flex items-baseline gap-2 mb-2">
                    <span className="font-display text-4xl sm:text-5xl font-bold tabular-nums">
                      ${yearlyFee.toLocaleString()}
                    </span>
                    <span className="text-slate-300 text-sm">/ year</span>
                  </div>
                  <p className="text-sm text-slate-300 mb-6 tabular-nums">
                    Equivalent to ${monthlyEquivalent}/month · Editable by Platform Owner
                  </p>

                  <ul className="space-y-3 text-sm text-slate-200 mb-8">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                      <span>Full white-label portal with custom domain & brand palette</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                      <span className="tabular-nums">
                        Up to {includedSeats} business client accounts included (${state.platformSettings.extraSeatMonthlyFee}/mo per extra seat)
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                      <span>AI Calling Agents + embeddable Website Chatbots</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                      <span>Dedicated Business Client reporting workspace</span>
                    </li>
                  </ul>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('seller')}
                    className="flex-1 py-3 px-4 text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
                  >
                    Start as Seller
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('owner-settings')}
                    className="py-3 px-4 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Owner Fee Settings
                  </button>
                </div>
              </div>

              {/* Example Seller Retail Tiers */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
                    <div>
                      <h3 className="font-display text-xl font-bold text-slate-950">
                        Your Active Reseller Retail Tiers
                      </h3>
                      <p className="text-sm text-slate-600">
                        Live rates configured inside the Seller Pricing Controls panel.
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500">
                      Agency: {state.sellerBranding.agencyName}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                    {state.pricingTiers.map((tier) => (
                      <div
                        key={tier.id}
                        className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-display font-semibold text-slate-950">{tier.name}</p>
                            {tier.isFeatured && (
                              <span className="text-xs font-medium text-blue-700">
                                · Most Popular
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            {tier.audience} · Up to {tier.agentLimit} agents · {tier.includedChats.toLocaleString()} chats
                            {tier.includedMinutes > 0 ? ` · ${tier.includedMinutes.toLocaleString()} voice mins` : ''}
                          </p>
                        </div>
                        <div className="sm:text-right shrink-0">
                          <p className="font-mono text-lg font-semibold text-slate-950 tabular-nums">
                            ${tier.monthlyPrice}/mo
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums">
                            +${tier.setupFee} one-time setup
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0" />
                    <p className="text-sm text-slate-700">
                      Just <span className="font-semibold text-slate-950">3 clients</span> at $490/mo generates{' '}
                      <span className="font-mono font-semibold text-slate-950 tabular-nums">$17,640/yr</span> in agency revenue.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToRoleHome('seller')}
                    className="text-sm font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap shrink-0"
                  >
                    Adjust Pricing
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-slate-200 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-slate-500">
          <div className="flex items-center gap-3">
            <span className="font-display font-semibold text-slate-900">
              {state.platformSettings.platformName}
            </span>
            <span aria-hidden="true">·</span>
            <span>Phase 1 Interactive Shell</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={() => navigateToRoleHome('owner')}
              className="hover:text-slate-900 transition-colors"
            >
              Platform Owner
            </button>
            <button
              type="button"
              onClick={() => navigateToRoleHome('seller')}
              className="hover:text-slate-900 transition-colors"
            >
              Seller Portal
            </button>
            <button
              type="button"
              onClick={() => navigateToRoleHome('client')}
              className="hover:text-slate-900 transition-colors"
            >
              Client Portal
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
