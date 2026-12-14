import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Megaphone,
  Plus,
  RefreshCw,
  ScrollText,
  Trash2,
  UserX,
} from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  createAdminAnnouncement,
  deleteAdminAnnouncement,
  getAdminAbandonedSignups,
  getAdminAnnouncements,
  getAdminAuditLog,
  getAdminFleetHealth,
  type AbandonedSignupRecord,
  type FleetHealthTenant,
  type PlatformAnnouncementRecord,
  type PlatformAuditLogEntry,
} from '@zb/lib/api';
import { formatDateTimeShort } from '@zb/lib/money';

type HealthTab = 'fleet' | 'announcements' | 'abandoned' | 'audit';
type ProvinceTarget = 'ALL' | 'PUNJAB' | 'SINDH' | 'KP' | 'ICT';

export function AdminPlatformHealthPage() {
  const { toast, confirm } = useFeedback();
  const [tab, setTab] = useState<HealthTab>('fleet');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [fleet, setFleet] = useState<FleetHealthTenant[]>([]);
  const [fleetSummary, setFleetSummary] = useState({
    total_tenants: 0,
    active_sessions: 0,
    fiscal_pending: 0,
    fiscal_failed: 0,
    webhook_errors: 0,
  });
  const [announcements, setAnnouncements] = useState<PlatformAnnouncementRecord[]>([]);
  const [abandoned, setAbandoned] = useState<AbandonedSignupRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<PlatformAuditLogEntry[]>([]);

  // New announcement form
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annSeverity, setAnnSeverity] = useState<'INFO' | 'WARNING' | 'CRITICAL'>('WARNING');
  const [annProvince, setAnnProvince] = useState<ProvinceTarget>('ALL');
  const [creatingAnn, setCreatingAnn] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [fleetRes, annRes, abRes, logRes] = await Promise.all([
        getAdminFleetHealth(),
        getAdminAnnouncements(),
        getAdminAbandonedSignups(),
        getAdminAuditLog(120),
      ]);
      setFleet(fleetRes.fleet);
      setFleetSummary(fleetRes.summary);
      setAnnouncements(annRes.announcements);
      setAbandoned(abRes.signups);
      setAuditLogs(logRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform health data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) {
      toast.error('Title and message are required.');
      return;
    }
    setCreatingAnn(true);
    try {
      await createAdminAnnouncement({
        title: annTitle.trim(),
        body: annBody.trim(),
        severity: annSeverity,
        target_provinces: [annProvince],
      });
      setAnnTitle('');
      setAnnBody('');
      toast.success('Province announcement published to customer dashboards.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create announcement.');
    } finally {
      setCreatingAnn(false);
    }
  };

  const handleDeleteAnnouncement = async (ann: PlatformAnnouncementRecord) => {
    const ok = await confirm({
      title: `Remove announcement "${ann.title}"?`,
      description: 'This immediately removes the banner from restaurant owner dashboards.',
      confirmLabel: 'Remove Banner',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deleteAdminAnnouncement(ann.id);
      toast.success('Announcement removed.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to remove announcement.');
    }
  };

  return (
    <AdminLayout
      title="Platform Health & Governance"
      subtitle="Monitor fleet fiscal queues and Edge Bridge nodes, publish province-targeted regulatory banners, recover abandoned signups, and inspect the immutable audit log."
      action={
        <button
          type="button"
          onClick={() => void loadAll()}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {/* Tab Switcher */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white border border-[#101820]/12">
        {[
          { id: 'fleet' as const, label: `Fleet Health (${fleet.length})`, icon: Activity },
          { id: 'announcements' as const, label: `Banners (${announcements.length})`, icon: Megaphone },
          { id: 'abandoned' as const, label: `Abandoned Signups (${abandoned.length})`, icon: UserX },
          { id: 'audit' as const, label: `Audit Log (${auditLogs.length})`, icon: ScrollText },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === item.id ? 'bg-[#101820] text-[#C8F546]' : 'text-[#475569] hover:text-[#101820]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-56 rounded-xl bg-white border border-[#101820]/10 animate-pulse" />
      ) : error ? (
        <div className="rounded-xl bg-white border border-red-200 p-8 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
          <p className="text-sm text-[#475569]">{error}</p>
        </div>
      ) : tab === 'fleet' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              { label: 'Active Workspaces', val: fleetSummary.total_tenants },
              { label: 'Live Terminal Sessions', val: fleetSummary.active_sessions },
              { label: 'Fiscal Queue Pending', val: fleetSummary.fiscal_pending },
              { label: 'Fiscal Queue Failed', val: fleetSummary.fiscal_failed, danger: fleetSummary.fiscal_failed > 0 },
              { label: 'Webhook Errors', val: fleetSummary.webhook_errors, danger: fleetSummary.webhook_errors > 0 },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-xl bg-white border border-[#101820]/10 p-4">
                <div className="text-[11px] font-medium text-[#64748B]">{kpi.label}</div>
                <div
                  className={`font-mono-tabular text-2xl font-bold mt-1 ${
                    kpi.danger ? 'text-red-600' : 'text-[#101820]'
                  }`}
                >
                  {kpi.val}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Tenant / Branch</th>
                  <th className="py-3 px-4 text-right">Active Terminals</th>
                  <th className="py-3 px-4 text-right">BYOC Plugins</th>
                  <th className="py-3 px-4 text-right">Fiscal Pending / Failed</th>
                  <th className="py-3 px-4 text-right">Webhook Errors</th>
                  <th className="py-3 px-4">Edge Bridge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101820]/8 text-xs">
                {fleet.map((row) => (
                  <tr key={row.slug} className="hover:bg-[#F7F8F3]/60">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#101820]">{row.branchName}</div>
                      <div className="font-mono-tabular text-[11px] text-[#64748B]">{row.slug}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{row.activeSessions}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{row.configuredIntegrations}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      <span>{row.fiscalQueuePending}</span> /{' '}
                      <span className={row.fiscalQueueFailed > 0 ? 'text-red-600 font-bold' : ''}>
                        {row.fiscalQueueFailed}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{row.webhookErrors}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded font-semibold ${
                          row.edgeBridgeOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {row.edgeBridgeOnline ? 'Online' : 'Offline / Cloud Only'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === 'announcements' ? (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
          <form
            onSubmit={handleCreateAnnouncement}
            className="lg:col-span-2 rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3.5 h-fit"
          >
            <h2 className="text-sm font-bold text-[#101820]">Publish Province Banner</h2>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Banner Title *</label>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="e.g. PRA Maintenance Window Tonight"
                className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Severity</label>
                <select
                  value={annSeverity}
                  onChange={(e) => setAnnSeverity(e.target.value as 'INFO' | 'WARNING' | 'CRITICAL')}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                >
                  <option value="INFO">Info</option>
                  <option value="WARNING">Warning</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#101820] mb-1">Target Province</label>
                <select
                  value={annProvince}
                  onChange={(e) => setAnnProvince(e.target.value as ProvinceTarget)}
                  className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
                >
                  <option value="ALL">All Provinces</option>
                  <option value="PUNJAB">Punjab (PRA)</option>
                  <option value="SINDH">Sindh (SRB)</option>
                  <option value="KP">KP (KPRA)</option>
                  <option value="ICT">Islamabad (FBR)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#101820] mb-1">Message *</label>
              <textarea
                rows={3}
                required
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Explain impact and reassuring guidance for restaurant owners…"
                className="w-full px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={creatingAnn}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{creatingAnn ? 'Publishing…' : 'Publish Announcement'}</span>
            </button>
          </form>

          <div className="lg:col-span-3 space-y-3">
            {announcements.length === 0 ? (
              <div className="rounded-xl bg-white border border-[#101820]/10 p-8 text-center text-xs text-[#64748B]">
                No active announcements.
              </div>
            ) : (
              announcements.map((ann) => (
                <article
                  key={ann.id}
                  className="rounded-xl bg-white border border-[#101820]/10 p-4 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded ${
                          ann.severity === 'CRITICAL'
                            ? 'bg-red-100 text-red-700'
                            : ann.severity === 'WARNING'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {ann.severity}
                      </span>
                      <span className="text-[11px] font-mono-tabular text-[#64748B]">
                        Targets: {ann.target_provinces.join(', ')}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-[#101820]">{ann.title}</h3>
                    <p className="text-xs text-[#475569] leading-relaxed">{ann.body}</p>
                    <div className="text-[11px] text-[#64748B]">
                      By {ann.created_by} · {formatDateTimeShort(ann.created_at)}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove announcement ${ann.title}`}
                    onClick={() => void handleDeleteAnnouncement(ann)}
                    className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </article>
              ))
            )}
          </div>
        </div>
      ) : tab === 'abandoned' ? (
        <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
          {abandoned.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">
              All registered accounts have completed restaurant onboarding.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-4">Auth Provider</th>
                  <th className="py-3 px-4">Signed Up</th>
                  <th className="py-3 px-4 text-right">Time Since Signup</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101820]/8 text-xs">
                {abandoned.map((acc) => (
                  <tr key={acc.id} className="hover:bg-[#F7F8F3]/60">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#101820]">{acc.name}</div>
                      <a href={`mailto:${acc.email}`} className="text-[#475569] hover:underline">
                        {acc.email}
                      </a>
                    </td>
                    <td className="py-3 px-4 capitalize text-[#475569]">{acc.auth_provider}</td>
                    <td className="py-3 px-4 font-mono-tabular text-[#475569]">
                      {formatDateTimeShort(acc.created_at)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-amber-700">
                      {acc.hours_since_signup}h ago
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-[#101820]/10 overflow-x-auto">
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#64748B]">No super admin actions recorded yet.</div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor & Role</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#101820]/8 text-xs">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#F7F8F3]/60">
                    <td className="py-3 px-4 font-mono-tabular text-[#475569] whitespace-nowrap">
                      {formatDateTimeShort(log.created_at)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#101820]">{log.actor_email}</div>
                      <div className="font-mono-tabular text-[10px] text-[#64748B]">{log.actor_role}</div>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-[#101820]">{log.action}</td>
                    <td className="py-3 px-4 font-mono-tabular text-[#475569]">
                      {log.target_type}:{log.target_id}
                    </td>
                    <td className="py-3 px-4 text-[#475569]">{log.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </AdminLayout>
  );
}
