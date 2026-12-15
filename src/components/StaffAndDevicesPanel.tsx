import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  KeyRound,
  Laptop,
  LockOpen,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { DeviceSessionRecord, StaffMember, SystemContextPayload, UserRole } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface StaffAndDevicesPanelProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
  notify: (msg: string) => void;
}

export const StaffAndDevicesPanel: React.FC<StaffAndDevicesPanelProps> = ({
  ctx,
  onRefresh,
  notify,
}) => {
  const [staffEditId, setStaffEditId] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<UserRole>('CASHIER');
  const [staffPin, setStaffPin] = useState('');
  const [staffSalaryPkr, setStaffSalaryPkr] = useState('45000');
  const [staffShiftBlock, setStaffShiftBlock] = useState('Evening 4PM–12AM');
  const [savingStaff, setSavingStaff] = useState(false);

  const [sessions, setSessions] = useState<DeviceSessionRecord[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [authPolicy, setAuthPolicy] = useState({
    pinLoginEnabled: true,
    passwordLoginEnabled: true,
    requireBranchOnLogin: true,
    productionStrictNoSandbox: false,
  });
  const [credStaffId, setCredStaffId] = useState(ctx.staff[0]?.id || '');
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [usernamesMap, setUsernamesMap] = useState<Record<string, string>>({});
  const [confirmDisableStaff, setConfirmDisableStaff] = useState<StaffMember | null>(null);
  const [resetPinStaff, setResetPinStaff] = useState<StaffMember | null>(null);
  const [newResetPin, setNewResetPin] = useState('');
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await fetch('/api/v1/devices/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions: DeviceSessionRecord[] };
        setSessions(data.sessions || []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void fetchSessions();
    void fetch('/api/v1/auth/policy')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && d.policy) setAuthPolicy(d.policy);
      })
      .catch(() => {});
    void fetch('/api/v1/staff/credentials-map')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && d.usernames) setUsernamesMap(d.usernames);
      })
      .catch(() => {});
  }, [fetchSessions]);

  const updatePolicyFlag = async (patch: Partial<typeof authPolicy>) => {
    const res = await fetch('/api/v1/auth/policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) {
      notify(data.error || 'Could not update login policy.');
      return;
    }
    setAuthPolicy(data.policy);
    notify('Updated branch authentication policy.');
  };

  const handleAssignCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!credStaffId) return notify('Select a staff member from the dropdown.');
    const res = await fetch(`/api/v1/staff/${encodeURIComponent(credStaffId)}/credentials`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: credUsername, password: credPassword }),
    });
    const data = await res.json();
    if (!res.ok) return notify(data.error || 'Could not save credentials.');
    setUsernamesMap((prev) => ({ ...prev, [credStaffId]: data.username }));
    setCredPassword('');
    notify(`Saved login credentials for ${data.username}.`);
  };

  const handleSaveStaff = async () => {
    if (!staffName.trim()) return notify('Enter employee full name.');
    if (!staffEditId && !/^\d{4,6}$/.test(staffPin)) {
      return notify('Enter a 4 to 6 digit numeric PIN for the new staff member.');
    }
    if (staffEditId && staffPin && !/^\d{4,6}$/.test(staffPin)) {
      return notify('PIN must be 4 to 6 numeric digits.');
    }
    setSavingStaff(true);
    try {
      const res = await fetch('/api/v1/staff/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: staffEditId || undefined,
          name: staffName.trim(),
          role: staffRole,
          pin: staffPin || undefined,
          baseSalaryPaisa: Math.round(Number(staffSalaryPkr || 0) * 100),
          shiftBlock: staffShiftBlock,
        }),
      });
      const data = await res.json();
      if (!res.ok) return notify(data.message || data.error || 'Could not save staff member.');
      onRefresh(data);
      notify(`Saved ${staffName.trim()} (${staffRole}) with scrypt-hashed 4–6 digit PIN.`);
      setStaffEditId('');
      setStaffName('');
      setStaffPin('');
    } finally {
      setSavingStaff(false);
    }
  };

  const handleToggleStatus = async (member: StaffMember, nextStatus: 'ACTIVE' | 'DISABLED') => {
    const res = await fetch(`/api/v1/staff/${encodeURIComponent(member.id)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    const data = await res.json();
    if (!res.ok) return notify(data.message || 'Status update failed.');
    if (data.context) onRefresh(data.context);
    notify(
      nextStatus === 'DISABLED'
        ? `${member.name} disabled · ${data.revokedSessions || 0} active terminal session(s) revoked.`
        : `${member.name} re-activated.`
    );
    setConfirmDisableStaff(null);
    void fetchSessions();
  };

  const handleUnlockPin = async (member: StaffMember) => {
    const res = await fetch(`/api/v1/staff/${encodeURIComponent(member.id)}/unlock-pin`, {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) return notify(data.message || 'Unlock failed.');
    if (data.context) onRefresh(data.context);
    notify(`Cleared 15-minute R-35 PIN lockout for ${member.name}.`);
  };

  const handleResetPin = async () => {
    if (!resetPinStaff) return;
    if (!/^\d{4,6}$/.test(newResetPin)) {
      return notify('New PIN must be 4 to 6 numeric digits.');
    }
    const res = await fetch(`/api/v1/staff/${encodeURIComponent(resetPinStaff.id)}/reset-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPin: newResetPin }),
    });
    const data = await res.json();
    if (!res.ok) return notify(data.message || 'PIN reset failed.');
    if (data.context) onRefresh(data.context);
    notify(`PIN rotated for ${resetPinStaff.name} · ${data.revokedSessions || 0} session(s) revoked.`);
    setResetPinStaff(null);
    setNewResetPin('');
    void fetchSessions();
  };

  const handleRevokeSession = async (id: string) => {
    const res = await fetch(`/api/v1/devices/sessions/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    });
    const data = await res.json();
    if (!res.ok) return notify(data.message || 'Could not revoke device session.');
    setSessions(data.sessions || []);
    notify('Terminal session remotely logged out.');
  };

  const handleRevokeAllOthers = async () => {
    const res = await fetch('/api/v1/devices/sessions/revoke-all', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) return notify(data.message || 'Could not revoke sessions.');
    setSessions(data.sessions || []);
    setConfirmRevokeAll(false);
    notify(`Signed out ${data.revokedCount || 0} other terminal session(s).`);
  };

  const activeSessions = sessions.filter((s) => !s.revokedAt);

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-6xl mx-auto space-y-8">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700" />
            <span>Staff Lifecycle, RBAC Roles &amp; Active Terminal Sessions</span>
          </h2>
          <p className="text-sm text-slate-500">
            Manage 4–6 digit scrypt-hashed PINs, Accountant read-only access, instant offboarding revocation, and active POS/KDS devices.
          </p>
        </div>

        {/* Login Policy ON/OFF & Staff Username/Password Assignment */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Authentication Methods (Live ON/OFF Switches)</h3>
            <p className="text-xs text-slate-500">
              Enable or disable Staff PIN login, Username/Password login, Branch selector, and Production No-Sandbox lock.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Staff PIN Login</span>
                <input
                  type="checkbox"
                  checked={authPolicy.pinLoginEnabled}
                  onChange={(e) => void updatePolicyFlag({ pinLoginEnabled: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Username &amp; Password</span>
                <input
                  type="checkbox"
                  checked={authPolicy.passwordLoginEnabled}
                  onChange={(e) => void updatePolicyFlag({ passwordLoginEnabled: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Branch Dropdown on Login</span>
                <input
                  type="checkbox"
                  checked={authPolicy.requireBranchOnLogin}
                  onChange={(e) => void updatePolicyFlag({ requireBranchOnLogin: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer">
                <span className="font-semibold text-slate-800">Strict Production (Hide Sandbox)</span>
                <input
                  type="checkbox"
                  checked={authPolicy.productionStrictNoSandbox}
                  onChange={(e) => void updatePolicyFlag({ productionStrictNoSandbox: e.target.checked })}
                />
              </label>
            </div>
          </div>

          <form onSubmit={handleAssignCredentials} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Assign Staff Username &amp; Password</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <select
                value={credStaffId}
                onChange={(e) => {
                  setCredStaffId(e.target.value);
                  setCredUsername(usernamesMap[e.target.value] || '');
                }}
                className="h-10 px-2.5 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
              >
                {ctx.staff.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.role})
                  </option>
                ))}
              </select>
              <input
                required
                placeholder="Username (e.g. ali.cashier)"
                value={credUsername}
                onChange={(e) => setCredUsername(e.target.value)}
                className="h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
              <input
                required
                type="password"
                placeholder="Password (min 6 chars)"
                value={credPassword}
                onChange={(e) => setCredPassword(e.target.value)}
                className="h-10 px-3 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
            >
              Save Username &amp; Password
            </button>
          </form>
        </div>

        {/* Staff Editor + Roster */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {staffEditId ? 'Edit Staff Member' : 'Add New Staff Member'}
              </h3>
              {staffEditId && (
                <button
                  type="button"
                  onClick={() => {
                    setStaffEditId('');
                    setStaffName('');
                    setStaffPin('');
                  }}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  + New
                </button>
              )}
            </div>
            <input
              type="text"
              placeholder="Full Name (e.g. Hassan Raza)"
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
            />
            <select
              value={staffRole}
              onChange={(e) => setStaffRole(e.target.value as UserRole)}
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs font-semibold bg-white"
            >
              <option value="CASHIER">Cashier (Till &amp; Pay Only)</option>
              <option value="WAITER">Waiter (Floor &amp; Tables Only)</option>
              <option value="KITCHEN">Kitchen Chef (KDS Only)</option>
              <option value="MANAGER">Shift Manager (Voids, X-Report &amp; Waste)</option>
              <option value="ACCOUNTANT">Accountant (Read-Only Finance, Tax &amp; Exports)</option>
            </select>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  4–6 Digit PIN {staffEditId ? '(Optional)' : '*'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="4–6 digits"
                  value={staffPin}
                  onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Base Salary (PKR)</label>
                <input
                  type="number"
                  value={staffSalaryPkr}
                  onChange={(e) => setStaffSalaryPkr(e.target.value)}
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm font-mono-tabular"
                />
              </div>
            </div>
            <input
              type="text"
              value={staffShiftBlock}
              onChange={(e) => setStaffShiftBlock(e.target.value)}
              placeholder="Shift Block (e.g. Evening 4PM–12AM)"
              className="w-full h-10 px-3 border border-slate-300 rounded-lg text-xs"
            />
            <button
              type="button"
              disabled={savingStaff}
              onClick={() => void handleSaveStaff()}
              className="w-full min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{staffEditId ? 'Update Staff Profile' : 'Create Staff & Issue PIN'}</span>
            </button>
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Team Member</th>
                    <th className="text-left px-4 py-3 font-semibold">Role &amp; Status</th>
                    <th className="text-right px-4 py-3 font-semibold">Base Salary</th>
                    <th className="text-right px-4 py-3 font-semibold">Lifecycle Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ctx.staff.map((st) => {
                    const isDisabled = st.status === 'DISABLED';
                    return (
                      <tr key={st.id} className={isDisabled ? 'bg-slate-50/80 opacity-75' : ''}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{st.name}</p>
                          <p className="text-xs text-slate-500">
                            {st.branch} · {st.shiftBlock}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-800">{st.role}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-semibold text-[10px] ${
                                isDisabled ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {isDisabled ? 'DISABLED' : 'ACTIVE'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-tabular">PIN •••••• (scrypt)</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-xs font-semibold">
                          {st.baseSalaryPaisa > 0 ? formatPKR(st.baseSalaryPaisa) : 'Owner Equity'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                setStaffEditId(st.id);
                                setStaffName(st.name);
                                setStaffRole(st.role);
                                setStaffPin('');
                                setStaffSalaryPkr(String(Math.round(st.baseSalaryPaisa / 100)));
                                setStaffShiftBlock(st.shiftBlock);
                              }}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              title="Rotate 4–6 digit PIN & revoke active sessions"
                              onClick={() => {
                                setResetPinStaff(st);
                                setNewResetPin('');
                              }}
                              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Clear R-35 15-min lockout"
                              onClick={() => void handleUnlockPin(st)}
                              className="p-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 rounded cursor-pointer"
                            >
                              <LockOpen className="w-3.5 h-3.5" />
                            </button>
                            {st.role !== 'OWNER' && (
                              isDisabled ? (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleStatus(st, 'ACTIVE')}
                                  className="px-2 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold rounded inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Enable</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDisableStaff(st)}
                                  className="px-2 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold rounded inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>Disable</span>
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Active Device Sessions & Remote Force Logout */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Laptop className="w-4 h-4 text-emerald-700" />
                <span>Active Device Sessions ({activeSessions.length})</span>
              </h3>
              <p className="text-xs text-slate-500">
                Every signed-in POS till, KDS display, waiter tablet, and owner browser. Revoke compromised terminals instantly.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void fetchSessions()}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                disabled={activeSessions.length <= 1}
                onClick={() => setConfirmRevokeAll(true)}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold rounded-lg disabled:opacity-40 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out All Other Terminals</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Terminal / Device</th>
                  <th className="text-left px-4 py-3 font-semibold">Staff &amp; Role</th>
                  <th className="text-left px-4 py-3 font-semibold">Surface &amp; IP</th>
                  <th className="text-left px-4 py-3 font-semibold">Status</th>
                  <th className="text-right px-4 py-3 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      No tracked terminal sessions yet.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => {
                    const isActive = !s.revokedAt;
                    return (
                      <tr key={s.id} className={!isActive ? 'bg-slate-50 text-slate-400' : ''}>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            {s.deviceLabel} {s.isCurrent ? '(This Device)' : ''}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-500">
                            Last seen {new Date(s.lastSeenAt).toLocaleTimeString()}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold">{s.staffName}</div>
                          <div className="text-[11px] text-slate-500">{s.role}</div>
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-xs">
                          {s.surface} · {s.ipAddress}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              isActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {isActive ? 'ACTIVE' : 'REVOKED'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isActive && !s.isCurrent && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeSession(s.id)}
                              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold rounded cursor-pointer"
                            >
                              Force Logout
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Confirmation Modal: Disable Staff */}
      {confirmDisableStaff && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-slate-900">Disable {confirmDisableStaff.name}?</h3>
                <p className="text-xs text-slate-600 mt-1">
                  This immediately blocks their PIN on all POS, KDS, and Waiter terminals and revokes every active session they have open.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisableStaff(null)}
                className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleToggleStatus(confirmDisableStaff, 'DISABLED')}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              >
                Disable &amp; Revoke Sessions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reset Staff PIN */}
      {resetPinStaff && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Rotate PIN · {resetPinStaff.name}</h3>
              <button type="button" onClick={() => setResetPinStaff(null)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={newResetPin}
              onChange={(e) => setNewResetPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="New 4–6 digit PIN"
              className="w-full h-11 px-3 border border-slate-300 rounded-lg font-mono-tabular text-base tracking-[0.3em]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetPinStaff(null)}
                className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleResetPin()}
                className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
              >
                Rotate PIN
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Revoke All Other Sessions */}
      {confirmRevokeAll && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">Sign out all other terminals?</h3>
            <p className="text-xs text-slate-600">
              Every cashier, waiter, and kitchen terminal (except this current browser) will be forced back to the PIN lock screen.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRevokeAll(false)}
                className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRevokeAllOthers()}
                className="px-4 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg cursor-pointer"
              >
                Force Logout All Others
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
