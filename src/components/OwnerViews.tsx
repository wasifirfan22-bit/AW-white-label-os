import React, { useState } from 'react';
import { CheckCircle2, RotateCcw, Settings } from 'lucide-react';
import { useHub } from '../context/HubContext';
import { supabaseConfig } from '../lib/supabaseConfig';

export function OwnerDashboard() {
  const { state, setActiveView, updateSellerStatus } = useHub();

  const activeSellers = state.sellers.filter((s) => s.licenseStatus === 'active');
  const totalYearlyLicenseRevenue = activeSellers.length * state.platformSettings.yearlyPlatformFee;
  const totalNetworkClients =
    state.clients.length +
    state.sellers.slice(1).reduce((sum, seller) => sum + seller.activeClients, 0);
  const totalNetworkAgents =
    state.agents.length +
    state.sellers.slice(1).reduce((sum, seller) => sum + seller.activeAgents, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
            Platform Owner Dashboard
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Monitor licensed reseller agencies, annual license revenue, and seat utilization.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setActiveView('owner-settings')}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Settings className="w-4 h-4" />
          Edit Yearly Platform Fee
        </button>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Annual License ARR</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            ${totalYearlyLicenseRevenue.toLocaleString()}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {activeSellers.length} active sellers × ${state.platformSettings.yearlyPlatformFee.toLocaleString()}/yr
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Licensed Reseller Agencies</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {state.sellers.length}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {activeSellers.length} active · {state.sellers.length - activeSellers.length} paused
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Business Clients</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {totalNetworkClients}
          </p>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            {state.platformSettings.includedClientSeats} seats included per license
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Deployed AI Agents</p>
          <p className="font-display text-2xl font-bold text-slate-950 tabular-nums mt-1.5">
            {totalNetworkAgents}
          </p>
          <p className="text-xs text-slate-500 mt-1">Voice & website chat agents</p>
        </div>
      </div>

      {/* Reseller Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-950">
              Reseller Agency Accounts
            </h2>
            <p className="text-xs text-slate-500">
              Manage yearly white-label licenses and custom portal domains.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            Current Yearly Fee: ${state.platformSettings.yearlyPlatformFee.toLocaleString()}/yr
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-6">Agency</th>
                <th className="py-3 px-4">Custom Domain</th>
                <th className="py-3 px-4 text-right">Clients</th>
                <th className="py-3 px-4 text-right">Agents</th>
                <th className="py-3 px-4 text-right">Client MRR</th>
                <th className="py-3 px-4">License</th>
                <th className="py-3 px-6 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {state.sellers.map((seller, idx) => {
                const liveClients = idx === 0 ? state.clients.length : seller.activeClients;
                const liveAgents = idx === 0 ? state.agents.length : seller.activeAgents;
                const liveMrr =
                  idx === 0
                    ? state.clients
                        .filter((c) => c.status === 'active')
                        .reduce((acc, c) => acc + c.monthlyRate, 0)
                    : seller.monthlyBillingTotal;

                return (
                  <tr key={seller.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-6">
                      <p className="font-medium text-slate-950">{seller.agencyName}</p>
                      <p className="text-xs text-slate-500">
                        {seller.ownerName} · {seller.email}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700">
                      {seller.customDomain}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {liveClients}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {liveAgents}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      ${liveMrr.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`text-xs font-medium ${
                          seller.licenseStatus === 'active'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {seller.licenseStatus === 'active' ? 'Active' : 'Paused'}
                      </span>
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          updateSellerStatus(
                            seller.id,
                            seller.licenseStatus === 'active' ? 'paused' : 'active'
                          )
                        }
                        className="text-xs font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                      >
                        {seller.licenseStatus === 'active' ? 'Pause License' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function OwnerSettings() {
  const { state, updatePlatformSettings, resetDemoState } = useHub();

  const [platformName, setPlatformName] = useState(state.platformSettings.platformName);
  const [yearlyFee, setYearlyFee] = useState(String(state.platformSettings.yearlyPlatformFee));
  const [includedSeats, setIncludedSeats] = useState(
    String(state.platformSettings.includedClientSeats)
  );
  const [extraSeatFee, setExtraSeatFee] = useState(
    String(state.platformSettings.extraSeatMonthlyFee)
  );
  const [supportDomain, setSupportDomain] = useState(state.platformSettings.supportDomain);
  const [trialDays, setTrialDays] = useState(String(state.platformSettings.defaultTrialDays));
  const [allowCustomDomains, setAllowCustomDomains] = useState(
    state.platformSettings.allowCustomDomains
  );
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedFee = Number(yearlyFee);
    const parsedSeats = Number(includedSeats);
    const parsedExtra = Number(extraSeatFee);
    const parsedTrial = Number(trialDays);

    if (!Number.isFinite(parsedFee) || parsedFee < 0) {
      setErrorMsg('Please enter a valid yearly platform fee.');
      return;
    }
    if (!Number.isFinite(parsedSeats) || parsedSeats < 1) {
      setErrorMsg('Included client seats must be at least 1.');
      return;
    }

    setErrorMsg('');
    updatePlatformSettings({
      platformName: platformName.trim() || 'AW White Label Hub',
      yearlyPlatformFee: Math.round(parsedFee),
      includedClientSeats: Math.round(parsedSeats),
      extraSeatMonthlyFee: Number.isFinite(parsedExtra) ? Math.max(0, Math.round(parsedExtra)) : 19,
      supportDomain: supportDomain.trim() || 'support.awwhitelabel.com',
      defaultTrialDays: Number.isFinite(parsedTrial) ? Math.max(0, Math.round(parsedTrial)) : 14,
      allowCustomDomains,
    });
    setSavedNotice(
      `Saved. Annual license fee updated to $${Math.round(parsedFee).toLocaleString()}/year across the landing page and owner revenue dashboard.`
    );
  };

  const handleReset = () => {
    resetDemoState();
    setPlatformName('AW White Label Hub');
    setYearlyFee('1490');
    setIncludedSeats('25');
    setExtraSeatFee('19');
    setSupportDomain('support.awwhitelabel.com');
    setTrialDays('14');
    setAllowCustomDomains(true);
    setSavedNotice('Demo workspace data restored to factory defaults.');
  };

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight">
          Platform Owner Settings
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure the annual reseller license fee, default seat limits, and white-label rules.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <div className="sm:col-span-2">
            <label
              htmlFor="owner-yearly-fee"
              className="block text-sm font-semibold text-slate-900 mb-1.5"
            >
              Yearly Platform Fee (USD / year)
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-slate-500">
                $
              </span>
              <input
                id="owner-yearly-fee"
                type="number"
                min={0}
                step={10}
                value={yearlyFee}
                onChange={(e) => {
                  setYearlyFee(e.target.value);
                  setSavedNotice('');
                }}
                className="w-full pl-8 pr-4 py-2.5 text-base font-mono font-semibold text-slate-950 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white tabular-nums"
              />
            </div>
            <p className="text-xs text-slate-500 mt-1.5 tabular-nums">
              Monthly equivalent: $
              {Number.isFinite(Number(yearlyFee))
                ? Math.round(Number(yearlyFee) / 12).toLocaleString()
                : 0}
              /mo. Updating this updates the public pricing section immediately.
            </p>
          </div>

          <div>
            <label
              htmlFor="owner-platform-name"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Platform Brand Name
            </label>
            <input
              id="owner-platform-name"
              type="text"
              value={platformName}
              onChange={(e) => setPlatformName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="owner-support-domain"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Root Support Domain
            </label>
            <input
              id="owner-support-domain"
              type="text"
              value={supportDomain}
              onChange={(e) => setSupportDomain(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div>
            <label
              htmlFor="owner-included-seats"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Included Client Seats per License
            </label>
            <input
              id="owner-included-seats"
              type="number"
              min={1}
              value={includedSeats}
              onChange={(e) => setIncludedSeats(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="owner-extra-seat"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Extra Client Seat Fee ($ / month)
            </label>
            <input
              id="owner-extra-seat"
              type="number"
              min={0}
              value={extraSeatFee}
              onChange={(e) => setExtraSeatFee(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor="owner-trial-days"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Seller Trial Window (Days)
            </label>
            <input
              id="owner-trial-days"
              type="number"
              min={0}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
            />
          </div>

          <div className="flex items-center pt-6">
            <label className="inline-flex items-center gap-2.5 cursor-pointer text-sm text-slate-800">
              <input
                type="checkbox"
                checked={allowCustomDomains}
                onChange={(e) => setAllowCustomDomains(e.target.checked)}
                className="w-4 h-4 text-blue-700 rounded border-slate-300 focus:ring-blue-600"
              />
              <span>Allow custom reseller CNAME domains</span>
            </label>
          </div>
        </div>

        {errorMsg && (
          <p className="text-sm font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
            {errorMsg}
          </p>
        )}

        {savedNotice && (
          <div className="flex items-start gap-2.5 text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>{savedNotice}</span>
          </div>
        )}

        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            Reset Demo Data
          </button>
          <button
            type="submit"
            className="px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
          >
            Save Platform Settings
          </button>
        </div>
      </form>

      {/* Supabase Environment Readiness Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="font-display text-base font-semibold text-slate-950 mb-1">
          Backend Persistence Mode
        </h2>
        <p className="text-sm text-slate-600 mb-4">
          Phase 1 stores all changes in browser <span className="font-mono text-xs">localStorage</span>. Environment variables <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> are wired for Phase 2.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block mb-1">VITE_SUPABASE_URL</span>
            <span className="font-mono text-slate-900">
              {supabaseConfig.url ? 'Configured' : 'Not set (Demo localStorage active)'}
            </span>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <span className="text-slate-500 block mb-1">VITE_SUPABASE_ANON_KEY</span>
            <span className="font-mono text-slate-900">
              {supabaseConfig.anonKey ? 'Configured' : 'Not set (Demo localStorage active)'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
