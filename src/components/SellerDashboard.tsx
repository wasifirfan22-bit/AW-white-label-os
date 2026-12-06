import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  MessageSquare,
  PhoneCall,
  Plus,
  Search,
} from 'lucide-react';
import { useHub } from '../context/HubContext';
import { AgentType, RecordStatus, SellerTab } from '../types/hub';

export function SellerDashboard() {
  const {
    state,
    sellerTab,
    setSellerTab,
    addClient,
    toggleClientStatus,
    addAgent,
    toggleAgentStatus,
    updateSellerBranding,
    updatePricingTier,
    openAgentDemo,
    setSelectedClientId,
    navigateToRoleHome,
  } = useHub();

  const [clientSearch, setClientSearch] = useState('');
  const [agentTypeFilter, setAgentTypeFilter] = useState<'all' | AgentType>('all');

  const activeClients = state.clients.filter((c) => c.status === 'active');
  const activeAgents = state.agents.filter((a) => a.status === 'active');
  const monthlyRecurringRevenue = activeClients.reduce((sum, c) => sum + c.monthlyRate, 0);
  const totalInteractions = state.agents.reduce((sum, a) => sum + a.totalInteractions, 0);

  const tabs: { id: SellerTab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'clients', label: 'Clients' },
    { id: 'agents', label: 'Agents' },
    { id: 'add-client', label: 'Add Client' },
    { id: 'agent-builder', label: 'Agent Builder' },
    { id: 'branding', label: 'Branding' },
    { id: 'pricing', label: 'Pricing' },
  ];

  const getClientName = (clientId: string) =>
    state.clients.find((c) => c.id === clientId)?.businessName ?? 'Unassigned Business';

  return (
    <div className="space-y-6">
      {/* Header + Quick Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
            {state.sellerBranding.agencyName}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {state.sellerBranding.customDomain} · White-label agency workspace
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setSellerTab('add-client')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Client
          </button>
          <button
            type="button"
            onClick={() => setSellerTab('agent-builder')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
          >
            <Bot className="w-4 h-4" />
            Build AI Agent
          </button>
        </div>
      </div>

      {/* Horizontal Tab Bar for fast switching on all devices */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSellerTab(t.id)}
            className={`px-3.5 py-2 text-sm font-medium rounded-t-lg border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              sellerTab === t.id
                ? 'border-blue-700 text-blue-800 bg-blue-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-950'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {sellerTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Client Monthly Revenue</p>
              <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
                ${monthlyRecurringRevenue.toLocaleString()}/mo
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Annualized ${(monthlyRecurringRevenue * 12).toLocaleString()}/yr
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Business Clients</p>
              <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
                {state.clients.length}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {activeClients.length} active · {state.platformSettings.includedClientSeats - state.clients.length} seats remaining
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Deployed AI Agents</p>
              <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
                {state.agents.length}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                {activeAgents.length} live · Calling & Website Chat
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">Handled Conversations</p>
              <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
                {totalInteractions.toLocaleString()}
              </p>
              <p className="text-xs text-slate-500 mt-1">Across voice calls & chat</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-lg font-semibold text-slate-950">
                  Recent Business Clients
                </h2>
                <button
                  type="button"
                  onClick={() => setSellerTab('clients')}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900"
                >
                  View All
                </button>
              </div>
              <div className="divide-y divide-slate-200">
                {state.clients.slice(0, 4).map((client) => (
                  <div
                    key={client.id}
                    className="py-3 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-950 truncate">
                        {client.businessName}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {client.niche} · {client.contactName}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                      <span className="font-mono text-sm font-medium text-slate-900 tabular-nums">
                        ${client.monthlyRate}/mo
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClientId(client.id);
                          navigateToRoleHome('client');
                        }}
                        className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                      >
                        Open Portal
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-950 mb-4">
                  Test Live Agent Experiences
                </h2>
                <p className="text-sm text-slate-600 mb-5">
                  Launch interactive demos pre-loaded with your active client scripts and white-label agency branding.
                </p>
                <div className="space-y-3">
                  {state.agents.slice(0, 3).map((agent) => (
                    <div
                      key={agent.id}
                      className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-950 truncate">{agent.name}</p>
                        <p className="text-xs text-slate-500 truncate">
                          {agent.type === 'calling' ? 'Calling Agent' : 'Website Chatbot'} ·{' '}
                          {getClientName(agent.clientId)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          openAgentDemo(agent.id, agent.type === 'calling' ? 'call' : 'chatbot')
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-slate-300 hover:bg-blue-50 rounded-md whitespace-nowrap shrink-0"
                      >
                        {agent.type === 'calling' ? 'Test Call' : 'Chat Demo'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: CLIENTS LIST */}
      {sellerTab === 'clients' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-950">
                Business Clients ({state.clients.length})
              </h2>
              <p className="text-xs text-slate-500">
                Manage recurring client subscriptions and portal access.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Search clients or niches..."
                  className="pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white w-56"
                />
              </div>
              <button
                type="button"
                onClick={() => setSellerTab('add-client')}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
              >
                New Client
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-6">Business Name</th>
                  <th className="py-3 px-4">Niche</th>
                  <th className="py-3 px-4">Primary Contact</th>
                  <th className="py-3 px-4 text-right">Agents</th>
                  <th className="py-3 px-4 text-right">Monthly Rate</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {state.clients
                  .filter((c) => {
                    const q = clientSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.businessName.toLowerCase().includes(q) ||
                      c.niche.toLowerCase().includes(q) ||
                      c.contactName.toLowerCase().includes(q)
                    );
                  })
                  .map((client) => {
                    const count = state.agents.filter((a) => a.clientId === client.id).length;
                    return (
                      <tr key={client.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-6">
                          <p className="font-semibold text-slate-950">{client.businessName}</p>
                          <p className="text-xs text-slate-500">{client.phone}</p>
                        </td>
                        <td className="py-3.5 px-4 text-slate-700">{client.niche}</td>
                        <td className="py-3.5 px-4">
                          <p className="text-slate-900">{client.contactName}</p>
                          <p className="text-xs text-slate-500">{client.contactEmail}</p>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {count}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-950">
                          ${client.monthlyRate.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`text-xs font-medium ${
                              client.status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {client.status === 'active' ? 'Active' : 'Paused'}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedClientId(client.id);
                                navigateToRoleHome('client');
                              }}
                              className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                            >
                              Client View
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleClientStatus(client.id)}
                              className="text-xs font-medium text-slate-600 hover:text-slate-950 whitespace-nowrap"
                            >
                              {client.status === 'active' ? 'Pause' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: AGENTS LIST */}
      {sellerTab === 'agents' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start">
              {[
                { id: 'all' as const, label: 'All Agents' },
                { id: 'calling' as const, label: 'Calling Agents' },
                { id: 'chatbot' as const, label: 'Website Chatbots' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setAgentTypeFilter(f.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    agentTypeFilter === f.id
                      ? 'bg-white text-slate-950 shadow-sm'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setSellerTab('agent-builder')}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap self-start sm:self-auto"
            >
              Create New Agent
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {state.agents
              .filter((a) => agentTypeFilter === 'all' || a.type === agentTypeFilter)
              .map((agent) => (
                <div
                  key={agent.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div>
                        <p className="text-xs font-medium text-slate-500">
                          {agent.type === 'calling' ? 'AI Calling Agent' : 'Website Chatbot'} ·{' '}
                          {getClientName(agent.clientId)}
                        </p>
                        <h3 className="font-display text-lg font-semibold text-slate-950 mt-0.5">
                          {agent.name}
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          agent.status === 'active' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {agent.status === 'active' ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 line-clamp-2 mb-3">
                      {agent.greetingMessage}
                    </p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                      {agent.voiceOrPersona} · {agent.totalInteractions.toLocaleString()} interactions ·{' '}
                      {agent.conversionRate}% booking rate
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleAgentStatus(agent.id)}
                      className="text-xs font-medium text-slate-600 hover:text-slate-950"
                    >
                      {agent.status === 'active' ? 'Pause Agent' : 'Activate Agent'}
                    </button>
                    <div className="flex items-center gap-2">
                      {agent.type === 'chatbot' ? (
                        <button
                          type="button"
                          onClick={() => openAgentDemo(agent.id, 'chatbot')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Open Chat Demo
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openAgentDemo(agent.id, 'call')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          Simulate Call
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* TAB 4: ADD CLIENT FORM */}
      {sellerTab === 'add-client' && (
        <AddClientForm
          pricingTiers={state.pricingTiers}
          onSubmit={(payload) => {
            addClient(payload);
            setSellerTab('clients');
          }}
        />
      )}

      {/* TAB 5: AGENT BUILDER FORM */}
      {sellerTab === 'agent-builder' && (
        <AgentBuilderForm
          clients={state.clients}
          onSubmit={(payload, launchDemo) => {
            const created = addAgent(payload);
            if (launchDemo) {
              openAgentDemo(created.id, created.type === 'calling' ? 'call' : 'chatbot');
            } else {
              setSellerTab('agents');
            }
          }}
        />
      )}

      {/* TAB 6: BRANDING SETTINGS */}
      {sellerTab === 'branding' && (
        <SellerBrandingForm
          branding={state.sellerBranding}
          onSave={updateSellerBranding}
        />
      )}

      {/* TAB 7: PRICING CONTROLS */}
      {sellerTab === 'pricing' && (
        <SellerPricingControls
          tiers={state.pricingTiers}
          onUpdateTier={updatePricingTier}
        />
      )}
    </div>
  );
}

function AddClientForm({
  pricingTiers,
  onSubmit,
}: {
  pricingTiers: ReturnType<typeof useHub>['state']['pricingTiers'];
  onSubmit: (payload: {
    businessName: string;
    contactName: string;
    contactEmail: string;
    phone: string;
    niche: string;
    planId: string;
    monthlyRate: number;
    status: RecordStatus;
  }) => void;
}) {
  const [businessName, setBusinessName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [niche, setNiche] = useState('Dental & Medical');
  const [planId, setPlanId] = useState(pricingTiers[1]?.id ?? pricingTiers[0]?.id ?? '');
  const [status, setStatus] = useState<RecordStatus>('active');
  const [error, setError] = useState('');

  const selectedTier = pricingTiers.find((t) => t.id === planId) ?? pricingTiers[0];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim() || !contactName.trim() || !contactEmail.includes('@')) {
      setError('Enter a business name, contact name, and valid contact email.');
      return;
    }
    setError('');
    onSubmit({
      businessName: businessName.trim(),
      contactName: contactName.trim(),
      contactEmail: contactEmail.trim(),
      phone: phone.trim() || '(555) 010-2400',
      niche,
      planId: selectedTier.id,
      monthlyRate: selectedTier.monthlyPrice,
      status,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="max-w-2xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5"
    >
      <div>
        <h2 className="font-display text-xl font-bold text-slate-950">Add Business Client</h2>
        <p className="text-sm text-slate-600 mt-1">
          Onboard a new business onto your white-label portal and assign a recurring plan.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <label htmlFor="client-biz" className="block text-sm font-medium text-slate-800 mb-1.5">
            Business Name
          </label>
          <input
            id="client-biz"
            type="text"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="e.g. Summit Orthodontics"
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="client-contact" className="block text-sm font-medium text-slate-800 mb-1.5">
            Primary Contact Name
          </label>
          <input
            id="client-contact"
            type="text"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder="e.g. Dr. Mia Patel"
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="client-email" className="block text-sm font-medium text-slate-800 mb-1.5">
            Contact Email
          </label>
          <input
            id="client-email"
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="mia@summitortho.com"
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="client-phone" className="block text-sm font-medium text-slate-800 mb-1.5">
            Business Phone
          </label>
          <input
            id="client-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(512) 555-0188"
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="client-niche" className="block text-sm font-medium text-slate-800 mb-1.5">
            Industry Niche
          </label>
          <select
            id="client-niche"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option>Dental & Medical</option>
            <option>Real Estate</option>
            <option>Automotive Service</option>
            <option>Home Services</option>
            <option>Legal & Advisory</option>
            <option>MedSpa & Wellness</option>
          </select>
        </div>

        <div>
          <label htmlFor="client-plan" className="block text-sm font-medium text-slate-800 mb-1.5">
            Retail Subscription Plan
          </label>
          <select
            id="client-plan"
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {pricingTiers.map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.name} (${tier.monthlyPrice}/mo)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="client-status" className="block text-sm font-medium text-slate-800 mb-1.5">
            Initial Status
          </label>
          <select
            id="client-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as RecordStatus)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="active">Active</option>
            <option value="paused">Paused</option>
          </select>
        </div>
      </div>

      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error}
        </p>
      )}

      <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
        <button
          type="submit"
          className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
        >
          Create Client Account
        </button>
      </div>
    </form>
  );
}

function AgentBuilderForm({
  clients,
  onSubmit,
}: {
  clients: ReturnType<typeof useHub>['state']['clients'];
  onSubmit: (
    payload: {
      clientId: string;
      name: string;
      type: AgentType;
      voiceOrPersona: string;
      greetingMessage: string;
      systemGoal: string;
      businessHours: string;
      bookingUrl: string;
      status: RecordStatus;
    },
    launchDemo: boolean
  ) => void;
}) {
  const [clientId, setClientId] = useState(clients[0]?.id ?? '');
  const [name, setName] = useState('');
  const [type, setType] = useState<AgentType>('calling');
  const [voiceOrPersona, setVoiceOrPersona] = useState('Warm Receptionist (Female · US English)');
  const [greetingMessage, setGreetingMessage] = useState(
    'Thank you for reaching out. How can I help schedule your appointment or answer a question today?'
  );
  const [systemGoal, setSystemGoal] = useState(
    'Qualify caller intent, capture name and callback number, and offer next available booking slot.'
  );
  const [businessHours, setBusinessHours] = useState('Mon–Fri 8:00 AM – 6:00 PM');
  const [bookingUrl, setBookingUrl] = useState('https://example.com/book');
  const [error, setError] = useState('');

  const handleSave = (launchDemo: boolean) => {
    if (!clientId || !name.trim() || !greetingMessage.trim()) {
      setError('Select a business client, enter an agent name, and provide a greeting script.');
      return;
    }
    setError('');
    onSubmit(
      {
        clientId,
        name: name.trim(),
        type,
        voiceOrPersona,
        greetingMessage: greetingMessage.trim(),
        systemGoal: systemGoal.trim(),
        businessHours: businessHours.trim(),
        bookingUrl: bookingUrl.trim(),
        status: 'active',
      },
      launchDemo
    );
  };

  return (
    <div className="max-w-3xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
      <div>
        <h2 className="font-display text-xl font-bold text-slate-950">AI Agent Builder</h2>
        <p className="text-sm text-slate-600 mt-1">
          Configure an inbound AI calling agent or website chatbot for a client business.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="agent-client" className="block text-sm font-medium text-slate-800 mb-1.5">
            Assign to Business Client
          </label>
          <select
            id="agent-client"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.businessName}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="block text-sm font-medium text-slate-800 mb-1.5">Channel Type</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setType('calling');
                setVoiceOrPersona('Warm Receptionist (Female · US English)');
              }}
              className={`py-2.5 px-3 text-sm font-medium rounded-lg border transition-colors ${
                type === 'calling'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Calling Agent
            </button>
            <button
              type="button"
              onClick={() => {
                setType('chatbot');
                setVoiceOrPersona('Friendly Web Concierge');
              }}
              className={`py-2.5 px-3 text-sm font-medium rounded-lg border transition-colors ${
                type === 'chatbot'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Website Chatbot
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="agent-name" className="block text-sm font-medium text-slate-800 mb-1.5">
            Agent Name
          </label>
          <input
            id="agent-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={type === 'calling' ? 'e.g. After-Hours Intake Line' : 'e.g. Website Booking Chat'}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="agent-persona" className="block text-sm font-medium text-slate-800 mb-1.5">
            {type === 'calling' ? 'Voice Profile' : 'Chat Persona'}
          </label>
          <select
            id="agent-persona"
            value={voiceOrPersona}
            onChange={(e) => setVoiceOrPersona(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {type === 'calling' ? (
              <>
                <option>Warm Receptionist (Female · US English)</option>
                <option>Polished Executive Concierge (Male · US English)</option>
                <option>Technical Service Advisor (Female · US English)</option>
                <option>Bilingual Intake Specialist (EN / ES)</option>
              </>
            ) : (
              <>
                <option>Friendly Web Concierge</option>
                <option>Direct Appointment Setter</option>
                <option>Consultation Qualifier</option>
              </>
            )}
          </select>
        </div>

        <div>
          <label htmlFor="agent-hours" className="block text-sm font-medium text-slate-800 mb-1.5">
            Coverage Hours
          </label>
          <input
            id="agent-hours"
            type="text"
            value={businessHours}
            onChange={(e) => setBusinessHours(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="agent-booking" className="block text-sm font-medium text-slate-800 mb-1.5">
            Booking Calendar URL
          </label>
          <input
            id="agent-booking"
            type="text"
            value={bookingUrl}
            onChange={(e) => setBookingUrl(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="agent-greeting" className="block text-sm font-medium text-slate-800 mb-1.5">
            Opening Greeting Script
          </label>
          <textarea
            id="agent-greeting"
            rows={3}
            value={greetingMessage}
            onChange={(e) => setGreetingMessage(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="agent-goal" className="block text-sm font-medium text-slate-800 mb-1.5">
            Qualification & Routing Instructions
          </label>
          <textarea
            id="agent-goal"
            rows={3}
            value={systemGoal}
            onChange={(e) => setSystemGoal(e.target.value)}
            className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          {error}
        </p>
      )}

      <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => handleSave(false)}
          className="px-4 py-2.5 text-sm font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg"
        >
          Save to Agents List
        </button>
        <button
          type="button"
          onClick={() => handleSave(true)}
          className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
        >
          Save & Launch Simulator
        </button>
      </div>
    </div>
  );
}

function SellerBrandingForm({
  branding,
  onSave,
}: {
  branding: ReturnType<typeof useHub>['state']['sellerBranding'];
  onSave: (patch: Partial<typeof branding>) => void;
}) {
  const [form, setForm] = useState(branding);
  const [saved, setSaved] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(form);
    setSaved(true);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div>
          <h2 className="font-display text-xl font-bold text-slate-950">White-Label Branding</h2>
          <p className="text-sm text-slate-600 mt-1">
            Customize how your agency portal and website widgets appear to your clients.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="brand-name" className="block text-sm font-medium text-slate-800 mb-1.5">
              Agency Name
            </label>
            <input
              id="brand-name"
              type="text"
              value={form.agencyName}
              onChange={(e) => {
                setForm({ ...form, agencyName: e.target.value });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="brand-mono" className="block text-sm font-medium text-slate-800 mb-1.5">
              Logo Monogram (2–3 chars)
            </label>
            <input
              id="brand-mono"
              type="text"
              maxLength={3}
              value={form.logoMonogram}
              onChange={(e) => {
                setForm({ ...form, logoMonogram: e.target.value.toUpperCase() });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="brand-domain" className="block text-sm font-medium text-slate-800 mb-1.5">
              Custom Portal Domain
            </label>
            <input
              id="brand-domain"
              type="text"
              value={form.customDomain}
              onChange={(e) => {
                setForm({ ...form, customDomain: e.target.value });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label htmlFor="brand-email" className="block text-sm font-medium text-slate-800 mb-1.5">
              Support Email
            </label>
            <input
              id="brand-email"
              type="email"
              value={form.supportEmail}
              onChange={(e) => {
                setForm({ ...form, supportEmail: e.target.value });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="brand-tagline" className="block text-sm font-medium text-slate-800 mb-1.5">
              Client Portal Tagline
            </label>
            <input
              id="brand-tagline"
              type="text"
              value={form.tagline}
              onChange={(e) => {
                setForm({ ...form, tagline: e.target.value });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="brand-greeting" className="block text-sm font-medium text-slate-800 mb-1.5">
              Default Widget Greeting
            </label>
            <input
              id="brand-greeting"
              type="text"
              value={form.widgetGreeting}
              onChange={(e) => {
                setForm({ ...form, widgetGreeting: e.target.value });
                setSaved(false);
              }}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="sm:col-span-2">
            <span className="block text-sm font-medium text-slate-800 mb-1.5">
              Theme Accent Shade
            </span>
            <div className="flex flex-wrap gap-2">
              {[
                { id: 'cobalt' as const, label: 'Precision Cobalt', hex: '#1D4ED8' },
                { id: 'navy' as const, label: 'Deep Navy', hex: '#0F172A' },
                { id: 'steel' as const, label: 'Steel Blue', hex: '#0284C7' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setForm({ ...form, accentStyle: opt.id, primaryColor: opt.hex });
                    setSaved(false);
                  }}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border ${
                    form.accentStyle === opt.id
                      ? 'border-blue-700 bg-blue-50 text-blue-900'
                      : 'border-slate-300 text-slate-700 bg-white'
                  }`}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-sm border border-black/10"
                    style={{ backgroundColor: opt.hex }}
                  />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {saved && (
          <div className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>White-label branding updated across Seller and Client views.</span>
          </div>
        )}

        <div className="pt-3 border-t border-slate-200 flex justify-end">
          <button
            type="submit"
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
          >
            Save Branding
          </button>
        </div>
      </form>

      {/* Live Preview */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500 mb-3">Live Client Portal Preview</p>
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
            <div
              className="px-4 py-3 text-white flex items-center justify-between"
              style={{ backgroundColor: form.primaryColor }}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded bg-white/15 flex items-center justify-center font-display font-bold text-xs">
                  {form.logoMonogram || 'WL'}
                </div>
                <span className="font-display font-semibold text-sm">{form.agencyName}</span>
              </div>
              <span className="text-xs opacity-90 font-mono">{form.customDomain}</span>
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-slate-600">{form.tagline}</p>
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <p className="text-xs font-medium text-slate-500 mb-1">Chat Widget Greeting</p>
                <p className="text-sm text-slate-900">{form.widgetGreeting}</p>
              </div>
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-500 mt-4">
          Support footer link: <span className="font-mono">{form.supportEmail}</span>
        </p>
      </div>
    </div>
  );
}

function SellerPricingControls({
  tiers,
  onUpdateTier,
}: {
  tiers: ReturnType<typeof useHub>['state']['pricingTiers'];
  onUpdateTier: (tierId: string, patch: Partial<(typeof tiers)[number]>) => void;
}) {
  const [savedId, setSavedId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-bold text-slate-950">Client Pricing Controls</h2>
        <p className="text-sm text-slate-600 mt-1">
          Set the monthly retainers, onboarding fees, and included usage limits you charge business clients.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {tiers.map((tier) => (
          <div
            key={tier.id}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <input
                    type="text"
                    value={tier.name}
                    onChange={(e) => {
                      onUpdateTier(tier.id, { name: e.target.value });
                      setSavedId(tier.id);
                    }}
                    aria-label={`${tier.name} plan name`}
                    className="font-display font-bold text-lg text-slate-950 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-600 focus:outline-none w-full"
                  />
                  <p className="text-xs text-slate-500 mt-0.5">{tier.audience}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Monthly ($/mo)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tier.monthlyPrice}
                    onChange={(e) => {
                      onUpdateTier(tier.id, { monthlyPrice: Math.max(0, Number(e.target.value)) });
                      setSavedId(tier.id);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Setup Fee ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tier.setupFee}
                    onChange={(e) => {
                      onUpdateTier(tier.id, { setupFee: Math.max(0, Number(e.target.value)) });
                      setSavedId(tier.id);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono font-semibold border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Voice Minutes
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={tier.includedMinutes}
                    onChange={(e) => {
                      onUpdateTier(tier.id, {
                        includedMinutes: Math.max(0, Number(e.target.value)),
                      });
                      setSavedId(tier.id);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Chat Sessions
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={tier.includedChats}
                    onChange={(e) => {
                      onUpdateTier(tier.id, {
                        includedChats: Math.max(0, Number(e.target.value)),
                      });
                      setSavedId(tier.id);
                    }}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tier.isFeatured}
                  onChange={(e) => {
                    onUpdateTier(tier.id, { isFeatured: e.target.checked });
                    setSavedId(tier.id);
                  }}
                  className="w-4 h-4 text-blue-700 rounded border-slate-300"
                />
                <span>Highlight as Popular</span>
              </label>
              {savedId === tier.id && (
                <span className="text-xs font-medium text-emerald-700">Synced</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
