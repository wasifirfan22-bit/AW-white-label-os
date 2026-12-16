import ChatWidget from '../components/ChatWidget';
import { leadCaptureEnabled, offlineState } from '../lib/chatbot';
import type { Agent, ChatMessage, Client, KnowledgeSource } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent;
  sources: KnowledgeSource[];
  messages: ChatMessage[];
  onMessages: (msgs: ChatMessage[]) => void;
  onLead: (name: string, phone: string, note: string, collectedData: Record<string, string>) => void | boolean | Promise<boolean | void>;
  accent: string;
  onBack: () => void;
  demoMode?: boolean;
}

export default function WidgetDemo({ client, agent, sources, messages, onMessages, onLead, accent, onBack, demoMode }: Props) {
  const leadCapture = leadCaptureEnabled(agent);
  const offline = offlineState(agent);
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
          booking.{leadCapture
            ? ' During a booking, the agent will ask for the data fields enabled in the Studio.'
            : ' Lead capture is off for this agent, so the chat answers questions and routes visitors to contact the business directly — it will not ask for a name or phone number.'}
        </p>
        <div className="grid3">
          <div className="card"><h3>Services</h3><p className="muted">Answers come from the agent's knowledge — exactly what the seller wrote in the agent builder.</p></div>
          <div className="card"><h3>Booking</h3><p className="muted">{leadCapture
            ? 'Type "booking" in the chat and the agent will ask for your name and number.'
            : 'Lead capture is off — type "booking" and the agent routes you to contact the business directly instead of taking details here.'}</p></div>
          <div className="card"><h3>{offline.offline ? 'Currently away' : '24/7 answers'}</h3><p className="muted">{offline.offline
            ? `This agent is ${offline.status}, so the widget honestly shows "Away" with the offline message until it is set active.`
            : 'Visitors get answers even at night, so no lead is ever missed.'}</p></div>
        </div>
      </div>
      <ChatWidget agent={agent} businessName={client.businessName} sources={sources} messages={messages} onMessages={onMessages} onLead={onLead} accent={accent} demoMode={demoMode} />
    </div>
  );
}
