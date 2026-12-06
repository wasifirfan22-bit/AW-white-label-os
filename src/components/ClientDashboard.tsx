import React, { useState } from 'react';
import { Check, Copy, MessageSquare, PhoneCall } from 'lucide-react';
import { useHub } from '../context/HubContext';

export function ClientDashboard() {
  const { state, selectedClientId, setSelectedClientId, openAgentDemo } = useHub();
  const [copiedEmbed, setCopiedEmbed] = useState(false);

  const client =
    state.clients.find((c) => c.id === selectedClientId) ?? state.clients[0];
  const clientAgents = state.agents.filter((a) => a.clientId === client?.id);
  const totalInteractions = clientAgents.reduce((sum, a) => sum + a.totalInteractions, 0);
  const avgConversion =
    clientAgents.length > 0
      ? Math.round(
          clientAgents.reduce((sum, a) => sum + a.conversionRate, 0) / clientAgents.length
        )
      : 0;

  const chatbotAgent = clientAgents.find((a) => a.type === 'chatbot');
  const embedSnippet = `<script src="https://${state.sellerBranding.customDomain}/widget.js" data-client="${client?.id ?? 'demo'}" data-agent="${chatbotAgent?.id ?? 'default'}" async></script>`;

  const handleCopy = () => {
    navigator.clipboard?.writeText(embedSnippet).catch(() => undefined);
    setCopiedEmbed(true);
    setTimeout(() => setCopiedEmbed(false), 2000);
  };

  if (!client) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-slate-700">No business clients available yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Branded Client Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-blue-700 mb-1">
            Powered by {state.sellerBranding.agencyName} · {state.sellerBranding.supportEmail}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
            {client.businessName}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {client.niche} · Primary contact: {client.contactName}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="preview-client-select" className="text-xs font-medium text-slate-600">
            Preview Account:
          </label>
          <select
            id="preview-client-select"
            value={client.id}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {state.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.businessName}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Assigned AI Agents</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {clientAgents.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">Voice & website coverage</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Handled Calls & Chats</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {totalInteractions.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1">Recorded conversations</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Lead Booking Rate</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {avgConversion}%
          </p>
          <p className="text-xs text-slate-500 mt-1 font-mono">
            Plan: ${client.monthlyRate}/mo · {client.status === 'active' ? 'Active' : 'Paused'}
          </p>
        </div>
      </div>

      {/* Client Agents */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-lg font-semibold text-slate-950 mb-4">
          Your Active Voice & Chat Agents
        </h2>

        {clientAgents.length === 0 ? (
          <p className="text-sm text-slate-600 py-4">
            No agents have been assigned to {client.businessName} yet. Switch to the Seller role to create one in the Agent Builder.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {clientAgents.map((agent) => (
              <div
                key={agent.id}
                className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <p className="font-display font-semibold text-slate-950">{agent.name}</p>
                    <span className="text-xs text-slate-500">
                      · {agent.type === 'calling' ? 'Calling Agent' : 'Website Chatbot'}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">{agent.greetingMessage}</p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    Hours: {agent.businessHours} · {agent.totalInteractions} interactions
                  </p>
                </div>

                <div className="shrink-0">
                  {agent.type === 'calling' ? (
                    <button
                      type="button"
                      onClick={() => openAgentDemo(agent.id, 'call')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      Test Call Simulation
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openAgentDemo(agent.id, 'chatbot')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Test Chat Widget
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Website Widget Embed Code */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-950">
              Website Chatbot Embed Code
            </h2>
            <p className="text-xs text-slate-500">
              Paste before the closing body tag on {client.businessName}’s website.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg self-start sm:self-auto"
          >
            {copiedEmbed ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedEmbed ? 'Copied' : 'Copy Snippet'}
          </button>
        </div>
        <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto">
          {embedSnippet}
        </pre>
      </div>
    </div>
  );
}
