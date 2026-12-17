import React, { useState } from 'react';
import { Building2, X } from 'lucide-react';
import type { CurrencyCode } from '../types/rektrs';

interface Props {
  open: boolean;
  onClose: () => void;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onProvisioned: (payload: { tenantId: string; sessionToken?: string; context: unknown }) => void;
}

/**
 * Simple provisioning: business details only.
 * Tables, floors, menu, printers and staff PINs are set up later
 * from inside the workspace — never asked during onboarding.
 */
export const BranchOnboardingWizard: React.FC<Props> = ({ open, onClose, apiFetch, onProvisioned }) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tenantName, setTenantName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>('PKR');
  const [packageTier, setPackageTier] = useState<'STARTER' | 'GROWTH' | 'SCALE' | 'ENTERPRISE'>('GROWTH');
  const [taxRegime, setTaxRegime] = useState<'PRA_PK' | 'FBR_PK' | 'ZATCA_SA' | 'NONE'>('NONE');

  if (!open) return null;

  const handleSubmit = async () => {
    if (!tenantName.trim()) {
      setError('Enter your restaurant name.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/onboarding/provision-branch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantName: tenantName.trim(),
          ownerName: ownerName.trim() || undefined,
          currency,
          packageTier,
          taxRegime,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.message || 'Could not set up your restaurant.');
        return;
      }
      onProvisioned({ tenantId: data.tenant.id, sessionToken: data.sessionToken, context: data.context });
      onClose();
    } catch {
      setError('Network error while setting up your restaurant.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputCls =
    'w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm outline-none focus:border-emerald-600';
  const labelCls = 'block text-xs font-semibold text-slate-700 mb-1.5';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 bg-slate-950 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-lg bg-emerald-600 inline-flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Business Details</p>
              <h2 className="text-base font-bold leading-tight">Set Up Your Restaurant</h2>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          {error && (
            <div className="px-3 py-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-medium">{error}</div>
          )}
          <div>
            <label className={labelCls} htmlFor="provision-restaurant-name">Restaurant Name *</label>
            <input id="provision-restaurant-name" className={inputCls} value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder="e.g. Salagon Restaurant" autoFocus />
          </div>
          <div>
            <label className={labelCls} htmlFor="provision-owner-name">Owner Name</label>
            <input id="provision-owner-name" className={inputCls} value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Full name" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="provision-plan">Plan</label>
              <select id="provision-plan" className={inputCls} value={packageTier} onChange={(e) => setPackageTier(e.target.value as typeof packageTier)}>
                <option value="STARTER">Starter</option>
                <option value="GROWTH">Growth</option>
                <option value="SCALE">Scale</option>
                <option value="ENTERPRISE">Enterprise</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor="provision-currency">Currency</label>
              <select id="provision-currency" className={inputCls} value={currency} onChange={(e) => setCurrency(e.target.value as CurrencyCode)}>
                <option value="PKR">PKR — Pakistani Rupee</option>
                <option value="SAR">SAR — Saudi Riyal</option>
                <option value="AED">AED — UAE Dirham</option>
                <option value="KWD">KWD — Kuwaiti Dinar</option>
                <option value="GBP">GBP — British Pound</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="provision-tax">Tax</label>
            <select id="provision-tax" className={inputCls} value={taxRegime} onChange={(e) => setTaxRegime(e.target.value as typeof taxRegime)}>
              <option value="NONE">No Tax</option>
              <option value="PRA_PK">Punjab Revenue Authority (PRA)</option>
              <option value="FBR_PK">Federal Board of Revenue (FBR)</option>
              <option value="ZATCA_SA">ZATCA (Saudi Arabia)</option>
            </select>
          </div>
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="px-4 h-10 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold cursor-pointer">
            Cancel
          </button>
          <button type="button" onClick={handleSubmit} disabled={submitting || !tenantName.trim()} className="px-5 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer">
            {submitting ? 'Setting Up…' : 'Launch Restaurant'}
          </button>
        </div>
      </div>
    </div>
  );
};
