import { useState } from 'react';
import type { Agent, AppState, Client } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent | undefined;
  state: AppState;
  accent: string;
  onBack: () => void;
  onToggleAgent: (agentId: string) => void;
  onSupportSend: (clientId: string, text: string) => void;
}

export default function ClientPortal({ client, agent, state, accent, onBack, onToggleAgent, onSupportSend }: Props) {
  const chats = state.chats[client.id] ?? [];
  const calls = state.calls.filter((c) => c.clientId === client.id);
  const leads = state.leads.filter((l) => l.clientId === client.id);
  const support = state.support.filter((s) => s.clientId === client.id);
  const chatCount = chats.filter((m) => m.role === 'user').length;
  const [supportDraft, setSupportDraft] = useState('');
  const [supportMsg, setSupportMsg] = useState('');

  return (
    <div className="portal">
      <button className="btn ghost" onClick={onBack}>← Seller dashboard</button>
      <h1>{client.businessName}</h1>
      <p className="muted">Client portal — business owner ko ye nazar aata hai. {client.city} · {client.phone}</p>

      <div className="grid3">
        <div className="card kpi">
          <span className="kpi-num">{agent ? (agent.status === 'active' ? 'ON' : agent.status === 'paused' ? 'Paused' : 'Draft') : '—'}</span>
          <span>Agent status {agent ? `(${agent.name})` : '(agent nahi bana)'}</span>
          {agent && (
            <button className="btn small" onClick={() => onToggleAgent(agent.id)}>
              {agent.active ? 'Agent band karein' : 'Agent chalu karein'}
            </button>
          )}
        </div>
        <div className="card kpi">
          <span className="kpi-num">{agent ? agent.chatsCount : chatCount}</span>
          <span>Chats (widget se)</span>
        </div>
        <div className="card kpi">
          <span className="kpi-num">{agent ? agent.callsCount : calls.length}</span>
          <span>Test calls</span>
        </div>
      </div>

      <div className="card wide">
        <h2>Chat history</h2>
        {chats.length === 0 ? (
          <p className="muted">Abhi koi chat nahi. Seller dashboard se "Widget demo" khol kar chat karein, history yahan aayegi.</p>
        ) : (
          <div className="transcript">
            {chats.map((m, i) => (
              <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
            ))}
          </div>
        )}
      </div>

      <div className="card wide">
        <h2>Calls</h2>
        {calls.length === 0 ? (
          <p className="muted">Abhi koi call nahi. Asal calls Phase 2 mein telephony ke baad yahan aayengi.</p>
        ) : (
          <ul className="list">
            {calls.map((c) => (
              <li key={c.id}>
                <strong>{c.caller}</strong> · {c.at} · {c.durationSec}s {c.demo && <span className="tag">Demo</span>}
                <div className="muted">{c.summary}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Leads (chat se aayi hui)</h2>
        {leads.length === 0 ? (
          <p className="muted">Abhi koi lead nahi. Widget demo mein booking maang kar test karein — lead yahan aayegi.</p>
        ) : (
          <ul className="list">
            {leads.map((l) => (
              <li key={l.id}>
                <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                <div className="muted">{l.at} — {l.note}</div>
                {l.collectedData && Object.keys(l.collectedData).length > 0 && (
                  <div className="collected">
                    {Object.entries(l.collectedData).map(([k, v]) => <span key={k} className="tag">{k}: {v}</span>)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Seller ko support message bhejein</h2>
        <div className="transcript">
          {support.length === 0 && <p className="muted">Abhi koi message nahi.</p>}
          {support.map((s) => (
            <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
              <strong>{s.from === 'client' ? 'Aap' : 'Seller'}:</strong> {s.text}
              <div className="muted small">{s.at}</div>
            </div>
          ))}
        </div>
        <form
          className="widget-input inline"
          onSubmit={(e) => {
            e.preventDefault();
            if (!supportDraft.trim()) return;
            onSupportSend(client.id, supportDraft.trim());
            setSupportDraft('');
            setSupportMsg('Message seller ko bhej diya gaya. Seller dashboard ke Support tab mein nazar aayega.');
          }}
        >
          <input value={supportDraft} onChange={(e) => setSupportDraft(e.target.value)} placeholder="Masalan: agent ki timing change karni hai…" aria-label="Support message" />
          <button type="submit">Bhejein</button>
        </form>
        {supportMsg && <p className="ok">{supportMsg}</p>}
      </div>

      <div className="card wide">
        <h2>Usage aur billing</h2>
        <p>Monthly plan (seller ne set kiya): <strong>Rs. {client.monthlyPrice.toLocaleString()}</strong></p>
        <p className="muted">AI usage seller ki apni API keys se bill hota hai. Asal usage numbers Phase 2 mein provider se aayenge.</p>
      </div>
    </div>
  );
}
