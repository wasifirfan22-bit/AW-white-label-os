import React, { useState } from 'react';
import {
  Bot,
  Building2,
  CreditCard,
  Home,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Palette,
  PhoneCall,
  PlusCircle,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { useHub } from '../context/HubContext';
import { AppView, SellerTab, UserRole } from '../types/hub';

interface WorkspaceShellProps {
  breadcrumb: string;
  children: React.ReactNode;
}

export function WorkspaceShell({ breadcrumb, children }: WorkspaceShellProps) {
  const {
    state,
    role,
    activeView,
    sellerTab,
    setActiveView,
    setSellerTab,
    navigateToRoleHome,
  } = useHub();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const roles: { id: UserRole; label: string }[] = [
    { id: 'owner', label: 'Platform Owner' },
    { id: 'seller', label: 'Seller' },
    { id: 'client', label: 'Business Client' },
  ];

  const handleSellerNav = (tab: SellerTab) => {
    setSellerTab(tab);
    setActiveView('seller-dashboard');
    setSidebarOpen(false);
  };

  const handleViewNav = (view: AppView) => {
    setActiveView(view);
    setSidebarOpen(false);
  };

  const isBrandWhiteLabel = role === 'seller' || role === 'client';
  const sidebarBrandTitle = isBrandWhiteLabel
    ? state.sellerBranding.agencyName
    : state.platformSettings.platformName;
  const sidebarMonogram = isBrandWhiteLabel ? state.sellerBranding.logoMonogram : 'AW';

  const navContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 h-16 border-b border-slate-200 flex items-center gap-3 shrink-0">
        <div className="w-8 h-8 rounded-lg bg-blue-700 text-white font-display font-bold text-xs flex items-center justify-center shrink-0">
          {sidebarMonogram}
        </div>
        <span className="font-display font-bold text-sm text-slate-950 truncate">
          {sidebarBrandTitle}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {role === 'owner' && (
          <div>
            <p className="px-3 text-xs font-medium text-slate-500 mb-2">Platform Owner</p>
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => handleViewNav('owner-dashboard')}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                  activeView === 'owner-dashboard'
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                <span>Sellers Overview</span>
              </button>
              <button
                type="button"
                onClick={() => handleViewNav('owner-settings')}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                  activeView === 'owner-settings'
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span>Platform Fee Settings</span>
              </button>
            </nav>
          </div>
        )}

        {role === 'seller' && (
          <div>
            <p className="px-3 text-xs font-medium text-slate-500 mb-2">Seller Workspace</p>
            <nav className="space-y-1">
              {[
                { id: 'overview' as SellerTab, label: 'Overview', icon: LayoutDashboard },
                { id: 'clients' as SellerTab, label: 'Clients List', icon: Users },
                { id: 'agents' as SellerTab, label: 'Agents List', icon: Bot },
                { id: 'add-client' as SellerTab, label: 'Add Client', icon: PlusCircle },
                { id: 'agent-builder' as SellerTab, label: 'Agent Builder', icon: PhoneCall },
                { id: 'branding' as SellerTab, label: 'Branding Settings', icon: Palette },
                { id: 'pricing' as SellerTab, label: 'Pricing Controls', icon: CreditCard },
              ].map((item) => {
                const Icon = item.icon;
                const active = activeView === 'seller-dashboard' && sellerTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSellerNav(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                      active
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}

        {role === 'client' && (
          <div>
            <p className="px-3 text-xs font-medium text-slate-500 mb-2">Business Client</p>
            <nav className="space-y-1">
              <button
                type="button"
                onClick={() => handleViewNav('client-dashboard')}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                  activeView === 'client-dashboard'
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span>Client Portal</span>
              </button>
            </nav>
          </div>
        )}

        <div>
          <p className="px-3 text-xs font-medium text-slate-500 mb-2">Interactive Demos</p>
          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => handleViewNav('chatbot-demo')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                activeView === 'chatbot-demo'
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              <span>Website Chatbot Demo</span>
            </button>
            <button
              type="button"
              onClick={() => handleViewNav('call-simulator')}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                activeView === 'call-simulator'
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <PhoneCall className="w-4 h-4 shrink-0" />
              <span>Test Call Simulator</span>
            </button>
          </nav>
        </div>
      </div>

      <div className="p-3 border-t border-slate-200">
        <button
          type="button"
          onClick={() => handleViewNav('landing')}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
        >
          <Home className="w-4 h-4 shrink-0" />
          <span>Public Landing Page</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 bg-white border-r border-slate-200 shrink-0">
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 z-10">
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
              className="absolute top-3 right-3 w-10 h-10 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200">
          <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open navigation"
                className="lg:hidden inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 shrink-0"
              >
                <Menu className="w-5 h-5" />
              </button>
              <p className="text-sm font-medium text-slate-600 truncate">{breadcrumb}</p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {/* Role Switcher Segmented Control */}
              <div
                role="group"
                aria-label="Switch active role area"
                className="hidden sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
              >
                {roles.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => navigateToRoleHome(r.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      role === r.id
                        ? 'bg-white text-slate-950 shadow-sm'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setActiveView('landing')}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
              >
                Landing Page
              </button>
            </div>
          </div>

          {/* Mobile Role Bar */}
          <div className="sm:hidden px-4 pb-2.5 flex items-center gap-1 overflow-x-auto">
            {roles.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => navigateToRoleHome(r.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  role === r.id
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
