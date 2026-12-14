import { useEffect, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Circle,
  MessageCircle,
  Plus,
  QrCode,
  X,
} from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  createAccountBranch,
  getAccountBranches,
  getOnboardingProgress,
  type DashboardResponse,
  type DashboardSurface,
  type TenantBranchRecord,
} from '@zb/lib/api';

interface SetupQrAndChecklistCardProps {
  dashboard: DashboardResponse;
}

function SimpleQrSvg({ value }: { value: string }) {
  // Deterministic visual 21x21 finder + hash matrix for terminal quick-scan preview & printable setup sheet
  const size = 21;
  let seed = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    seed ^= value.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  const cells: Array<{ r: number; c: number }> = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (isFinder(r, c)) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        const border = lr === 0 || lr === 6 || lc === 0 || lc === 6;
        const center = lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4;
        if (border || center) cells.push({ r, c });
      } else {
        const bit = ((seed ^ (r * 31 + c * 17)) >>> ((r + c) % 16)) & 1;
        if (bit === 1) cells.push({ r, c });
      }
    }
  }

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-28 h-28 bg-white p-1.5 rounded-lg border border-[#101820]/15">
      {cells.map((cell) => (
        <rect key={`${cell.r}-${cell.c}`} x={cell.c} y={cell.r} width={1} height={1} fill="#101820" />
      ))}
    </svg>
  );
}

export function SetupQrAndChecklistCard({ dashboard }: SetupQrAndChecklistCardProps) {
  const { toast } = useFeedback();
  const [progress, setProgress] = useState<Awaited<ReturnType<typeof getOnboardingProgress>> | null>(null);
  const [branches, setBranches] = useState<TenantBranchRecord[]>([]);
  const [branchQuota, setBranchQuota] = useState<number>(1);
  const [qrSurface, setQrSurface] = useState<DashboardSurface | null>(null);
  const [addBranchOpen, setAddBranchOpen] = useState(false);

  const [branchName, setBranchName] = useState('');
  const [branchCity, setBranchCity] = useState('Lahore');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchPhone, setBranchPhone] = useState('');
  const [taxAuthority, setTaxAuthority] = useState<'PRA' | 'FBR' | 'SRB' | 'KPRA'>('PRA');
  const [savingBranch, setSavingBranch] = useState(false);

  const loadData = async () => {
    try {
      const [progRes, brRes] = await Promise.all([getOnboardingProgress(), getAccountBranches()]);
      setProgress(progRes);
      setBranches(brRes.branches);
      setBranchQuota(brRes.quota);
    } catch {
      // Non-blocking secondary widgets
    }
  };

  useEffect(() => {
    void loadData();
  }, [dashboard.subscription?.plan_id, dashboard.tenant?.slug]);

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranch(true);
    try {
      await createAccountBranch({
        name: branchName.trim(),
        city: branchCity.trim(),
        address: branchAddress.trim(),
        phone: branchPhone.trim(),
        tax_authority: taxAuthority,
      });
      toast.success(`Branch "${branchName.trim()}" added to your workspace.`);
      setBranchName('');
      setBranchAddress('');
      setBranchPhone('');
      setAddBranchOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to add branch.');
    } finally {
      setSavingBranch(false);
    }
  };

  const supportText = encodeURIComponent(
    `Assalam-o-Alaikum Zill Bill Support! Restaurant: ${dashboard.account?.restaurant_name || ''} (${dashboard.tenant?.slug || ''}.zillbill.com), Plan: ${dashboard.plan?.name || ''}, Status: ${dashboard.subscription?.status || ''}. Need assistance with:`
  );
  const whatsappSupportUrl = `https://wa.me/923001234567?text=${supportText}`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* 3-Day Trial Activation Checklist & WhatsApp Support */}
      <section className="rounded-2xl bg-white border border-[#101820]/12 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#101820]">Launch Readiness Checklist</h2>
            <p className="text-xs text-[#64748B]">
              Complete these steps during your 3-day trial to go live cleanly across every station.
            </p>
          </div>
          {progress && (
            <span className="font-mono-tabular text-xs font-bold px-2.5 py-1 rounded-md bg-[#101820] text-[#C8F546]">
              {progress.percent}%
            </span>
          )}
        </div>

        {progress && (
          <div className="w-full h-2 rounded-full bg-[#F7F8F3] overflow-hidden">
            <div
              className="h-full bg-[#101820] transition-all"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        )}

        <ul className="space-y-2.5 text-xs sm:text-sm">
          {(progress?.items || []).map((item) => (
            <li
              key={item.id}
              className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-[#F7F8F3] border border-[#101820]/8"
            >
              <div className="flex items-start gap-2.5">
                {item.done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <Circle className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <div className={`font-semibold ${item.done ? 'text-[#101820]' : 'text-[#475569]'}`}>
                    {item.label}
                  </div>
                  <div className="text-[11px] text-[#64748B]">{item.action_hint}</div>
                </div>
              </div>
            </li>
          ))}
        </ul>

        <div className="pt-2 border-t border-[#101820]/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(dashboard.surfaces || []).slice(0, 4).map((surf) => (
              <button
                key={surf.id}
                type="button"
                onClick={() => setQrSurface(surf)}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#EAECE3] border border-[#101820]/12 rounded-lg cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{surf.id.toUpperCase()} QR</span>
              </button>
            ))}
          </div>
          <a
            href={whatsappSupportUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg"
          >
            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>WhatsApp Support</span>
          </a>
        </div>
      </section>

      {/* Multi-Branch Manager */}
      <section className="rounded-2xl bg-white border border-[#101820]/12 p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#101820]">Branches &amp; Tax Jurisdictions</h2>
            <p className="text-xs text-[#64748B]">
              Using <span className="font-mono-tabular font-semibold">{branches.length}</span> of{' '}
              <span className="font-mono-tabular font-semibold">{branchQuota}</span> included location(s) on{' '}
              {dashboard.plan?.name || dashboard.subscription?.plan_id}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddBranchOpen(true)}
            disabled={branches.length >= branchQuota}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-45 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Branch</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {branches.map((br) => (
            <div
              key={br.id}
              className="p-3.5 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#101820] text-[#C8F546] flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#101820] truncate">{br.name}</div>
                  <div className="text-xs text-[#475569] truncate">
                    {br.city}{br.address ? ` · ${br.address}` : ''}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-mono-tabular text-[11px] font-bold px-2 py-0.5 rounded bg-white border border-[#101820]/12 text-[#101820]">
                {br.tax_authority}
              </span>
            </div>
          ))}
        </div>

        {branches.length >= branchQuota && (
          <p className="text-[11px] text-[#64748B]">
            Need more branches? Upgrade to the Pro plan above (up to 5 branches) or request Enterprise multi-branch capacity.
          </p>
        )}
      </section>

      {/* Surface QR Setup Modal */}
      {qrSurface && (
        <div className="fixed inset-0 z-50 bg-[#101820]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#101820]/15 max-w-sm w-full p-6 text-center space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="text-left">
                <div className="text-xs text-[#64748B]">{qrSurface.product}</div>
                <h3 className="text-base font-bold text-[#101820]">{qrSurface.role} Tablet Setup QR</h3>
              </div>
              <button
                type="button"
                onClick={() => setQrSurface(null)}
                aria-label="Close QR modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F8F3] text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex justify-center py-2">
              <SimpleQrSvg value={qrSurface.url} />
            </div>
            <div className="font-mono-tabular text-xs bg-[#F7F8F3] border border-[#101820]/10 rounded-lg p-2.5 break-all text-[#101820]">
              {qrSurface.url}
            </div>
            <p className="text-xs text-[#64748B]">
              Open this address on your {qrSurface.role.toLowerCase()} tablet and sign in with your branch 4–6 digit Staff PIN.
            </p>
          </div>
        </div>
      )}

      {/* Add Branch Modal */}
      {addBranchOpen && (
        <div className="fixed inset-0 z-50 bg-[#101820]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-[#101820]/15 max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#101820]">Add Restaurant Branch</h3>
              <button
                type="button"
                onClick={() => setAddBranchOpen(false)}
                aria-label="Close add branch modal"
                className="p-1.5 rounded-lg hover:bg-[#F7F8F3] text-[#64748B] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddBranch} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Branch Name *</label>
                <input
                  type="text"
                  required
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="e.g. DHA Phase 6 Express"
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101820] mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={branchCity}
                    onChange={(e) => setBranchCity(e.target.value)}
                    placeholder="Lahore"
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101820] mb-1">Tax Authority</label>
                  <select
                    value={taxAuthority}
                    onChange={(e) => setTaxAuthority(e.target.value as 'PRA' | 'FBR' | 'SRB' | 'KPRA')}
                    className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg bg-white"
                  >
                    <option value="PRA">PRA (Punjab)</option>
                    <option value="SRB">SRB (Sindh)</option>
                    <option value="KPRA">KPRA (KP)</option>
                    <option value="FBR">FBR (Islamabad / Federal)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Street Address</label>
                <input
                  type="text"
                  value={branchAddress}
                  onChange={(e) => setBranchAddress(e.target.value)}
                  placeholder="Commercial Block, Main Boulevard"
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Branch Phone</label>
                <input
                  type="text"
                  value={branchPhone}
                  onChange={(e) => setBranchPhone(e.target.value)}
                  placeholder="+92 42 35750011"
                  className="w-full min-h-[42px] px-3 py-2 text-sm border border-[#101820]/20 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddBranchOpen(false)}
                  className="min-h-[42px] px-4 py-2 text-xs font-semibold text-[#475569] bg-[#F7F8F3] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBranch}
                  className="min-h-[42px] px-5 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {savingBranch ? 'Saving…' : 'Create Branch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
