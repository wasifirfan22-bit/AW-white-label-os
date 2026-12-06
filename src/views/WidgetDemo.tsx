import ChatWidget from '../components/ChatWidget';
import type { Agent, ChatMessage, Client, KnowledgeSource } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent;
  sources: KnowledgeSource[];
  messages: ChatMessage[];
  onMessages: (msgs: ChatMessage[]) => void;
  onLead: (name: string, phone: string, note: string, collectedData: Record<string, string>) => void;
  accent: string;
  onBack: () => void;
}

export default function WidgetDemo({ client, agent, sources, messages, onMessages, onLead, accent, onBack }: Props) {
  return (
    <div className="demo-page">
      <button className="btn ghost" onClick={onBack}>← Back to dashboard</button>
      <div className="demo-hero">
        <p className="eyebrow">Demo business page — this is how a real client website will look</p>
        <h1>{client.businessName}</h1>
        <p className="lead">
          {client.city} · {client.phone} · {client.type === 'salon' ? 'Salon services and bridal packages' : client.type === 'clinic' ? 'Dental care and appointments' : client.type === 'restaurant' ? 'Food, bookings and orders' : client.type === 'gym' ? 'Fitness and memberships' : 'Our services'}
        </p>
        <p>
          The chat button in the bottom-right corner is the same widget that will be installed
          on the client's real website. Try asking about prices, opening hours, or making a
          booking. During a booking, the agent will ask for the data fields enabled in the Studio.
        </p>
        <div className="grid3">
          <div className="card"><h3>Services</h3><p className="muted">Answers come from the agent's knowledge — exactly what the seller wrote in the agent builder.</p></div>
          <div className="card"><h3>Booking</h3><p className="muted">Type "booking" in the chat and the agent will ask for your name and number.</p></div>
          <div className="card"><h3>24/7 answers</h3><p className="muted">Visitors get answers even at night, so no lead is ever missed.</p></div>
        </div>
      </div>
      <ChatWidget agent={agent} businessName={client.businessName} sources={sources} messages={messages} onMessages={onMessages} onLead={onLead} accent={accent} />
    </div>
  );
}
