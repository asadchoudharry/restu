import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Building2, Download, RefreshCw, TrendingUp } from 'lucide-react';
import type { ConsolidatedBranchPnlRow } from '../types/rektrs.ts';
import { formatPKR } from '../utils/money.ts';

interface ConsolidatedPnlPayload {
  generatedAt: string;
  branchCount: number;
  totals: {
    ordersCount: number;
    grossSalesPaisa: number;
    discountsPaisa: number;
    taxPaisa: number;
    netSalesPaisa: number;
    cogsPaisa: number;
    grossProfitPaisa: number;
    grossMarginPct: number;
    wastagePaisa: number;
    aggregatorCommissionPaisa: number;
    payrollEstPaisa: number;
    royaltyPaisa: number;
    netOperatingProfitPaisa: number;
    netMarginPct: number;
  };
  branches?: ConsolidatedBranchPnlRow[];
  rows?: ConsolidatedBranchPnlRow[];
}

export const ConsolidatedPnlView: React.FC = () => {
  const [data, setData] = useState<ConsolidatedPnlPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPnl = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/v1/analytics/consolidated-pnl');
      if (!res.ok) {
        setError('Could not load multi-branch P&L rollup.');
        return;
      }
      setData((await res.json()) as ConsolidatedPnlPayload);
    } catch {
      setError('Network error while aggregating branch ledgers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPnl();
  }, [loadPnl]);

  const branches = data?.branches ?? data?.rows ?? [];

  const exportCsv = () => {
    if (!data) return;
    const headers = [
      'Tenant',
      'Branch',
      'Tier',
      'Orders',
      'Gross Sales',
      'Discounts',
      'Tax',
      'Net Revenue',
      'COGS',
      'Gross Profit',
      'Gross Margin %',
      'Wastage',
      'Aggregator Comm',
      'Payroll Est',
      'Franchise Royalty (5%)',
      'Net Operating Profit',
    ];
    const lines = [
      headers.join(','),
      ...branches.map((b) =>
        [
          `"${b.tenantName}"`,
          `"${b.branchName}"`,
          b.packageTier,
          b.ordersCount,
          (b.grossSalesPaisa / 100).toFixed(2),
          (b.discountsPaisa / 100).toFixed(2),
          (b.taxPaisa / 100).toFixed(2),
          (b.netSalesPaisa / 100).toFixed(2),
          (b.cogsPaisa / 100).toFixed(2),
          (b.grossProfitPaisa / 100).toFixed(2),
          `${b.grossMarginPct}%`,
          (b.wastagePaisa / 100).toFixed(2),
          (b.aggregatorCommissionPaisa / 100).toFixed(2),
          (b.payrollEstPaisa / 100).toFixed(2),
          (b.royaltyPaisa / 100).toFixed(2),
          (b.netOperatingProfitPaisa / 100).toFixed(2),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rektrs-consolidated-pnl-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const chartData = branches.map((b) => ({
    name: b.branchName.length > 18 ? `${b.branchName.slice(0, 18)}…` : b.branchName,
    NetRevenue: Math.round(b.netSalesPaisa / 100),
    GrossProfit: Math.round(b.grossProfitPaisa / 100),
    NetProfit: Math.round(b.netOperatingProfitPaisa / 100),
  }));

  return (
    <div className="h-full overflow-y-auto bg-[#F8FAFC] p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Enterprise Multi-Branch Rollup (E-03)
            </p>
            <h2 className="text-xl font-extrabold text-slate-900">
              Consolidated Income Statement &amp; Franchisor P&amp;L
            </h2>
            <p className="text-sm text-slate-500">
              Real-time PostgreSQL aggregation across {data?.branchCount ?? branches.length} provisioned restaurant outlets
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadPnl()}
              className="h-10 px-3.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Rollup</span>
            </button>
            <button
              type="button"
              disabled={!data || branches.length === 0}
              onClick={exportCsv}
              className="h-10 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
            Aggregating live branch ledgers &amp; Z-reports...
          </div>
        ) : data ? (
          <>
            {/* Executive 4-KPI Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs font-semibold text-slate-500">Consolidated Net Revenue</p>
                <p className="text-2xl font-extrabold text-slate-900 font-mono-tabular mt-1.5">
                  {formatPKR(data.totals.netSalesPaisa)}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                  {data.totals.ordersCount} orders · {data.branchCount} outlets
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs font-semibold text-slate-500">Consolidated Gross Profit</p>
                <p className="text-2xl font-extrabold text-emerald-700 font-mono-tabular mt-1.5">
                  {formatPKR(data.totals.grossProfitPaisa)}
                </p>
                <p className="text-xs text-emerald-700 font-semibold mt-1 font-mono-tabular">
                  {data.totals.grossMarginPct}% Blended Margin (COGS {formatPKR(data.totals.cogsPaisa)})
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs font-semibold text-slate-500">Franchise Royalty Pool (5%)</p>
                <p className="text-2xl font-extrabold text-slate-900 font-mono-tabular mt-1.5">
                  {formatPKR(data.totals.royaltyPaisa)}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                  Agg Comm: {formatPKR(data.totals.aggregatorCommissionPaisa)}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <p className="text-xs font-semibold text-slate-500">Net Operating Profit (EBITDA)</p>
                <p
                  className={`text-2xl font-extrabold font-mono-tabular mt-1.5 ${
                    data.totals.netOperatingProfitPaisa >= 0 ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {formatPKR(data.totals.netOperatingProfitPaisa)}
                </p>
                <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                  Net Margin: {data.totals.netMarginPct}% after payroll &amp; waste
                </p>
              </div>
            </div>

            {/* Comparative Branch Revenue & Profitability Chart */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-700" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Cross-Branch Revenue vs Gross Profit vs Net Profit
                  </h3>
                </div>
                <span className="text-xs text-slate-400 font-mono-tabular">
                  Updated {new Date(data.generatedAt).toLocaleTimeString()}
                </span>
              </div>

              <div className="h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      formatter={(value: unknown) =>
                        formatPKR(Math.round(Number(value || 0) * 100))
                      }
                      contentStyle={{
                        borderRadius: '10px',
                        borderColor: '#E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="NetRevenue" name="Net Revenue" fill="#0F172A" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="GrossProfit" name="Gross Profit" fill="#10B981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="NetProfit" name="Net Operating Profit" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Full Consolidated Branch P&L Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-slate-600" />
                  <span>Outlet-by-Outlet Profit &amp; Loss Breakdown</span>
                </h3>
                <span className="text-xs text-slate-500">All figures computed from live orders, recipes &amp; Z-reports</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Branch / Tenant</th>
                      <th className="py-3 px-3 text-right">Orders</th>
                      <th className="py-3 px-3 text-right">Net Sales</th>
                      <th className="py-3 px-3 text-right">Recipe COGS</th>
                      <th className="py-3 px-3 text-right">Gross Profit</th>
                      <th className="py-3 px-3 text-right">GM %</th>
                      <th className="py-3 px-3 text-right">Waste</th>
                      <th className="py-3 px-3 text-right">Agg Comm</th>
                      <th className="py-3 px-3 text-right">Payroll Est</th>
                      <th className="py-3 px-3 text-right">Royalty 5%</th>
                      <th className="py-3 px-4 text-right">Net Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono-tabular">
                    {branches.map((b) => (
                      <tr key={b.tenantId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-sans">
                          <div className="font-bold text-slate-900">{b.branchName}</div>
                          <div className="text-[11px] text-slate-500">
                            {b.tenantName} · {b.packageTier}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-slate-700">{b.ordersCount}</td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-900">
                          {formatPKR(b.netSalesPaisa)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600">
                          {formatPKR(b.cogsPaisa)}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-emerald-700">
                          {formatPKR(b.grossProfitPaisa)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-700">
                          {b.grossMarginPct}%
                        </td>
                        <td className="py-3 px-3 text-right text-amber-700">
                          {formatPKR(b.wastagePaisa)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600">
                          {formatPKR(b.aggregatorCommissionPaisa)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600">
                          {formatPKR(b.payrollEstPaisa)}
                        </td>
                        <td className="py-3 px-3 text-right text-blue-700">
                          {formatPKR(b.royaltyPaisa)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-bold ${
                            b.netOperatingProfitPaisa >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {formatPKR(b.netOperatingProfitPaisa)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-900 text-white font-mono-tabular font-bold">
                    <tr>
                      <td className="py-3.5 px-4 font-sans">CONSOLIDATED TOTAL ({data.branchCount} Branches)</td>
                      <td className="py-3.5 px-3 text-right">{data.totals.ordersCount}</td>
                      <td className="py-3.5 px-3 text-right">{formatPKR(data.totals.netSalesPaisa)}</td>
                      <td className="py-3.5 px-3 text-right">{formatPKR(data.totals.cogsPaisa)}</td>
                      <td className="py-3.5 px-3 text-right text-emerald-400">
                        {formatPKR(data.totals.grossProfitPaisa)}
                      </td>
                      <td className="py-3.5 px-3 text-right">{data.totals.grossMarginPct}%</td>
                      <td className="py-3.5 px-3 text-right">{formatPKR(data.totals.wastagePaisa)}</td>
                      <td className="py-3.5 px-3 text-right">
                        {formatPKR(data.totals.aggregatorCommissionPaisa)}
                      </td>
                      <td className="py-3.5 px-3 text-right">{formatPKR(data.totals.payrollEstPaisa)}</td>
                      <td className="py-3.5 px-3 text-right text-blue-300">
                        {formatPKR(data.totals.royaltyPaisa)}
                      </td>
                      <td className="py-3.5 px-4 text-right text-emerald-400">
                        {formatPKR(data.totals.netOperatingProfitPaisa)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};
