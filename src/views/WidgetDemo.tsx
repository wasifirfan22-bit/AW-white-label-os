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
      <button className="btn ghost" onClick={onBack}>← Dashboard par wapas</button>
      <div className="demo-hero">
        <p className="eyebrow">Demo business page — asal client ki website aisi dikhegi</p>
        <h1>{client.businessName}</h1>
        <p className="lead">
          {client.city} · {client.phone} · {client.type === 'salon' ? 'Salon services aur bridal packages' : client.type === 'clinic' ? 'Dental care aur appointments' : client.type === 'restaurant' ? 'Khana, booking aur orders' : client.type === 'gym' ? 'Fitness aur memberships' : 'Hamari services'}
        </p>
        <p>
          Neeche right corner par chat button hai — wahi widget jo client ki asal website par
          lagega. Sawal pooch kar test karein, masalan price, timings ya booking. Booking par
          agent Studio mein ON kiye gaye data fields poochega.
        </p>
        <div className="grid3">
          <div className="card"><h3>Services</h3><p className="muted">Agent ki knowledge se jawab milta hai — jo seller ne agent builder mein likha.</p></div>
          <div className="card"><h3>Booking</h3><p className="muted">Chat mein "booking" likhein, agent naam aur number maangega.</p></div>
          <div className="card"><h3>24/7 jawab</h3><p className="muted">Raat ko bhi visitor ko jawab milta hai, lead haath se nahi jati.</p></div>
        </div>
      </div>
      <ChatWidget agent={agent} businessName={client.businessName} sources={sources} messages={messages} onMessages={onMessages} onLead={onLead} accent={accent} />
    </div>
  );
}
