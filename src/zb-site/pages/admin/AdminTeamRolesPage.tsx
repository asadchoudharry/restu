import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Plus, RefreshCw, Shield, UserCheck, UserX } from 'lucide-react';
import { AdminLayout } from './AdminLayout';
import { useFeedback } from '@zb/components/ui/FeedbackProvider';
import {
  addAdminTeamMember,
  getAdminTeam,
  updateAdminTeamMember,
  type AdminPlatformRole,
  type AdminTeamMember,
} from '@zb/lib/api';
import { formatDateTimeShort } from '@zb/lib/money';

const ROLE_DESCRIPTIONS: Record<AdminPlatformRole, string> = {
  MASTER_ADMIN: 'Full platform control: billing, RBAC team management, overrides, announcements, support view.',
  BILLING_OPS: 'Invoices, IBFT/Raast slip approvals, voids, custom invoices, reminders, and billing runs.',
  SALES_REP: 'Demo requests CRM, lead follow-ups, abandoned signups, and 1-click trial tenant provisioning.',
  SUPPORT_ENGINEER: 'Read-only tenant diagnostics, fleet health monitoring, and audited 15-min Support View.',
};

export function AdminTeamRolesPage() {
  const { toast, confirm } = useFeedback();
  const [team, setTeam] = useState<AdminTeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminPlatformRole>('BILLING_OPS');
  const [password, setPassword] = useState('');
  const [adding, setAdding] = useState(false);

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminTeam();
      setTeam(res.team);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform team.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) {
      toast.error('Name and email are required.');
      return;
    }
    setAdding(true);
    try {
      await addAdminTeamMember({
        name: name.trim(),
        email: email.trim(),
        admin_role: role,
        password: password.trim() || undefined,
      });
      setName('');
      setEmail('');
      setPassword('');
      toast.success(`Added ${email.trim()} as ${role}.`);
      await loadTeam();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add admin member.');
    } finally {
      setAdding(false);
    }
  };

  const handleRoleChange = async (member: AdminTeamMember, nextRole: AdminPlatformRole) => {
    if (member.admin_role === nextRole) return;
    setBusyId(member.id);
    try {
      await updateAdminTeamMember(member.id, { admin_role: nextRole });
      toast.success(`Updated ${member.email} to ${nextRole}.`);
      await loadTeam();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (member: AdminTeamMember) => {
    const ok = await confirm({
      title: member.active ? `Revoke access for ${member.email}?` : `Restore access for ${member.email}?`,
      description: member.active
        ? 'Immediately blocks this user from all Super Admin console routes.'
        : 'Restores their assigned scoped Super Admin permissions.',
      confirmLabel: member.active ? 'Revoke Access' : 'Restore Access',
      variant: member.active ? 'danger' : 'primary',
    });
    if (!ok) return;
    setBusyId(member.id);
    try {
      await updateAdminTeamMember(member.id, { active: !member.active });
      toast.success(member.active ? 'Admin access revoked.' : 'Admin access restored.');
      await loadTeam();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdminLayout
      title="Internal Admin Team & RBAC"
      subtitle="Grant least-privilege roles to Zill Bill staff so Billing, Sales, and Support teams only see and mutate what their job requires."
      action={
        <button
          type="button"
          onClick={() => void loadTeam()}
          className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] border border-[#101820]/15 rounded-lg cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      }
    >
      {/* Role Capability Guide */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {(Object.keys(ROLE_DESCRIPTIONS) as AdminPlatformRole[]).map((r) => (
          <div key={r} className="rounded-xl bg-white border border-[#101820]/10 p-4 space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-mono-tabular font-bold text-[#101820]">
              <Shield className="w-3.5 h-3.5 text-[#059669]" aria-hidden="true" />
              <span>{r}</span>
            </div>
            <p className="text-xs text-[#64748B] leading-relaxed">{ROLE_DESCRIPTIONS[r]}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <form
          onSubmit={handleAddMember}
          className="lg:col-span-2 rounded-xl bg-white border border-[#101820]/10 p-5 space-y-3.5 h-fit"
        >
          <h2 className="text-sm font-bold text-[#101820]">Add Scoped Admin Staff</h2>
          <div>
            <label className="block text-xs font-semibold text-[#101820] mb-1">Full Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Sana Tariq"
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#101820] mb-1">Work Email *</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="billing@zillbill.com"
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#101820] mb-1">Platform Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AdminPlatformRole)}
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
            >
              <option value="BILLING_OPS">BILLING_OPS</option>
              <option value="SALES_REP">SALES_REP</option>
              <option value="SUPPORT_ENGINEER">SUPPORT_ENGINEER</option>
              <option value="MASTER_ADMIN">MASTER_ADMIN</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#101820] mb-1">Initial Password (optional)</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 chars if not using Google SSO"
              className="w-full min-h-[42px] px-3 py-2 text-sm bg-white border border-[#101820]/18 rounded-lg"
            />
          </div>
          <button
            type="submit"
            disabled={adding}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 disabled:opacity-60 cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{adding ? 'Adding…' : 'Grant Admin Role'}</span>
          </button>
        </form>

        <div className="lg:col-span-3 rounded-xl bg-white border border-[#101820]/10 overflow-hidden">
          {loading ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 bg-[#101820]/6 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : error ? (
            <div className="p-8 text-center space-y-3">
              <AlertCircle className="w-6 h-6 text-red-600 mx-auto" aria-hidden="true" />
              <p className="text-sm text-[#475569]">{error}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[560px]">
                <thead>
                  <tr className="border-b border-[#101820]/10 text-[11px] font-semibold text-[#64748B]">
                    <th className="py-3 px-4">Team Member</th>
                    <th className="py-3 px-4">Scoped Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101820]/8 text-xs">
                  {team.map((member) => (
                    <tr key={member.id} className="hover:bg-[#F7F8F3]/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#101820]">{member.name}</div>
                        <div className="text-[11px] text-[#64748B]">{member.email}</div>
                        <div className="text-[10px] text-[#64748B] font-mono-tabular">
                          Added {formatDateTimeShort(member.created_at)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          aria-label={`Role for ${member.email}`}
                          disabled={busyId === member.id}
                          value={member.admin_role}
                          onChange={(e) => void handleRoleChange(member, e.target.value as AdminPlatformRole)}
                          className="min-h-[36px] px-2.5 py-1 text-xs font-mono-tabular font-semibold bg-[#F7F8F3] border border-[#101820]/15 rounded-lg"
                        >
                          <option value="MASTER_ADMIN">MASTER_ADMIN</option>
                          <option value="BILLING_OPS">BILLING_OPS</option>
                          <option value="SALES_REP">SALES_REP</option>
                          <option value="SUPPORT_ENGINEER">SUPPORT_ENGINEER</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-semibold ${
                            member.active ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {member.active ? 'Active' : 'Revoked'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={busyId === member.id}
                          onClick={() => void handleToggleActive(member)}
                          className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer ${
                            member.active
                              ? 'text-red-700 bg-red-50 hover:bg-red-100 border-red-200'
                              : 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                          }`}
                        >
                          {member.active ? (
                            <>
                              <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Revoke</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Restore</span>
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
      </div>
    </AdminLayout>
  );
}
