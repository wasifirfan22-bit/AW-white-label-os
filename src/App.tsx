import React from 'react';
import { CallSimulatorPage } from './components/CallSimulatorPage';
import { ChatbotDemoPage } from './components/ChatbotDemoPage';
import { ClientDashboard } from './components/ClientDashboard';
import { LandingPage } from './components/LandingPage';
import { OwnerDashboard, OwnerSettings } from './components/OwnerViews';
import { SellerDashboard } from './components/SellerDashboard';
import { WorkspaceShell } from './components/WorkspaceShell';
import { HubProvider, useHub } from './context/HubContext';

function HubRouter() {
  const { activeView, state } = useHub();

  if (activeView === 'landing') {
    return <LandingPage />;
  }

  const breadcrumbMap = {
    'owner-dashboard': 'Platform Owner / Sellers Overview',
    'owner-settings': 'Platform Owner / Fee & License Settings',
    'seller-dashboard': `Seller Portal / ${state.sellerBranding.agencyName}`,
    'client-dashboard': 'Business Client / Reporting & Embeds',
    'chatbot-demo': 'Interactive Demo / Website Chatbot Widget',
    'call-simulator': 'Interactive Demo / Test Call Simulation',
  } as const;

  return (
    <WorkspaceShell breadcrumb={breadcrumbMap[activeView]}>
      {activeView === 'owner-dashboard' && <OwnerDashboard />}
      {activeView === 'owner-settings' && <OwnerSettings />}
      {activeView === 'seller-dashboard' && <SellerDashboard />}
      {activeView === 'client-dashboard' && <ClientDashboard />}
      {activeView === 'chatbot-demo' && <ChatbotDemoPage />}
      {activeView === 'call-simulator' && <CallSimulatorPage />}
    </WorkspaceShell>
  );
}

export default function App() {
  return (
    <HubProvider>
      <HubRouter />
    </HubProvider>
  );
}
