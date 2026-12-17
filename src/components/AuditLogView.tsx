import React, { useMemo, useState } from 'react';
import { Download, Printer, ScrollText, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { printA4TableDocument } from '../utils/printDocument.ts';
import type { SystemContextPayload } from '../types/rektrs.ts';

interface AuditLogViewProps {
  ctx: SystemContextPayload;
}

const SEVERITY_STYLES: Record<string, string> = {
  INFO: 'bg-slate-100 text-slate-700 border-slate-200',
  WARNING: 'bg-amber-50 text-amber-800 border-amber-200',
  CRITICAL: 'bg-rose-50 text-rose-800 border-rose-200',
};

function featureOf(detail: string): string {
  const idx = detail.indexOf(' — ');
  return idx > 0 ? detail.slice(0, idx) : 'System';
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ ctx }) => {
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState<'ALL' | 'INFO' | 'WARNING' | 'CRITICAL'>('ALL');
  const [feature, setFeature] = useState<string>('ALL');

  const logs = useMemo(() => ctx.auditLogs || [], [ctx.auditLogs]);
  const features = useMemo(
    () => Array.from(new Set(logs.map((l) => featureOf(l.detail)))).sort(),
    [logs]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (severity !== 'ALL' && l.severity !== severity) return false;
      if (feature !== 'ALL' && featureOf(l.detail) !== feature) return false;
      if (!q) return true;
      return (
        l.actor.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.detail.toLowerCase().includes(q) ||
        l.role.toLowerCase().includes(q)
      );
    });
  }, [logs, search, severity, feature]);

  const counts = useMemo(
    () => ({
      total: logs.length,
      warning: logs.filter((l) => l.severity === 'WARNING').length,
      critical: logs.filter((l) => l.severity === 'CRITICAL').length,
    }),
    [logs]
  );

  const exportCsv = () => {
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Time', 'Actor', 'Role', 'Feature', 'Action', 'Severity', 'Detail'].join(','),
      ...filtered.map((l) =>
        [
          esc(l.timestamp),
          esc(l.actor),
          esc(l.role),
          esc(featureOf(l.detail)),
          esc(l.action),
          esc(l.severity),
          esc(l.detail),
        ].join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ZillBill-Audit-Log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8F3] p-4 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-emerald-700" /> Audit Log
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Every important action across all modules is recorded here — who did it, in which
            feature, and when. Passwords and PINs are never recorded.
          </p>
        </div>
        <span className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => printA4TableDocument({
            title: 'Audit Log', subtitle: `${filtered.length} recorded actions`,
            orientation: 'LANDSCAPE',
            columns: [{ label: 'Time' }, { label: 'Actor' }, { label: 'Feature' }, { label: 'Action' }, { label: 'Severity' }, { label: 'Detail' }],
            rows: filtered.map((l) => [l.timestamp, `${l.actor} (${l.role})`, featureOf(l.detail), l.action, l.severity, l.detail]),
            emptyText: 'No audit entries match the current filter.',
          })}
          className="h-10 px-4 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
        >
          <Printer className="w-4 h-4" /> Print A4
        </button>
        <button
          type="button"
          onClick={exportCsv}
          className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer shrink-0"
        >
          <Download className="w-4 h-4" /> Export CSV
        </button>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Recorded actions</p>
          <p className="text-2xl font-extrabold text-slate-900 tabular-nums">{counts.total}</p>
        </div>
        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-amber-700 flex items-center gap-1">
            <ShieldAlert className="w-3.5 h-3.5" /> Warnings
          </p>
          <p className="text-2xl font-extrabold text-amber-800 tabular-nums">{counts.warning}</p>
        </div>
        <div className="bg-white rounded-2xl border border-rose-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-rose-700 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" /> Critical
          </p>
          <p className="text-2xl font-extrabold text-rose-800 tabular-nums">{counts.critical}</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor, action or detail..."
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 bg-[#F7F8F3] text-xs"
            />
          </div>
          <select
            value={feature}
            onChange={(e) => setFeature(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800"
          >
            <option value="ALL">All features</option>
            {features.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as typeof severity)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-800"
          >
            <option value="ALL">All severities</option>
            <option value="INFO">Info</option>
            <option value="WARNING">Warning</option>
            <option value="CRITICAL">Critical</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            No audit entries match. Actions such as voids, discounts, price changes, stock
            adjustments, payroll and settings changes will appear here automatically.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F8F3] text-slate-600 font-bold uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Time</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Feature</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Severity</th>
                  <th className="px-3 py-2.5">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.slice(0, 300).map((l) => (
                  <tr key={l.id}>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      {l.timestamp.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {l.actor} <span className="text-slate-500 font-normal">({l.role})</span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">{featureOf(l.detail)}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{l.action}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${SEVERITY_STYLES[l.severity] || SEVERITY_STYLES.INFO}`}>
                        {l.severity}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
