import { useState } from 'react';
import type { Agent, AppState, Client } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent | undefined;
  state: AppState;
  accent: string;
  onBack: () => void;
  onToggleAgent: (agentId: string) => void;
  onSupportSend: (clientId: string, text: string) => Promise<boolean>;
  toggleError?: string;
  backLabel?: string;
  onSignOut?: () => void;
}

export default function ClientPortal({ client, agent, state, onBack, onToggleAgent, onSupportSend, toggleError, backLabel, onSignOut }: Props) {
  const chats = state.chats[client.id] ?? [];
  const calls = state.calls.filter((c) => c.clientId === client.id);
  const leads = state.leads.filter((l) => l.clientId === client.id);
  const support = state.support.filter((s) => s.clientId === client.id);
  const chatCount = chats.filter((m) => m.role === 'user').length;
  const [supportDraft, setSupportDraft] = useState('');
  const [supportMsg, setSupportMsg] = useState('');

  return (
    <div className="portal">
      <div className="row-actions">
        <button className="btn ghost" onClick={onBack}>{backLabel ?? '← Seller dashboard'}</button>
        {onSignOut && <button className="btn ghost" onClick={onSignOut}>Sign out</button>}
      </div>
      <h1>{client.businessName}</h1>
      <p className="muted">{client.city} · {client.phone}</p>

      <div className="card wide">
        <h2>Your AI agent</h2>
        {agent ? (
          <>
            <p>
              <strong>{agent.name}</strong> · {agent.status === 'active' ? 'ON' : agent.status === 'paused' ? 'Paused' : 'Draft'}
            </p>
            <p className="muted">Chats (from widget): {agent.chatsCount} · Test calls: {agent.callsCount}</p>
            <button className="btn small" onClick={() => onToggleAgent(agent.id)}>
              {agent.active ? 'Turn agent off' : 'Turn agent on'}
            </button>
            {toggleError && <p className="err">{toggleError}</p>}
          </>
        ) : (
          <>
            <p className="muted">No agent created yet. Your seller will set one up for you.</p>
            <p className="muted">Chats (from widget): {chatCount} · Test calls: {calls.length}</p>
          </>
        )}
      </div>

      <div className="card wide">
        <h2>Leads</h2>
        {leads.length === 0 ? (
          <p className="muted">No leads yet. When a visitor books through your chat widget, the lead will appear here.</p>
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
        <h2>Support</h2>
        <p className="muted">Message your seller here.</p>
        <div className="transcript">
          {support.length === 0 && <p className="muted">No messages yet.</p>}
          {support.map((s) => (
            <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
              <strong>{s.from === 'client' ? 'You' : 'Seller'}:</strong> {s.text}
              <div className="muted small">{s.at}</div>
            </div>
          ))}
        </div>
        <form
          className="widget-input inline"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!supportDraft.trim()) return;
            const ok = await onSupportSend(client.id, supportDraft.trim());
            if (!ok) {
              setSupportMsg('Message could not be sent. Please try again.');
              return;
            }
            setSupportDraft('');
            setSupportMsg('Message sent to your seller. It will appear in the Support tab of the seller dashboard.');
          }}
        >
          <input value={supportDraft} onChange={(e) => setSupportDraft(e.target.value)} placeholder="e.g. I would like to change the agent's hours…" aria-label="Support message" />
          <button type="submit">Send</button>
        </form>
        {supportMsg && <p className="ok">{supportMsg}</p>}
      </div>
    </div>
  );
}
