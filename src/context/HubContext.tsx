import React, { createContext, useContext, useEffect, useState } from 'react';
import { INITIAL_HUB_STATE } from '../data/initialState';
import {
  AIAgent,
  AppView,
  BusinessClient,
  HubState,
  PlatformSettings,
  PricingTier,
  RecordStatus,
  SellerBranding,
  SellerTab,
  UserRole,
} from '../types/hub';

const STORAGE_KEY = 'aw_whitelabel_hub_state_v1';

interface HubContextValue {
  state: HubState;
  role: UserRole;
  activeView: AppView;
  sellerTab: SellerTab;
  selectedClientId: string;
  selectedAgentId: string;
  setRole: (role: UserRole) => void;
  setActiveView: (view: AppView) => void;
  setSellerTab: (tab: SellerTab) => void;
  setSelectedClientId: (clientId: string) => void;
  setSelectedAgentId: (agentId: string) => void;
  navigateToRoleHome: (role: UserRole) => void;
  updatePlatformSettings: (patch: Partial<PlatformSettings>) => void;
  updateSellerStatus: (sellerId: string, status: RecordStatus) => void;
  updateSellerBranding: (patch: Partial<SellerBranding>) => void;
  updatePricingTier: (tierId: string, patch: Partial<PricingTier>) => void;
  addClient: (client: Omit<BusinessClient, 'id' | 'createdAt'>) => BusinessClient;
  toggleClientStatus: (clientId: string) => void;
  addAgent: (agent: Omit<AIAgent, 'id' | 'totalInteractions' | 'conversionRate' | 'lastUpdated'>) => AIAgent;
  toggleAgentStatus: (agentId: string) => void;
  openAgentDemo: (agentId: string, mode: 'chatbot' | 'call') => void;
  resetDemoState: () => void;
}

const HubContext = createContext<HubContextValue | null>(null);

function loadStoredState(): HubState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_HUB_STATE;
    const parsed = JSON.parse(raw) as Partial<HubState>;
    if (!parsed.platformSettings || !parsed.clients || !parsed.agents) {
      return INITIAL_HUB_STATE;
    }
    return {
      ...INITIAL_HUB_STATE,
      ...parsed,
      platformSettings: {
        ...INITIAL_HUB_STATE.platformSettings,
        ...parsed.platformSettings,
      },
      sellerBranding: {
        ...INITIAL_HUB_STATE.sellerBranding,
        ...parsed.sellerBranding,
      },
    };
  } catch {
    return INITIAL_HUB_STATE;
  }
}

export function HubProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<HubState>(() => loadStoredState());
  const [role, setRole] = useState<UserRole>('seller');
  const [activeView, setActiveView] = useState<AppView>('landing');
  const [sellerTab, setSellerTab] = useState<SellerTab>('overview');
  const [selectedClientId, setSelectedClientId] = useState<string>(INITIAL_HUB_STATE.clients[0].id);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(INITIAL_HUB_STATE.agents[0].id);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }, [state]);

  const navigateToRoleHome = (nextRole: UserRole) => {
    setRole(nextRole);
    if (nextRole === 'owner') {
      setActiveView('owner-dashboard');
    } else if (nextRole === 'seller') {
      setActiveView('seller-dashboard');
    } else {
      setActiveView('client-dashboard');
    }
  };

  const updatePlatformSettings = (patch: Partial<PlatformSettings>) => {
    setState((prev) => ({
      ...prev,
      platformSettings: {
        ...prev.platformSettings,
        ...patch,
      },
    }));
  };

  const updateSellerStatus = (sellerId: string, status: RecordStatus) => {
    setState((prev) => ({
      ...prev,
      sellers: prev.sellers.map((s) => (s.id === sellerId ? { ...s, licenseStatus: status } : s)),
    }));
  };

  const updateSellerBranding = (patch: Partial<SellerBranding>) => {
    setState((prev) => ({
      ...prev,
      sellerBranding: {
        ...prev.sellerBranding,
        ...patch,
      },
      sellers: prev.sellers.map((s, idx) =>
        idx === 0
          ? {
              ...s,
              agencyName: patch.agencyName ?? s.agencyName,
              customDomain: patch.customDomain ?? s.customDomain,
            }
          : s
      ),
    }));
  };

  const updatePricingTier = (tierId: string, patch: Partial<PricingTier>) => {
    setState((prev) => ({
      ...prev,
      pricingTiers: prev.pricingTiers.map((t) => (t.id === tierId ? { ...t, ...patch } : t)),
    }));
  };

  const addClient = (clientInput: Omit<BusinessClient, 'id' | 'createdAt'>): BusinessClient => {
    const newClient: BusinessClient = {
      ...clientInput,
      id: `cli-${Date.now().toString(36)}`,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setState((prev) => ({
      ...prev,
      clients: [newClient, ...prev.clients],
    }));
    setSelectedClientId(newClient.id);
    return newClient;
  };

  const toggleClientStatus = (clientId: string) => {
    setState((prev) => ({
      ...prev,
      clients: prev.clients.map((c) =>
        c.id === clientId
          ? { ...c, status: c.status === 'active' ? 'paused' : 'active' }
          : c
      ),
    }));
  };

  const addAgent = (
    agentInput: Omit<AIAgent, 'id' | 'totalInteractions' | 'conversionRate' | 'lastUpdated'>
  ): AIAgent => {
    const newAgent: AIAgent = {
      ...agentInput,
      id: `agt-${Date.now().toString(36)}`,
      totalInteractions: 0,
      conversionRate: 0,
      lastUpdated: new Date().toISOString().slice(0, 10),
    };
    setState((prev) => ({
      ...prev,
      agents: [newAgent, ...prev.agents],
    }));
    setSelectedAgentId(newAgent.id);
    return newAgent;
  };

  const toggleAgentStatus = (agentId: string) => {
    setState((prev) => ({
      ...prev,
      agents: prev.agents.map((a) =>
        a.id === agentId
          ? { ...a, status: a.status === 'active' ? 'paused' : 'active' }
          : a
      ),
    }));
  };

  const openAgentDemo = (agentId: string, mode: 'chatbot' | 'call') => {
    setSelectedAgentId(agentId);
    setActiveView(mode === 'chatbot' ? 'chatbot-demo' : 'call-simulator');
  };

  const resetDemoState = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setState(INITIAL_HUB_STATE);
    setSelectedClientId(INITIAL_HUB_STATE.clients[0].id);
    setSelectedAgentId(INITIAL_HUB_STATE.agents[0].id);
  };

  return (
    <HubContext.Provider
      value={{
        state,
        role,
        activeView,
        sellerTab,
        selectedClientId,
        selectedAgentId,
        setRole,
        setActiveView,
        setSellerTab,
        setSelectedClientId,
        setSelectedAgentId,
        navigateToRoleHome,
        updatePlatformSettings,
        updateSellerStatus,
        updateSellerBranding,
        updatePricingTier,
        addClient,
        toggleClientStatus,
        addAgent,
        toggleAgentStatus,
        openAgentDemo,
        resetDemoState,
      }}
    >
      {children}
    </HubContext.Provider>
  );
}

export function useHub() {
  const ctx = useContext(HubContext);
  if (!ctx) {
    throw new Error('useHub must be used inside HubProvider');
  }
  return ctx;
}
