import { useState } from 'react';
import TestCall from './TestCall';
import type { Agent, Client, KnowledgeSource } from '../lib/types';

interface Props {
  agent: Agent | undefined;
  client: Client | undefined;
  sources: KnowledgeSource[];
  accent: string;
  onCallDone: (collectedData: Record<string, string>) => void;
  onHome: () => void;
}

// Public demo page a prospect opens from the emailed test link.
// Demo mode: the agent is resolved from this browser's local store.
export default function TestLinkPage({ agent, client, sources, accent, onCallDone, onHome }: Props) {
  const [calling, setCalling] = useState(false);

  if (!agent || !client) {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <h1>Demo nahi mila</h1>
          <p className="muted">
            Is link ka agent is browser mein nahi mila. Demo mode mein agent seller ke browser
            mein save hota hai — link usi device/browser mein kholein jahan agent bana tha,
            ya seller se naya test link maangein.
          </p>
          <button className="btn" onClick={onHome}>Home par jayein</button>
        </div>
      </div>
    );
  }

  if (calling) {
    return (
      <TestCall
        client={client}
        agent={agent}
        sources={sources}
        accent={accent}
        onClose={() => setCalling(false)}
        onCallDone={onCallDone}
        closeLabel="Demo card par wapas"
      />
    );
  }

  return (
    <div className="testlink-wrap">
      <div className="card testlink-card">
        <p className="eyebrow">AI AGENT DEMO</p>
        <h1>{client.businessName.replace(/ \(Demo\)$/, '')}</h1>
        <p className="lead">Meet {agent.name} — Your AI Phone Assistant</p>
        <p className="muted">
          Ye aapke business ke liye banaya gaya demo agent hai. Neeche Call dabayein aur
          khud test karein ke agent sawalon ke jawab aur booking kaise karta hai.
        </p>
        <div className="call-avatar" style={{ background: accent }}>{agent.name.slice(0, 1)}</div>
        <div className="cta-row center">
          <button className="btn primary big" onClick={() => setCalling(true)}>Call {agent.name}</button>
        </div>
        <p className="muted small">
          Free test — up to 3 minutes. Asal call ke liye microphone chahiye hota hai;
          ye demo simulation hai, asal phone call Phase 2 mein telephony connect hone par chalegi.
          Test ke dauraan di gayi maloomat demo lead ke tor par save hoti hai.
        </p>
        <button className="btn ghost" onClick={onHome}>Home par jayein</button>
      </div>
    </div>
  );
}
