import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

interface BranchArchetype {
  archetypeCode: 'DINE_IN' | 'CLOUD_KITCHEN' | 'KIOSK' | 'COMMISSARY';
  displayName: string;
  monthlyBasePaisa: number;
  includedTerminals: number;
  hibernateMonthlyPaisa: number;
  defaultModules: string[];
}

interface BranchSub {
  id: string;
  branchId: string;
  branchName: string;
  archetypeCode: 'DINE_IN' | 'CLOUD_KITCHEN' | 'KIOSK' | 'COMMISSARY';
  chargeCategory: string;
  status: string;
  monthlyRatePaisa: number;
  cycleStart: string;
  cycleEnd: string;
  hibernateScheduledAt: string | null;
}

interface TerminalAssignment {
  id: string;
  deviceFingerprint: string;
  terminalName: string;
  deviceRole: 'POS_TILL' | 'KDS' | 'WAITER' | 'KIOSK' | 'EXPO';
  branchId: string;
  chargeCategory: string;
  status: string;
  feeWaived: boolean;
  waiverReason: string | null;
  monthlyFeePaisa: number;
}

interface CreditNoteItem {
  id: string;
  creditNoteNumber: string;
  reason: string;
  amountPaisa: number;
  status: string;
  createdAt: string;
}

interface LimitsSummary {
  activeBranches: number;
  hibernatedBranches: number;
  totalNonClosedBranches: number;
  maxBranchesHardLimit: number;
  activeTerminals: number;
  waivedTerminals: number;
  maxTerminalsHardLimit: number;
  terminalVolumeWaiverActive: boolean;
  terminalWaiverMinActiveBranches: number;
  totalBranchMonthlyPaisa: number;
  totalTerminalMonthlyPaisa: number;
  totalMonthlyPaisa: number;
  overduePosture: {
    posture: 'NORMAL' | 'GRACE_WARNING' | 'SOFT_DEGRADED';
    overdueDays: number;
    canCreateNewBranch: boolean;
    canRegisterNewTerminal: boolean;
    posCheckoutAllowed: boolean;
    bannerMessage: string | null;
  };
}

interface OverviewPayload {
  state: {
    archetypes: BranchArchetype[];
    branchSubscriptions: BranchSub[];
    terminals: TerminalAssignment[];
    creditNotes: CreditNoteItem[];
  };
  limits: LimitsSummary;
}

function formatPkr(paisa: number): string {
  return `PKR ${Math.round(paisa / 100).toLocaleString('en-US')}`;
}

export const BranchTerminalSubscriptionsPanel: React.FC = () => {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Branch provision form
  const [branchId, setBranchId] = useState('');
  const [branchName, setBranchName] = useState('');
  const [archetypeCode, setArchetypeCode] = useState<'DINE_IN' | 'CLOUD_KITCHEN' | 'KIOSK' | 'COMMISSARY'>('DINE_IN');
  const [isFranchiseOutlet, setIsFranchiseOutlet] = useState(false);
  const [quoteText, setQuoteText] = useState<string | null>(null);

  // Terminal registration form
  const [termBranchId, setTermBranchId] = useState('');
  const [termName, setTermName] = useState('');
  const [termFingerprint, setTermFingerprint] = useState('');
  const [termRole, setTermRole] = useState<'POS_TILL' | 'KDS' | 'WAITER' | 'KIOSK' | 'EXPO'>('POS_TILL');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch('/api/v1/branch-subscriptions/overview', { credentials: 'include' });
      if (res.status === 403 || res.status === 401) {
        setForbidden(true);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Unable to load branch subscription controls.');
      }
      const json = await res.json();
      setData({ state: json.state, limits: json.limits });
      if (!termBranchId && json.state?.branchSubscriptions?.[0]?.branchId) {
        setTermBranchId(json.state.branchSubscriptions[0].branchId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load branch subscription controls.');
    } finally {
      setLoading(false);
    }
  }, [termBranchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleQuote = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/branch-subscriptions/branches/quote', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archetypeCode, isFranchiseOutlet }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to preview branch quote.');
      setQuoteText(
        `Category: ${json.quote.chargeCategory} · Monthly Rate: ${formatPkr(json.quote.monthlyRatePaisa)} · Included Terminals: ${json.quote.archetype.includedTerminals}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview branch quote.');
    } finally {
      setBusy(false);
    }
  };

  const handleProvisionBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId.trim() || !branchName.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/branch-subscriptions/branches/provision', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `ui-branch-${branchId.trim()}-${Date.now()}`,
        },
        body: JSON.stringify({
          branchId: branchId.trim(),
          branchName: branchName.trim(),
          archetypeCode,
          isFranchiseOutlet,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not provision branch subscription.');
      setBranchId('');
      setBranchName('');
      setQuoteText(null);
      setNotice(`Branch "${json.subscription.branchName}" provisioned (${json.subscription.chargeCategory}).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not provision branch subscription.');
    } finally {
      setBusy(false);
    }
  };

  const handleHibernateToggle = async (sub: BranchSub) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const endpoint =
        sub.status === 'HIBERNATED'
          ? `/api/v1/branch-subscriptions/branches/${encodeURIComponent(sub.branchId)}/resume`
          : `/api/v1/branch-subscriptions/branches/${encodeURIComponent(sub.branchId)}/hibernate`;
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to update branch hibernation status.');
      setNotice(
        sub.status === 'HIBERNATED'
          ? `Resumed "${sub.branchName}" with all saved modules and historical data restored.`
          : `Hibernated "${sub.branchName}".${json.creditNote ? ` Credit note ${json.creditNote.creditNoteNumber} issued (${formatPkr(json.creditNote.amountPaisa)}).` : ''}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update branch hibernation status.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!termBranchId || !termName.trim() || !termFingerprint.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/v1/branch-subscriptions/terminals/register', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `ui-term-${termFingerprint.trim()}`,
        },
        body: JSON.stringify({
          branchId: termBranchId,
          terminalName: termName.trim(),
          deviceFingerprint: termFingerprint.trim(),
          deviceRole: termRole,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not register terminal device.');
      setTermName('');
      setTermFingerprint('');
      setNotice(
        `Terminal "${json.terminal.terminalName}" registered (${json.terminal.feeWaived ? 'Volume Fee Waived' : formatPkr(json.terminal.monthlyFeePaisa) + '/mo'}).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register terminal device.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600 flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-emerald-600" />
        <span>Loading branch and terminal subscription controls...</span>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="p-6 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-900 space-y-2">
        <div className="font-bold flex items-center gap-2">
          <ShieldCheck className="w-4 h-4" />
          <span>Access Restricted</span>
        </div>
        <p>Your account role does not have permission to manage branch and terminal subscriptions.</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-900 space-y-3">
        <div className="font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>Unable to Load Subscriptions</span>
        </div>
        <p>{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3.5 py-2 bg-rose-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;
  const { limits, state } = data;

  return (
    <div className="space-y-5">
      {limits.overduePosture.bannerMessage && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <p className="font-bold">Billing Status Notice ({limits.overduePosture.posture})</p>
            <p className="mt-0.5">{limits.overduePosture.bannerMessage}</p>
          </div>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="px-2.5 py-1 bg-rose-700 text-white rounded text-[11px] font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Usage & Hard Limits */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">Branches (Hard Cap)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">
            {limits.totalNonClosedBranches} / {limits.maxBranchesHardLimit}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {limits.activeBranches} active · {limits.hibernatedBranches} hibernated
          </div>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">Terminals (Hard Cap)</div>
          <div className="text-lg font-bold text-slate-900 mt-1">
            {limits.activeTerminals} / {limits.maxTerminalsHardLimit}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {limits.waivedTerminals} fee-waived ({limits.terminalVolumeWaiverActive ? 'Waiver Active' : `Waiver at ${limits.terminalWaiverMinActiveBranches}+ branches`})
          </div>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">Monthly Branch Fees</div>
          <div className="text-lg font-bold text-slate-900 mt-1">{formatPkr(limits.totalBranchMonthlyPaisa)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Zero duplicate franchise/extra-branch fees</div>
        </div>
        <div className="p-4 bg-white border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">Total Monthly Fleet Cost</div>
          <div className="text-lg font-bold text-emerald-700 mt-1">{formatPkr(limits.totalMonthlyPaisa)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Terminal fleet: {formatPkr(limits.totalTerminalMonthlyPaisa)}
          </div>
        </div>
      </div>

      {/* Provision New Branch with Archetype & Quote Preview */}
      <form onSubmit={handleProvisionBranch} className="p-5 bg-white border border-slate-200 rounded-xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-700" />
            <span>Add Branch Subscription &amp; Archetype</span>
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleQuote()}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Preview Price
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="Branch ID (e.g. LHR-MM-ALAM)"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs"
          />
          <input
            type="text"
            required
            placeholder="Branch Display Name"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs"
          />
          <select
            value={archetypeCode}
            onChange={(e) => setArchetypeCode(e.target.value as typeof archetypeCode)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs bg-white"
          >
            {state.archetypes.map((a) => (
              <option key={a.archetypeCode} value={a.archetypeCode}>
                {a.displayName} ({formatPkr(a.monthlyBasePaisa)}/mo)
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-xs text-slate-700 px-2">
            <input
              type="checkbox"
              checked={isFranchiseOutlet}
              onChange={(e) => setIsFranchiseOutlet(e.target.checked)}
              className="accent-emerald-600"
            />
            <span>Franchise Outlet</span>
          </label>
        </div>

        {quoteText && <p className="text-xs font-medium text-emerald-800 bg-emerald-50 p-2.5 rounded-lg">{quoteText}</p>}

        <button
          type="submit"
          disabled={busy || !limits.overduePosture.canCreateNewBranch}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Provision Branch</span>
        </button>
      </form>

      {/* Branch Subscriptions & Hibernation */}
      <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-3">
        <h3 className="text-sm font-bold text-slate-900">Branch Subscriptions &amp; Seasonal Hibernation</h3>
        {state.branchSubscriptions.length === 0 ? (
          <p className="text-xs text-slate-500">No branch subscriptions registered yet. Provision a branch above to begin.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Branch</th>
                  <th className="py-2 pr-3">Archetype</th>
                  <th className="py-2 pr-3">Billing Category</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Monthly Fee</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {state.branchSubscriptions.map((sub) => (
                  <tr key={sub.id}>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{sub.branchName}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{sub.archetypeCode}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{sub.chargeCategory}</td>
                    <td className="py-2.5 pr-3">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">{sub.status}</span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{formatPkr(sub.monthlyRatePaisa)}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleHibernateToggle(sub)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded-md text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        {sub.status === 'HIBERNATED' ? (
                          <>
                            <PlayCircle className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Resume</span>
                          </>
                        ) : (
                          <>
                            <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                            <span>Hibernate</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Terminal Fleet Registration & Waiver Breakdown */}
      <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-4">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Cpu className="w-4 h-4 text-emerald-700" />
          <span>Terminal Fleet &amp; Volume Fee Waivers</span>
        </h3>
        <form onSubmit={handleRegisterTerminal} className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
          <select
            value={termBranchId}
            onChange={(e) => setTermBranchId(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="">Select branch...</option>
            {state.branchSubscriptions.map((b) => (
              <option key={b.branchId} value={b.branchId}>
                {b.branchName}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            placeholder="Terminal Name (e.g. Till 1)"
            value={termName}
            onChange={(e) => setTermName(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs"
          />
          <input
            type="text"
            required
            placeholder="Device Fingerprint / Serial"
            value={termFingerprint}
            onChange={(e) => setTermFingerprint(e.target.value)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs"
          />
          <select
            value={termRole}
            onChange={(e) => setTermRole(e.target.value as typeof termRole)}
            className="h-9 px-3 border border-slate-300 rounded-lg text-xs bg-white"
          >
            <option value="POS_TILL">POS Till</option>
            <option value="KDS">Kitchen Display</option>
            <option value="WAITER">Waiter Handheld</option>
            <option value="KIOSK">Self-Service Kiosk</option>
            <option value="EXPO">Expo Screen</option>
          </select>
          <button
            type="submit"
            disabled={busy || !limits.overduePosture.canRegisterNewTerminal || !termBranchId}
            className="h-9 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold cursor-pointer"
          >
            Register Terminal
          </button>
        </form>

        {state.terminals.length === 0 ? (
          <p className="text-xs text-slate-500">No terminals registered yet.</p>
        ) : (
          <div className="divide-y divide-slate-100 text-xs">
            {state.terminals.map((t) => (
              <div key={t.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-900">{t.terminalName}</span>{' '}
                  <span className="text-slate-500">({t.deviceRole} · {t.branchId})</span>
                </div>
                <div className="flex items-center gap-2">
                  {t.feeWaived && (
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                      Fee Waived
                    </span>
                  )}
                  <span className="font-mono font-semibold text-slate-800">{formatPkr(t.monthlyFeePaisa)}/mo</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Credit Notes */}
      {state.creditNotes.length > 0 && (
        <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Issued Pro-Rata Credit Notes</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {state.creditNotes.map((cn) => (
              <div key={cn.id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-slate-900">{cn.creditNoteNumber}</span>{' '}
                  <span className="text-slate-600">— {cn.reason}</span>
                </div>
                <span className="font-mono font-bold text-emerald-700">{formatPkr(cn.amountPaisa)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
