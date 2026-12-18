import React, { useEffect, useState } from 'react';
import { RefreshCw, Landmark, Plus } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { PAKISTAN_BANK_CATALOG } from '../lib/pakistan-banks.ts';

interface RegisteredBankAccount {
  id: string;
  bankName: string;
  accountTitle: string;
  accountLast4: string;
  ibanMasked: string;
  branchName: string;
  coaAccountCode: string;
}

interface CatalogPayload {
  bankAccounts: RegisteredBankAccount[];
  branches: Array<{ id: string; branchCode: string; branchName: string }>;
  coaAccounts: Array<{ code: string; name: string; type: string }>;
}

export const ProductionReadinessHub: React.FC<{ ctx: SystemContextPayload }> = ({ ctx }) => {
  const [data, setData] = useState<CatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add Registered Bank Account form
  const [bankName, setBankName] = useState('Meezan Bank');
  const [accountTitle, setAccountTitle] = useState('');
  const [accountLast4, setAccountLast4] = useState('');
  const [ibanMasked, setIbanMasked] = useState('');
  const [branchName, setBranchName] = useState(ctx.branchName || 'Main Branch');
  const [coaAccountCode, setCoaAccountCode] = useState('1010');

  const bankCatalog = PAKISTAN_BANK_CATALOG;
  const branchOptions = (data?.branches && data.branches.length > 0)
    ? data.branches.map((b) => b.branchName)
    : [ctx.branchName || 'Main Branch'];

  const loadCatalog = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/production-readiness/dropdown-catalog', { credentials: 'include' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load bank accounts');
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load bank accounts');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await fetch('/api/v1/production-readiness/bank-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ bankName, accountTitle, accountLast4, ibanMasked, branchName, coaAccountCode }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to add bank account');
      setBankName('Meezan Bank');
      setAccountTitle('');
      setAccountLast4('');
      setIbanMasked('');
      setBranchName('');
      setToast(`Registered ${body.account.bankName} (****${body.account.accountLast4}) in all dropdowns.`);
      setTimeout(() => setToast(null), 4000);
      await loadCatalog();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register bank account');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin" /> Loading bank accounts...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Landmark className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-bold text-slate-900">
              Bank Accounts
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Bank accounts used for reconciliation, cash deposits and IBFT payouts.
          </p>
        </div>
        <button
          onClick={() => void loadCatalog()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-slate-950 text-white hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">{error}</div>
      )}
      {toast && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 font-medium">{toast}</div>
      )}

      {data && (
        <>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-sm h-fit">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Landmark className="w-4 h-4 text-emerald-600" /> Registered Bank Accounts (Dropdown Master)
              </div>
              <p className="text-xs text-slate-500">
                Register bank accounts once here — Treasury Bank Recon, CIT Vault Deposits, and IBFT Batch Payouts automatically select from this dropdown instead of free-text typing.
              </p>

              <div className="space-y-2">
                {data.bankAccounts.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">
                        {b.bankName} (****{b.accountLast4})
                      </div>
                      <div className="text-slate-500">
                        {b.accountTitle} · {b.branchName} · <span className="font-mono">{b.ibanMasked}</span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                      GL {b.coaAccountCode}
                    </span>
                  </div>
                ))}
              </div>

              <form onSubmit={handleAddBank} className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="text-xs font-bold text-slate-900">Register New Bank Account</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <select
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    {[...new Set(bankCatalog.map((b) => b.group))].map((group) => (
                      <optgroup key={group} label={group}>
                        {bankCatalog.filter((b) => b.group === group).map((bk) => (
                          <option key={bk.name} value={bk.name}>{bk.name}</option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <input
                    required
                    placeholder="Account Title"
                    value={accountTitle}
                    onChange={(e) => setAccountTitle(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    required
                    maxLength={4}
                    placeholder="Last 4 Digits (e.g. 5512)"
                    value={accountLast4}
                    onChange={(e) => setAccountLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <select
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-semibold"
                  >
                    {branchOptions.map((bn) => (
                      <option key={bn} value={bn}>{bn}</option>
                    ))}
                  </select>
                </div>
                <select
                  value={coaAccountCode}
                  onChange={(e) => setCoaAccountCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-semibold"
                >
                  {(data?.coaAccounts && data.coaAccounts.length > 0)
                    ? data.coaAccounts.map((acc) => (
                        <option key={acc.code} value={acc.code}>GL {acc.code} — {acc.name}</option>
                      ))
                    : (
                      <>
                        <option value="1010">GL 1010 — Bank Account</option>
                        <option value="1015">GL 1015 — Digital Clearing</option>
                      </>
                    )}
                </select>
                <input
                  placeholder="IBAN (optional)"
                  value={ibanMasked}
                  onChange={(e) => setIbanMasked(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add to Dropdown Registry
                </button>
              </form>
            </div>
        </>
      )}
    </div>
  );
};
