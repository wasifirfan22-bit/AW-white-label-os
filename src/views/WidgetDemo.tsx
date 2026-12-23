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
  // A voice-only agent has no website widget — the test link hides
  // chat for it, so this page must not claim a widget will be
  // installed on the client's site or let the seller test one.
  const voiceOnly = agent.agentType === 'voice';
  // Placeholder numbers (0300 0000000) are not the business's real
  // phone — never dress one up on the demo page.
  const shownPhone = client.phone && !/0{7,}$/.test(client.phone.replace(/\D/g, ''))
    ? client.phone : '';
  return (
    <div className="demo-page">
      <button className="btn ghost" onClick={onBack}>← Back to dashboard</button>
      <div className="demo-hero">
        <p className="eyebrow">Demo business page — this is how a real client website will look</p>
        <h1 style={{ overflowWrap: 'anywhere' }}>{client.businessName}</h1>
        <p className="lead" style={{ overflowWrap: 'anywhere' }}>
          {[...[client.city, shownPhone].filter((v) => v && v.trim() && v.trim() !== '—'),
            agent.industry?.trim() || (client.type === 'salon' ? 'Salon services and appointments' : client.type === 'clinic' ? 'Care and appointments' : client.type === 'restaurant' ? 'Food, bookings and orders' : client.type === 'gym' ? 'Fitness and memberships' : 'Our services'),
          ].join(' · ')}
        </p>
        {voiceOnly ? (
          <p>
            This is a voice-only agent, so there is no website chat widget to install or
            test here. Use the test call to try how it answers, or change the agent type
            to include chat if this client also wants a website chatbot.
          </p>
        ) : (
        <p>
          The chat button in the bottom-{agent.widget.position === 'left' ? 'left' : 'right'} corner is the same widget that will be installed
          on the client's real website.{offline.offline
            ? ` This agent is ${offline.status}, so visitors only see the Away message — chat, bookings and lead capture stay off until the agent is set active. Test the conversation in the Chatbot Builder preview meanwhile.`
            : ' Try asking about prices, opening hours, or making a booking.'}{!offline.offline && (leadCapture
            ? ' During a booking, the agent will ask for the data fields enabled in the Studio.'
            : ' Lead capture is off for this agent, so the chat answers questions and routes visitors to contact the business directly — it will not ask for a name or phone number.')}
          {' '}To change the greeting, colours or corner position, edit it in the
          Chatbot Builder (Bot Builder) and reopen this demo.
        </p>
        )}
        {!voiceOnly && (
        <div className="grid3">
          <div className="card"><h3>Services</h3><p className="muted">Answers come from the agent's knowledge — exactly what the seller wrote in the agent builder.</p></div>
          <div className="card"><h3>Booking</h3><p className="muted">{offline.offline
            ? 'Bookings are off while the agent is away — set the agent active to take bookings again.'
            : leadCapture
              ? 'Type "booking" in the chat and the agent will ask for your name and number.'
              : 'Lead capture is off — type "booking" and the agent routes you to contact the business directly instead of taking details here.'}</p></div>
          <div className="card"><h3>{offline.offline ? 'Currently away' : '24/7 answers'}</h3><p className="muted">{offline.offline
            ? `This agent is ${offline.status}, so the widget honestly shows "Away" with the offline message until it is set active.`
            : leadCapture
              ? 'Visitors get answers even at night, and booking details are captured for the business.'
              : 'Visitors get answers even at night; with lead capture off, they are routed to contact the business directly.'}</p></div>
        </div>
        )}
      </div>
      {!voiceOnly && <ChatWidget agent={agent} businessName={client.businessName} sources={sources} messages={messages} onMessages={onMessages} onLead={onLead} accent={accent} demoMode={demoMode} />}
    </div>
  );
}
