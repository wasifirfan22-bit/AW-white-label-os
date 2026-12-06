import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Minimize2, RotateCcw, Send } from 'lucide-react';
import { useHub } from '../context/HubContext';
import { ChatMessage } from '../types/hub';

function buildLocalBotReply(
  input: string,
  businessName: string,
  hours: string,
  bookingUrl: string,
  systemGoal: string
): string {
  const lower = input.toLowerCase();
  if (lower.includes('hour') || lower.includes('open') || lower.includes('when')) {
    return `${businessName} is available during ${hours}. Would you like me to hold an appointment slot for you?`;
  }
  if (lower.includes('book') || lower.includes('appoint') || lower.includes('schedule') || lower.includes('slot')) {
    return `We have openings tomorrow at 10:30 AM and 2:15 PM. You can confirm directly at ${bookingUrl}, or share your preferred time and phone number here.`;
  }
  if (lower.includes('price') || lower.includes('cost') || lower.includes('insurance') || lower.includes('fee')) {
    return `We provide upfront estimates before any visit and work with major plans. Share what service you are looking for and I will send the exact rate range for ${businessName}.`;
  }
  if (lower.includes('thank') || lower.includes('bye')) {
    return `Happy to help. Reach out anytime if you need anything else from ${businessName}.`;
  }
  return `Thanks for asking about "${input.trim()}". At ${businessName}, our team handles that daily (${systemGoal.slice(0, 95)}${systemGoal.length > 95 ? '...' : ''}). Would you like to book a quick visit or request a callback?`;
}

export function ChatbotDemoPage() {
  const { state, selectedAgentId, setSelectedAgentId } = useHub();

  const chatbotAgents = state.agents.filter((a) => a.type === 'chatbot');
  const activeAgent =
    chatbotAgents.find((a) => a.id === selectedAgentId) ??
    chatbotAgents[0] ??
    state.agents[0];
  const client = state.clients.find((c) => c.id === activeAgent?.clientId);

  const [widgetOpen, setWidgetOpen] = useState(true);
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeAgent) return;
    setMessages([
      {
        id: `msg-init-${activeAgent.id}`,
        sender: 'agent',
        text: activeAgent.greetingMessage || state.sellerBranding.widgetGreeting,
        timestamp: 'Just now',
      },
    ]);
  }, [activeAgent?.id, activeAgent?.greetingMessage, state.sellerBranding.widgetGreeting]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || !activeAgent) return;

    const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const visitorMsg: ChatMessage = {
      id: `v-${Date.now()}`,
      sender: 'visitor',
      text: trimmed,
      timestamp: nowLabel,
    };

    const replyText = buildLocalBotReply(
      trimmed,
      client?.businessName ?? 'our office',
      activeAgent.businessHours,
      activeAgent.bookingUrl,
      activeAgent.systemGoal
    );

    setMessages((prev) => [...prev, visitorMsg]);
    setInputText('');

    window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: 'agent',
          text: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }, 320);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(inputText);
  };

  const handleResetChat = () => {
    if (!activeAgent) return;
    setMessages([
      {
        id: `msg-reset-${Date.now()}`,
        sender: 'agent',
        text: activeAgent.greetingMessage || state.sellerBranding.widgetGreeting,
        timestamp: 'Just now',
      },
    ]);
  };

  const accentColor = state.sellerBranding.primaryColor || '#1D4ED8';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
            Website Chatbot Widget Demo
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Interactive client website preview displaying your white-label chat widget.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="chatbot-agent-select" className="text-xs font-medium text-slate-600">
            Active Chatbot:
          </label>
          <select
            id="chatbot-agent-select"
            value={activeAgent?.id ?? ''}
            onChange={(e) => setSelectedAgentId(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            {state.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.type === 'chatbot' ? 'Chatbot' : 'Voice'})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Simulated Client Website Canvas + Live Widget */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Simulated Client Webpage Preview */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between">
            <span className="font-mono text-xs text-slate-600 truncate">
              https://{(client?.businessName ?? 'clientbusiness').toLowerCase().replace(/[^a-z0-9]/g, '')}.com
            </span>
            <span className="text-xs text-slate-500">Client Website Preview</span>
          </div>

          <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between space-y-6">
            <div>
              <p className="text-xs font-medium text-blue-700 mb-2">
                {client?.niche ?? 'Local Service'}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 mb-3">
                {client?.businessName ?? 'Client Business'}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed max-w-lg mb-6">
                Welcome to {client?.businessName ?? 'our practice'}. Use the live website assistant on the right to check office hours, ask pricing questions, or request an appointment slot.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-xs font-medium text-slate-500">Coverage Hours</p>
                  <p className="text-sm font-medium text-slate-900 mt-1">
                    {activeAgent?.businessHours}
                  </p>
                </div>
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                  <p className="text-xs font-medium text-slate-500">Booking Destination</p>
                  <p className="text-xs font-mono text-slate-800 mt-1 truncate">
                    {activeAgent?.bookingUrl}
                  </p>
                </div>
              </div>
            </div>

            <div>
              <p className="text-xs font-medium text-slate-500 mb-2">Quick Test Prompts</p>
              <div className="flex flex-wrap gap-2">
                {[
                  'What are your hours?',
                  'Book an appointment',
                  'Pricing & insurance info',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setWidgetOpen(true);
                      sendMessage(prompt);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Live Embeddable Chat Widget Box */}
        <div className="lg:col-span-5 flex flex-col justify-end">
          {widgetOpen ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-[520px] shadow-sm">
              {/* Widget Header */}
              <div
                className="px-4 py-3.5 text-white flex items-center justify-between gap-3 shrink-0"
                style={{ backgroundColor: accentColor }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center font-display font-bold text-xs shrink-0">
                    {state.sellerBranding.logoMonogram}
                  </div>
                  <div className="min-w-0">
                    <p className="font-display font-semibold text-sm truncate">
                      {client?.businessName ?? activeAgent?.name}
                    </p>
                    <p className="text-xs text-white/80 truncate">
                      Assistant by {state.sellerBranding.agencyName}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleResetChat}
                    aria-label="Reset conversation"
                    className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-white/15"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setWidgetOpen(false)}
                    aria-label="Minimize chat widget"
                    className="w-8 h-8 flex items-center justify-center rounded-md hover:bg-white/15"
                  >
                    <Minimize2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Messages Feed */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.sender === 'visitor' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        msg.sender === 'visitor'
                          ? 'bg-blue-700 text-white'
                          : 'bg-white border border-slate-200 text-slate-900'
                      }`}
                    >
                      {msg.text}
                    </div>
                    <span className="text-[11px] text-slate-400 mt-1 px-1">{msg.timestamp}</span>
                  </div>
                ))}
                <div ref={scrollEndRef} />
              </div>

              {/* Composer */}
              <form
                onSubmit={handleFormSubmit}
                className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
              >
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Type a message..."
                  className="flex-1 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                />
                <button
                  type="submit"
                  aria-label="Send message"
                  className="w-10 h-10 flex items-center justify-center rounded-lg text-white shrink-0 transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accentColor }}
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center flex flex-col items-center justify-center h-[520px]">
              <p className="text-sm text-slate-600 mb-4">Chat widget is minimized.</p>
              <button
                type="button"
                onClick={() => setWidgetOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white rounded-lg"
                style={{ backgroundColor: accentColor }}
              >
                <MessageSquare className="w-4 h-4" />
                Open Chat Widget
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
