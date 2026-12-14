import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { TenantDetailDrawer } from '@zb/components/admin/TenantDetailDrawer';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  activateAdminTenant,
  extendAdminTenantTrial,
  getAdminTenantDetail,
  getAdminTenants,
  getPackages,
  markAdminInvoicePaid,
  provisionAdminTenant,
  suspendAdminTenant,
  type AdminTenantView,
  type PackagePlan,
  type SubscriptionStatus,
} from '@zb/lib/api';
import { getTenantHref } from '@zb/lib/host';
import { formatDateShort, formatMonthlyPaisa, formatPaisa } from '@zb/lib/money';

type StatusFilter = 'all' | SubscriptionStatus;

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

export function AdminTenantsPage() {
  const navigate = useNavigate();
  const { toast, confirm } = useFeedback();
  const [tenants, setTenants] = useState<AdminTenantView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminTenantView | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [extendDays, setExtendDays] = useState('7');

  // Provision Restaurant modal state
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provisionBusy, setProvisionBusy] = useState(false);
  const [pRestaurant, setPRestaurant] = useState('');
  const [pSlug, setPSlug] = useState('');
  const [pOwnerName, setPOwnerName] = useState('');
  const [pOwnerEmail, setPOwnerEmail] = useState('');
  const [pOwnerPassword, setPOwnerPassword] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pBranch, setPBranch] = useState('Main Branch');
  const [pPlan, setPPlan] = useState<'starter' | 'growth' | 'pro'>('growth');
  const [pTables, setPTables] = useState('12');
  const [pPin, setPPin] = useState('1234');
  const [pActivate, setPActivate] = useState(false);

  const [packages, setPackages] = useState<PackagePlan[]>([]);

  const loadTenants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, pkgRes] = await Promise.all([getAdminTenants(), getPackages().catch(() => ({ plans: [] }))]);
      setTenants(res.tenants);
      if (pkgRes.plans.length > 0) {
        setPackages(pkgRes.plans);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tenants.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants]);

  const openDrawer = useCallback(
    async (slug: string) => {
      setSelectedSlug(slug);
      setDetailLoading(true);
      try {
        const res = await getAdminTenantDetail(slug);
        setDetail(res.tenant);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not load tenant details.');
        setSelectedSlug(null);
      } finally {
        setDetailLoading(false);
      }
    },
    [toast]
  );

  const syncUpdatedTenant = (updated: AdminTenantView) => {
    setDetail(updated);
    setTenants((prev) => prev.map((t) => (t.slug === updated.slug ? updated : t)));
  };

  const launchTenantSurface = (slug: string, path: string) => {
    const dest = getTenantHref(slug, path);
    if (dest.startsWith('http')) {
      window.location.assign(dest);
      return;
    }
    navigate(dest);
  };

  const handleProvisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pRestaurant.trim() || !pOwnerEmail.trim()) {
      toast.error('Restaurant name and owner email are required.');
      return;
    }
    if (!/^\d{4,6}$/.test(pPin.trim())) {
      toast.error('Staff PIN must be 4 to 6 numeric digits.');
      return;
    }

    setProvisionBusy(true);
    try {
      const res = await provisionAdminTenant({
        restaurant_name: pRestaurant.trim(),
        slug: pSlug.trim() || undefined,
        owner_name: pOwnerName.trim() || undefined,
        owner_email: pOwnerEmail.trim(),
        owner_password: pOwnerPassword.trim() || undefined,
        phone: pPhone.trim() || undefined,
        branch_name: pBranch.trim() || 'Main Branch',
        plan_id: pPlan,
        tables_count: Math.max(1, Number(pTables) || 12),
        staff_pin: pPin.trim(),
        activate_immediately: pActivate,
      });
      toast.success(`Provisioned ${res.tenant.restaurant_name} (${res.tenant.slug}.zillbill.com).`);
      setProvisionOpen(false);
      setPRestaurant('');
      setPSlug('');
      setPOwnerName('');
      setPOwnerEmail('');
      setPOwnerPassword('');
      setPPhone('');
      setPBranch('Main Branch');
      setPTables('12');
      setPPin('1234');
      setPActivate(false);
      await loadTenants();
      void openDrawer(res.tenant.slug);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Provisioning failed.');
    } finally {
      setProvisionBusy(false);
    }
  };

  const handleSuspend = async (tenant: AdminTenantView) => {
    const ok = await confirm({
      title: `Suspend ${tenant.restaurant_name}?`,
      description: `This pauses access to ${tenant.subdomain} immediately until reactivated or marked paid.`,
      confirmLabel: 'Suspend Tenant',
      variant: 'danger',
    });
    if (!ok) return;
    setActionBusy(true);
    try {
      const res = await suspendAdminTenant(tenant.slug);
      syncUpdatedTenant(res.tenant);
      toast.success(`${tenant.restaurant_name} has been suspended.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Suspend action failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleActivate = async (tenant: AdminTenantView) => {
    const ok = await confirm({
      title: `Activate ${tenant.restaurant_name}?`,
      description: `Restores access to ${tenant.subdomain} and restarts an active 1-month subscription period if expired.`,
      confirmLabel: 'Activate Tenant',
      variant: 'primary',
    });
    if (!ok) return;
    setActionBusy(true);
    try {
      const res = await activateAdminTenant(tenant.slug);
      syncUpdatedTenant(res.tenant);
      toast.success(`${tenant.restaurant_name} is now active.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Activate action failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkLatestPaid = async (tenant: AdminTenantView) => {
    if (!tenant.latest_invoice_id) return;
    const ok = await confirm({
      title: `Mark invoice ${tenant.latest_invoice_id} paid?`,
      description: `Marks ${formatPaisa(tenant.invoice_amount_paisa)} paid for ${tenant.restaurant_name}, unsuspends the tenant, and advances the billing period by 1 month.`,
      confirmLabel: 'Mark Paid',
      variant: 'primary',
    });
    if (!ok) return;
    setActionBusy(true);
    try {
      await markAdminInvoicePaid(tenant.latest_invoice_id);
      const refreshed = await getAdminTenantDetail(tenant.slug);
      syncUpdatedTenant(refreshed.tenant);
      toast.success(`Invoice ${tenant.latest_invoice_id} marked paid.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not mark invoice paid.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExtendTrial = async (tenant: AdminTenantView) => {
    const days = Number(extendDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      toast.error('Enter a whole number of days between 1 and 365.');
      return;
    }
    const ok = await confirm({
      title: `Extend trial by ${days} days?`,
      description: `Adds ${days} days to the trial window for ${tenant.restaurant_name} (${tenant.slug}).`,
      confirmLabel: `Extend ${days} Days`,
      variant: 'primary',
    });
    if (!ok) return;
    setActionBusy(true);
    try {
      const res = await extendAdminTenantTrial(tenant.slug, days);
      syncUpdatedTenant(res.tenant);
      toast.success(`Trial extended by ${days} days for ${tenant.restaurant_name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not extend trial.');
    } finally {
      setActionBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tenants.filter((t) => {
      if (filter !== 'all' && t.subscription_status !== filter) return false;
      if (!q) return true;
      return (
        t.restaurant_name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.owner_email.toLowerCase().includes(q) ||
        t.branch_name.toLowerCase().includes(q)
      );
    });
  }, [tenants, search, filter]);

  return (
    <AdminLayout
      title="Tenants"
      subtitle="Provision restaurant workspaces, inspect configuration, launch live POS, and manage trials or billing status."
      action={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setProvisionOpen(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Provision Restaurant</span>
          </button>
          <button
            type="button"
            onClick={() => void loadTenants()}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      }
    >
      {/* Search & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by restaurant, slug, email, or branch…"
            aria-label="Search tenants"
            className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm bg-white border border-[#101820]/15 rounded-lg"
          />
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-white border border-[#101820]/12">
          {(['all', 'trial', 'active', 'expired', 'suspended'] as StatusFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                filter === key ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3" aria-label="Loading tenants">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 bg-[#101820]/6 rounded-lg animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
          <button
            type="button"
            onClick={() => void loadTenants()}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold bg-[#C8F546] text-[#101820] rounded-lg border border-[#101820]/15 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-[#101820]">No matching tenants</div>
          <p className="text-xs text-[#64748B]">Try clearing your search query or switching the status filter.</p>
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                <th className="py-3 px-4">Restaurant</th>
                <th className="py-3 px-4">Owner</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Health</th>
                <th className="py-3 px-4">Invoice</th>
                <th className="py-3 px-4 text-right">Period / Trial End</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101820]/8 text-sm">
              {filtered.map((t) => (
                <tr
                  key={t.slug}
                  onClick={() => void openDrawer(t.slug)}
                  className="hover:bg-[#F7F8F3] transition-colors cursor-pointer"
                >
                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-[#101820]">{t.restaurant_name}</div>
                    <div className="font-mono-tabular text-xs text-[#64748B]">{t.subdomain}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="text-xs font-medium text-[#101820]">{t.owner_name || '—'}</div>
                    <div className="text-xs text-[#64748B]">{t.owner_email}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="text-xs font-semibold text-[#101820]">{t.plan_name}</div>
                    <div className="font-mono-tabular text-xs text-[#64748B]">
                      {formatMonthlyPaisa(t.monthly_paisa)}
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    <span className={`text-xs font-semibold capitalize ${statusColor(t.subscription_status)}`}>
                      {t.subscription_status}
                    </span>
                    <div className="text-[11px] text-[#64748B] capitalize">{t.tenant_status}</div>
                  </td>
                  <td className="py-3.5 px-4">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-tabular font-semibold rounded border ${
                        t.health_tier === 'AT_RISK'
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : t.health_tier === 'WATCH'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      <span>{t.health_score ?? 85}</span>
                      <span>{t.health_tier || 'HEALTHY'}</span>
                    </span>
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-xs">
                    {t.invoice_status ? (
                      <span
                        className={
                          t.invoice_status === 'paid'
                            ? 'text-[#059669] font-semibold capitalize'
                            : 'text-amber-700 font-semibold capitalize'
                        }
                      >
                        {t.invoice_status} · {formatPaisa(t.invoice_amount_paisa)}
                      </span>
                    ) : (
                      <span className="text-[#64748B]">—</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-xs text-[#475569]">
                    {formatDateShort(t.subscription_status === 'trial' ? t.trial_ends_at : t.current_period_end)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Tenant Detail Slide-Over Drawer (Overview + Operqon Overrides + 15-min Support View) */}
      <TenantDetailDrawer
        selectedSlug={selectedSlug}
        detail={detail}
        detailLoading={detailLoading}
        actionBusy={actionBusy}
        extendDays={extendDays}
        onExtendDaysChange={setExtendDays}
        onClose={() => setSelectedSlug(null)}
        onLaunchSurface={launchTenantSurface}
        onMarkLatestPaid={handleMarkLatestPaid}
        onActivate={handleActivate}
        onSuspend={handleSuspend}
        onExtendTrial={handleExtendTrial}
        onTenantUpdated={syncUpdatedTenant}
      />

      {/* Provision Restaurant Modal */}
      {provisionOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Provision new restaurant tenant"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101820]/60"
          onClick={() => setProvisionOpen(false)}
        >
          <form
            onSubmit={handleProvisionSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#101820]/15 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#101820]">Provision New Restaurant</h2>
                <p className="text-xs text-[#64748B]">
                  Creates the account, subscription, invoice, and live isolated POS workspace immediately.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setProvisionOpen(false)}
                className="w-10 h-10 inline-flex items-center justify-center rounded-lg hover:bg-[#101820]/5 cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Restaurant Name *</label>
                <input
                  type="text"
                  required
                  value={pRestaurant}
                  onChange={(e) => setPRestaurant(e.target.value)}
                  placeholder="Spice Route Grill"
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Subdomain Slug</label>
                <input
                  type="text"
                  value={pSlug}
                  onChange={(e) => setPSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  placeholder="spice-route"
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Owner Name</label>
                <input
                  type="text"
                  value={pOwnerName}
                  onChange={(e) => setPOwnerName(e.target.value)}
                  placeholder="Bilal Tariq"
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Owner Email *</label>
                <input
                  type="email"
                  required
                  value={pOwnerEmail}
                  onChange={(e) => setPOwnerEmail(e.target.value)}
                  placeholder="owner@spiceroute.pk"
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Owner Password (optional)</label>
                <input
                  type="password"
                  value={pOwnerPassword}
                  onChange={(e) => setPOwnerPassword(e.target.value)}
                  placeholder="Set initial login password"
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Phone</label>
                <input
                  type="tel"
                  value={pPhone}
                  onChange={(e) => setPPhone(e.target.value)}
                  placeholder="+92 300 0000000"
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Plan Tier</label>
                <select
                  value={pPlan}
                  onChange={(e) => setPPlan(e.target.value as 'starter' | 'growth' | 'pro')}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                >
                  {packages.length > 0 ? (
                    packages.map((pkg) => (
                      <option key={pkg.id} value={pkg.id}>
                        {pkg.name} — {formatMonthlyPaisa(pkg.monthly_paisa)}
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="starter">Starter — Rs 6,000/mo</option>
                      <option value="growth">Growth — Rs 12,000/mo</option>
                      <option value="pro">Pro — Rs 24,000/mo</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Branch Name</label>
                <input
                  type="text"
                  value={pBranch}
                  onChange={(e) => setPBranch(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Tables</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={pTables}
                  onChange={(e) => setPTables(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Branch Staff PIN *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={pPin}
                  onChange={(e) => setPPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full min-h-[42px] px-3 py-2 text-sm font-mono-tabular bg-white border border-[#101820]/18 rounded-lg"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#475569] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={pActivate}
                onChange={(e) => setPActivate(e.target.checked)}
                className="w-4 h-4 rounded border-[#101820]/25"
              />
              <span>Activate immediately (mark initial invoice paid instead of starting in 3-day trial)</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#101820]/10">
              <button
                type="button"
                onClick={() => setProvisionOpen(false)}
                className="min-h-[44px] px-4 py-2 text-sm font-medium text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={provisionBusy}
                className="min-h-[44px] px-5 py-2 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] border border-[#101820]/15 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {provisionBusy ? 'Provisioning…' : 'Provision Workspace'}
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}
