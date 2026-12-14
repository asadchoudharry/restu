import { useEffect, useState } from 'react';
import {
  Activity,
  CalendarPlus,
  CheckCircle2,
  Eye,
  ExternalLink,
  PauseCircle,
  PlayCircle,
  Save,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  launchAdminSupportView,
  updateAdminTenantOverrides,
  type AdminTenantView,
  type PlanId,
} from '@zb/lib/api';
import { formatDateShort, formatMonthlyPaisa, formatPaisa } from '@zb/lib/money';

const OPERQON_MODULES: Array<{ id: string; label: string; group: 'Core' | 'Plugins' }> = [
  { id: 'M-01', label: 'POS & Floor Engine', group: 'Core' },
  { id: 'M-02', label: 'Kitchen KDS', group: 'Core' },
  { id: 'M-03', label: 'Inventory & Recipes', group: 'Core' },
  { id: 'M-04', label: 'Guest QR Ordering', group: 'Core' },
  { id: 'M-05', label: 'Delivery & Riders', group: 'Core' },
  { id: 'M-06', label: 'Aggregator Hub', group: 'Core' },
  { id: 'M-07', label: 'Double-Entry Ledger', group: 'Core' },
  { id: 'M-08', label: 'Customer Khata & CRM', group: 'Core' },
  { id: 'M-09', label: 'Dual-Tax Fiscal Engine', group: 'Core' },
  { id: 'M-10', label: 'Multi-Branch Rollup', group: 'Core' },
  { id: 'M-11', label: 'Staff Attendance & Shifts', group: 'Core' },
  { id: 'M-12', label: 'Waiter Handheld App', group: 'Core' },
  { id: 'M-13', label: 'Sendqon Automations', group: 'Core' },
  { id: 'M-14', label: 'Edge Bridge Offline Sync', group: 'Core' },
  { id: 'P-01', label: 'FBR POS Fiscalization', group: 'Plugins' },
  { id: 'P-02', label: 'PRA Punjab IMS', group: 'Plugins' },
  { id: 'P-03', label: 'SRB Sindh Fiscal', group: 'Plugins' },
  { id: 'P-04', label: 'JazzCash Gateway', group: 'Plugins' },
  { id: 'P-05', label: 'Easypaisa Gateway', group: 'Plugins' },
  { id: 'P-06', label: 'Raast Dynamic QR', group: 'Plugins' },
  { id: 'P-07', label: 'Sendqon WhatsApp/SMS', group: 'Plugins' },
  { id: 'P-08', label: 'Foodpanda / Cheetay', group: 'Plugins' },
  { id: 'P-09', label: 'KPRA Fiscal Plugin', group: 'Plugins' },
];

interface TenantDetailDrawerProps {
  selectedSlug: string | null;
  detail: AdminTenantView | null;
  detailLoading: boolean;
  actionBusy: boolean;
  extendDays: string;
  onExtendDaysChange: (val: string) => void;
  onClose: () => void;
  onLaunchSurface: (slug: string, path: string) => void;
  onMarkLatestPaid: (tenant: AdminTenantView) => Promise<void>;
  onActivate: (tenant: AdminTenantView) => Promise<void>;
  onSuspend: (tenant: AdminTenantView) => Promise<void>;
  onExtendTrial: (tenant: AdminTenantView) => Promise<void>;
  onTenantUpdated: (updated: AdminTenantView) => void;
}

function statusColor(status: string): string {
  switch (status) {
    case 'active':
      return 'text-[#059669]';
    case 'trial':
      return 'text-[#101820]';
    case 'expired':
      return 'text-amber-700';
    case 'suspended':
      return 'text-red-600';
    default:
      return 'text-[#64748B]';
  }
}

function healthBadgeStyle(tier?: string): string {
  if (tier === 'HEALTHY') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (tier === 'WATCH') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-red-50 text-red-700 border-red-200';
}

export function TenantDetailDrawer({
  selectedSlug,
  detail,
  detailLoading,
  actionBusy,
  extendDays,
  onExtendDaysChange,
  onClose,
  onLaunchSurface,
  onMarkLatestPaid,
  onActivate,
  onSuspend,
  onExtendTrial,
  onTenantUpdated,
}: TenantDetailDrawerProps) {
  const { toast } = useFeedback();
  const [tab, setTab] = useState<'overview' | 'modules' | 'support'>('overview');

  // Overrides editor state
  const [planId, setPlanId] = useState<PlanId>('growth');
  const [province, setProvince] = useState<'PUNJAB' | 'SINDH' | 'KP' | 'ICT'>('PUNJAB');
  const [customBranches, setCustomBranches] = useState('');
  const [customUsers, setCustomUsers] = useState('');
  const [customMonthlyPkr, setCustomMonthlyPkr] = useState('');
  const [moduleOverrides, setModuleOverrides] = useState<Record<string, boolean>>({});
  const [savingOverrides, setSavingOverrides] = useState(false);

  // Support View impersonation state
  const [supportReason, setSupportReason] = useState('');
  const [launchingSupport, setLaunchingSupport] = useState(false);

  useEffect(() => {
    if (!detail) return;
    setPlanId(detail.plan_id);
    setProvince(detail.enterprise_overrides?.province || 'PUNJAB');
    setCustomBranches(
      detail.enterprise_overrides?.custom_branches_limit
        ? String(detail.enterprise_overrides.custom_branches_limit)
        : ''
    );
    setCustomUsers(
      detail.enterprise_overrides?.custom_users_limit
        ? String(detail.enterprise_overrides.custom_users_limit)
        : ''
    );
    setCustomMonthlyPkr(
      detail.enterprise_overrides?.custom_monthly_paisa
        ? String(Math.round(detail.enterprise_overrides.custom_monthly_paisa / 100))
        : ''
    );
    setModuleOverrides(detail.enterprise_overrides?.module_overrides || {});
    setSupportReason('');
    setTab('overview');
  }, [detail?.slug]);

  if (!selectedSlug) return null;

  const toggleModule = (moduleId: string) => {
    setModuleOverrides((prev) => ({
      ...prev,
      [moduleId]: prev[moduleId] === undefined ? true : !prev[moduleId],
    }));
  };

  const handleSaveOverrides = async () => {
    if (!detail) return;
    setSavingOverrides(true);
    try {
      const res = await updateAdminTenantOverrides(detail.slug, {
        plan_id: planId,
        province,
        custom_branches_limit: customBranches.trim() ? Number(customBranches) : undefined,
        custom_users_limit: customUsers.trim() ? Number(customUsers) : undefined,
        custom_monthly_paisa: customMonthlyPkr.trim() ? Math.round(Number(customMonthlyPkr) * 100) : undefined,
        module_overrides: moduleOverrides,
      });
      onTenantUpdated(res.tenant);
      toast.success(`Saved Operqon module & enterprise overrides for ${detail.restaurant_name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save tenant overrides.');
    } finally {
      setSavingOverrides(false);
    }
  };

  const handleLaunchSupportView = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    if (supportReason.trim().length < 6) {
      toast.error('Please enter a support ticket reference or reason (min 6 characters).');
      return;
    }
    setLaunchingSupport(true);
    try {
      const res = await launchAdminSupportView(detail.slug, supportReason.trim());
      if (res.sessionToken) {
        try {
          window.localStorage.setItem('rektrs_session_token', res.sessionToken);
          window.localStorage.setItem('rektrs_tenant_slug', detail.slug);
        } catch {
          // ignore storage restrictions
        }
      }
      toast.success('15-minute Read-Only Support View session created and audited.');
      onLaunchSurface(detail.slug, '/owner');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to launch read-only support view.');
    } finally {
      setLaunchingSupport(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tenant details"
      className="fixed inset-0 z-50 flex justify-end"
    >
      <div className="fixed inset-0 bg-[#101820]/50" onClick={onClose} />
      <div className="relative w-full max-w-xl bg-white h-full overflow-y-auto shadow-2xl border-l border-[#101820]/12 flex flex-col">
        <div className="sticky top-0 bg-white border-b border-[#101820]/10 px-6 py-4 flex items-center justify-between gap-3 z-10">
          <div className="min-w-0">
            <p className="text-xs text-[#64748B]">Tenant Control Plane</p>
            <h2 className="text-lg font-bold text-[#101820] truncate">
              {detail?.restaurant_name || selectedSlug}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close tenant drawer"
            onClick={onClose}
            className="w-11 h-11 inline-flex items-center justify-center rounded-lg hover:bg-[#101820]/5 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Drawer Navigation Tabs */}
        {!detailLoading && detail && (
          <div className="px-6 pt-3 pb-0 border-b border-[#101820]/10 flex items-center gap-2 bg-[#F7F8F3]/60">
            {[
              { id: 'overview' as const, label: 'Overview & Billing', icon: Activity },
              { id: 'modules' as const, label: 'Modules & Overrides', icon: Sliders },
              { id: 'support' as const, label: 'Support View', icon: Eye },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    tab === item.id
                      ? 'border-[#101820] text-[#101820]'
                      : 'border-transparent text-[#64748B] hover:text-[#101820]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {detailLoading || !detail ? (
          <div className="p-6 space-y-4">
            <div className="h-20 bg-[#101820]/6 rounded-xl animate-pulse" />
            <div className="h-32 bg-[#101820]/6 rounded-xl animate-pulse" />
          </div>
        ) : tab === 'overview' ? (
          <div className="p-6 space-y-6 flex-1">
            {/* Health Score Card */}
            <div className="rounded-xl border border-[#101820]/10 p-4 bg-white space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#101820]">Tenant Health Score</div>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-bold rounded-md border ${healthBadgeStyle(
                    detail.health_tier
                  )}`}
                >
                  <span className="font-mono-tabular">{detail.health_score ?? 85}/100</span>
                  <span>· {detail.health_tier || 'HEALTHY'}</span>
                </span>
              </div>
              {detail.health_factors && detail.health_factors.length > 0 && (
                <ul className="space-y-1 text-xs text-[#475569]">
                  {detail.health_factors.map((factor) => (
                    <li key={factor} className="flex items-start gap-1.5">
                      <span className="text-[#64748B]">•</span>
                      <span>{factor}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 text-xs">
              <div>
                <div className="text-[#64748B]">Subdomain</div>
                <button
                  type="button"
                  onClick={() => onLaunchSurface(detail.slug, '')}
                  className="font-mono-tabular font-semibold text-[#101820] hover:underline inline-flex items-center gap-1 mt-0.5 break-all cursor-pointer text-left"
                >
                  <span>{detail.subdomain}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                </button>
              </div>
              <div>
                <div className="text-[#64748B]">Plan</div>
                <div className="font-semibold text-[#101820] mt-0.5">
                  {detail.plan_name} ·{' '}
                  <span className="font-mono-tabular">{formatMonthlyPaisa(detail.monthly_paisa)}</span>
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Subscription</div>
                <div className={`font-semibold capitalize mt-0.5 ${statusColor(detail.subscription_status)}`}>
                  {detail.subscription_status} ({detail.tenant_status})
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Owner</div>
                <div className="font-medium text-[#101820] mt-0.5 truncate">{detail.owner_email}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Branches & Floor</div>
                <div className="font-medium text-[#101820] mt-0.5">
                  {detail.branches_count ?? 1} branch(es) · {detail.tables_count} tables · {detail.menu_count} items
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Staff PIN</div>
                <div className="font-medium text-[#101820] mt-0.5">
                  {detail.staff_pin_set ? 'Configured' : 'Not set'}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Trial Ends</div>
                <div className="font-mono-tabular text-[#101820] mt-0.5">{formatDateShort(detail.trial_ends_at)}</div>
              </div>
              <div>
                <div className="text-[#64748B]">Current Period End</div>
                <div className="font-mono-tabular text-[#101820] mt-0.5">
                  {formatDateShort(detail.current_period_end)}
                </div>
              </div>
            </div>

            {/* Direct Live POS / Restaurant System Launchpad */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#64748B]">Open Live Restaurant System</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {[
                  { label: 'POS Till', path: '/pos' },
                  { label: 'Kitchen KDS', path: '/kitchen' },
                  { label: 'Waiter Floor', path: '/waiter' },
                  { label: 'Pay / Cash', path: '/pay' },
                  { label: 'Admin ERP', path: '/owner' },
                  { label: 'Tenant Hub', path: '' },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => onLaunchSurface(detail.slug, item.path)}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#101820] bg-[#F7F8F3] hover:bg-[#C8F546] border border-[#101820]/15 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>{item.label}</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>

            {/* Billing & Lifecycle Actions */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-[#64748B]">Admin Actions</h3>

              {detail.latest_invoice_id && detail.invoice_status !== 'paid' && (
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onMarkLatestPaid(detail)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    Mark Paid ({detail.latest_invoice_id} · {formatPaisa(detail.invoice_amount_paisa)})
                  </span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onActivate(detail)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/18 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <PlayCircle className="w-4 h-4 text-[#059669]" aria-hidden="true" />
                  <span>Activate</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void onSuspend(detail)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <PauseCircle className="w-4 h-4" aria-hidden="true" />
                  <span>Suspend</span>
                </button>
              </div>

              <div className="p-4 rounded-xl bg-[#F7F8F3] border border-[#101820]/10 space-y-2.5">
                <label htmlFor="extend-trial-days" className="block text-xs font-semibold text-[#101820]">
                  Extend Trial Window (1–365 days)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="extend-trial-days"
                    type="number"
                    min={1}
                    max={365}
                    value={extendDays}
                    onChange={(e) => onExtendDaysChange(e.target.value)}
                    className="w-24 min-h-[44px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void onExtendTrial(detail)}
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#101820] hover:bg-[#1e2c3a] rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <CalendarPlus className="w-4 h-4 text-[#C8F546]" aria-hidden="true" />
                    <span>Extend Trial</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : tab === 'modules' ? (
          <div className="p-6 space-y-5 flex-1">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Plan Tier</label>
                <select
                  value={planId}
                  onChange={(e) => setPlanId(e.target.value as PlanId)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                >
                  <option value="starter">Starter (Rs 6,000/mo)</option>
                  <option value="growth">Growth (Rs 12,000/mo)</option>
                  <option value="pro">Pro (Rs 24,000/mo)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Tax Province</label>
                <select
                  value={province}
                  onChange={(e) => setProvince(e.target.value as 'PUNJAB' | 'SINDH' | 'KP' | 'ICT')}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                >
                  <option value="PUNJAB">Punjab (PRA)</option>
                  <option value="SINDH">Sindh (SRB)</option>
                  <option value="KP">Khyber Pakhtunkhwa (KPRA)</option>
                  <option value="ICT">Islamabad (FBR)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Custom Branch Limit</label>
                <input
                  type="number"
                  min={1}
                  max={250}
                  value={customBranches}
                  onChange={(e) => setCustomBranches(e.target.value)}
                  placeholder="Plan default"
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Custom Staff Limit</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={customUsers}
                  onChange={(e) => setCustomUsers(e.target.value)}
                  placeholder="Plan default"
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-[#101820] mb-1">
                  Enterprise Negotiated Monthly Rate (PKR)
                </label>
                <input
                  type="number"
                  min={0}
                  value={customMonthlyPkr}
                  onChange={(e) => setCustomMonthlyPkr(e.target.value)}
                  placeholder="Leave blank to use plan catalog rate"
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#101820]">Operqon Module & Plugin Matrix</h3>
                <span className="text-[11px] text-[#64748B]">Click to force-enable or disable</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                {OPERQON_MODULES.map((mod) => {
                  const val = moduleOverrides[mod.id];
                  const stateLabel = val === true ? 'Forced ON' : val === false ? 'Forced OFF' : 'Plan Default';
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleModule(mod.id)}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        val === true
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : val === false
                            ? 'bg-red-50 border-red-200 text-red-900'
                            : 'bg-[#F7F8F3] border-[#101820]/12 text-[#101820]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-[11px] font-bold">{mod.id}</span>
                        <span className="text-[10px] font-semibold">{stateLabel}</span>
                      </div>
                      <div className="text-xs font-medium truncate mt-0.5">{mod.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={savingOverrides}
              onClick={() => void handleSaveOverrides()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{savingOverrides ? 'Saving Overrides…' : 'Save Module & Enterprise Overrides'}</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleLaunchSupportView} className="p-6 space-y-5 flex-1">
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2">
              <div className="flex items-center gap-2 text-amber-900 text-xs font-bold">
                <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Audited 15-Minute Read-Only Support View</span>
              </div>
              <p className="text-xs text-amber-800 leading-relaxed">
                Opens <span className="font-semibold">{detail.restaurant_name}</span>&apos;s live Owner ERP workspace
                with an ephemeral 15-minute read-only session. All mutating POS, billing, ledger, and settings API calls
                are strictly blocked server-side with <span className="font-mono-tabular">403 SUPPORT_IMPERSONATION_READ_ONLY</span>, and this entry is recorded in the immutable platform audit log.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="support-reason" className="block text-xs font-semibold text-[#101820]">
                Support Ticket / Audit Reason *
              </label>
              <textarea
                id="support-reason"
                rows={3}
                required
                value={supportReason}
                onChange={(e) => setSupportReason(e.target.value)}
                placeholder="e.g. Ticket #ZB-4192 — Owner requested help verifying PRA dual-tax receipt configuration"
                className="w-full px-3 py-2.5 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>

            <button
              type="submit"
              disabled={launchingSupport}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#101820] hover:bg-[#1e2c3a] rounded-lg disabled:opacity-60 cursor-pointer"
            >
              <Eye className="w-4 h-4 text-[#C8F546]" aria-hidden="true" />
              <span>{launchingSupport ? 'Creating Read-Only Session…' : 'Open 15-Min Read-Only Support View'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
