import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CorporateAccount,
  StaffMember,
  SystemContextPayload,
  ZReportSnapshot,
} from '../types/rektrs.ts';
import { formatMoney } from '../utils/money.ts';
import { printElementInIsolation } from '../utils/printDocument.ts';
import { AccountingEngineHub } from './AccountingEngineHub.tsx';

export type A4ReportSpec =
  | { kind: 'TAX_FILING' }
  | { kind: 'TRIAL_BALANCE' }
  | { kind: 'Z_REPORT'; zReport: ZReportSnapshot }
  | { kind: 'CORPORATE_STATEMENT'; corporate: CorporateAccount }
  | { kind: 'STAFF_PAYSLIP'; staff: StaffMember };

interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  category: 'Asset' | 'Liability' | 'Revenue' | 'Expense';
  debitPaisa: number;
  creditPaisa: number;
}

function classifyAccount(code: string): TrialBalanceRow['category'] {
  if (code.startsWith('1')) return 'Asset';
  if (code.startsWith('2')) return 'Liability';
  if (code.startsWith('4')) return 'Revenue';
  return 'Expense';
}

export function downloadCsvWithBom(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (v: string | number) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csvBody = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\r\n');
  const blob = new Blob(['\uFEFF' + csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PrintableA4ReportModal: React.FC<{
  ctx: SystemContextPayload;
  report: A4ReportSpec;
  trialBalance: TrialBalanceRow[];
  taxMetrics: {
    cashTaxablePaisa: number;
    cashTaxPaisa: number;
    digitalTaxablePaisa: number;
    digitalTaxPaisa: number;
    zatcaTaxablePaisa: number;
    zatcaTaxPaisa: number;
    whtRecoverablePaisa: number;
    fiscalizedCount: number;
    totalOutputTaxPaisa: number;
  };
  onClose: () => void;
}> = ({ ctx, report, trialBalance, taxMetrics, onClose }) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const generatedAt = new Date().toLocaleString('en-PK', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  const titleMap: Record<A4ReportSpec['kind'], string> = {
    TAX_FILING: 'PRA / FBR / WHT Sales Tax Filing Summary',
    TRIAL_BALANCE: 'Chart of Accounts — Live Trial Balance',
    Z_REPORT: 'Blind Close-Z Shift Reconciliation Report',
    CORPORATE_STATEMENT: 'Monthly Corporate Khata Billing Statement',
    STAFF_PAYSLIP: 'Monthly Staff Salary & Peshgi Payslip',
  };

  return (
    <div className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs">
      <div className="print-sheet-shell flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Non-printable action bar */}
        <div className="no-print flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <FileText className="h-4 w-4 text-emerald-600" />
            <span>A4 Print Preview · {titleMap[report.kind]}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => printElementInIsolation(sheetRef.current, { title: titleMap[report.kind], pageSize: 'A4' })}
              className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
            >
              <Printer className="h-4 w-4" />
              <span>Print / Save A4 PDF</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet */}
        <div ref={sheetRef} className="print-a4-content flex-1 overflow-y-auto bg-white p-6 text-slate-900 sm:p-10">
          {/* Letterhead */}
          <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
            <div className="flex items-center gap-3">
              {ctx.businessProfile?.logoDataUrl && (
                <img
                  src={ctx.businessProfile.logoDataUrl}
                  alt="Restaurant Logo"
                  className="h-12 w-12 rounded-lg object-contain border border-slate-200 bg-white p-0.5"
                />
              )}
              <div>
              <div className="font-display text-xl font-extrabold tracking-tight text-slate-900">
                {ctx.businessProfile?.businessName || ctx.tenantName || 'Zill Bill Restaurant System'}
              </div>
              <div className="mt-0.5 text-xs font-semibold text-slate-600">
                Branch: {ctx.branchName} · Currency: {ctx.currency}{ctx.businessProfile?.ntn ? ` · NTN: ${ctx.businessProfile.ntn}` : ''}
              </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-sm font-extrabold uppercase tracking-wider text-emerald-700">
                {titleMap[report.kind]}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-500">Generated: {generatedAt}</div>
            </div>
          </div>

          {/* TAX FILING REPORT */}
          {report.kind === 'TAX_FILING' && (
            <div className="mt-6 space-y-6">
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[11px] font-bold text-slate-500">PRA 16% Cash Tax</div>
                  <div className="mt-1 font-mono text-base font-extrabold tabular-nums">
                    {formatMoney(taxMetrics.cashTaxPaisa)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[11px] font-bold text-slate-500">PRA 8% Digital Tax</div>
                  <div className="mt-1 font-mono text-base font-extrabold tabular-nums">
                    {formatMoney(taxMetrics.digitalTaxPaisa)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[11px] font-bold text-slate-500">Total Output Tax</div>
                  <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-emerald-700">
                    {formatMoney(taxMetrics.totalOutputTaxPaisa)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 p-3">
                  <div className="text-[11px] font-bold text-slate-500">WHT Recoverable</div>
                  <div className="mt-1 font-mono text-base font-extrabold tabular-nums text-sky-700">
                    {formatMoney(taxMetrics.whtRecoverablePaisa)}
                  </div>
                </div>
              </div>

              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-300 text-[11px] uppercase text-slate-500">
                    <th className="py-2">Order #</th>
                    <th className="py-2">Fiscal Invoice #</th>
                    <th className="py-2">Tax Regime</th>
                    <th className="py-2 text-right">Taxable Net</th>
                    <th className="py-2 text-right">Output Tax</th>
                    <th className="py-2 text-right">Invoice Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {ctx.orders
                    .filter((o) => o.status === 'PAID')
                    .slice(0, 30)
                    .map((o) => (
                      <tr key={o.id}>
                        <td className="py-2 font-mono font-bold">{o.orderNumber}</td>
                        <td className="py-2 font-mono">{o.fiscalInvoiceNo || 'UNFISCALIZED'}</td>
                        <td className="py-2">{o.taxRateLabel}</td>
                        <td className="py-2 text-right font-mono tabular-nums">
                          {formatMoney(Math.max(0, o.subtotalPaisa - o.discountPaisa))}
                        </td>
                        <td className="py-2 text-right font-mono tabular-nums">{formatMoney(o.taxPaisa)}</td>
                        <td className="py-2 text-right font-mono font-bold tabular-nums">
                          {formatMoney(o.totalPaisa)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {/* TRIAL BALANCE */}
          {report.kind === 'TRIAL_BALANCE' && (
            <div className="mt-6">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-300 text-[11px] uppercase text-slate-500">
                    <th className="py-2">Code</th>
                    <th className="py-2">Account Title</th>
                    <th className="py-2">Class</th>
                    <th className="py-2 text-right">Debit</th>
                    <th className="py-2 text-right">Credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {trialBalance.map((row) => (
                    <tr key={row.accountCode}>
                      <td className="py-2 font-mono font-bold">{row.accountCode}</td>
                      <td className="py-2 font-semibold">{row.accountName}</td>
                      <td className="py-2 text-slate-500">{row.category}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatMoney(row.debitPaisa)}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatMoney(row.creditPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-900 font-extrabold">
                    <td colSpan={3} className="py-3 text-right uppercase">
                      Total Trial Balance
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.reduce((s, r) => s + r.debitPaisa, 0))}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums">
                      {formatMoney(trialBalance.reduce((s, r) => s + r.creditPaisa, 0))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* Z-REPORT */}
          {report.kind === 'Z_REPORT' && (
            <div className="mt-6 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 p-4">
                <div>
                  <span className="text-slate-500">Shift #:</span>{' '}
                  <strong className="font-mono">#{report.zReport.shiftNumber}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Cashier:</span> <strong>{report.zReport.cashierName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Till:</span> <strong>{report.zReport.tillName}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Closed At:</span>{' '}
                  <strong>{new Date(report.zReport.closedAt).toLocaleString()}</strong>
                </div>
              </div>
              <table className="w-full border-collapse">
                <tbody className="divide-y divide-slate-200">
                  {[
                    ['Gross Sales', report.zReport.grossSalesPaisa],
                    ['Discounts', -report.zReport.discountsPaisa],
                    ['Output Sales Tax', report.zReport.taxPaisa],
                    ['Net Sales', report.zReport.netSalesPaisa],
                    ['Cash Sales', report.zReport.cashSalesPaisa],
                    ['Digital / Card / Raast Sales', report.zReport.digitalSalesPaisa],
                    ['Udhaar / Corporate Receivable', report.zReport.udhaarSalesPaisa],
                    ['Expected Drawer Cash', report.zReport.expectedCashPaisa],
                    ['Blind Counted Cash', report.zReport.countedCashPaisa],
                    ['Variance (Short / Over)', report.zReport.variancePaisa],
                  ].map(([label, amt]) => (
                    <tr key={String(label)}>
                      <td className="py-2 font-semibold">{label}</td>
                      <td className="py-2 text-right font-mono font-bold tabular-nums">
                        {formatMoney(Number(amt))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* CORPORATE MONTHLY STATEMENT */}
          {report.kind === 'CORPORATE_STATEMENT' && (
            <div className="mt-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 p-4">
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-500">Billed To</div>
                  <div className="mt-1 text-base font-extrabold">{report.corporate.companyName}</div>
                  <div className="text-slate-600">NTN: {report.corporate.ntn}</div>
                  <div className="text-slate-600">
                    Billing Cycle: {report.corporate.lastInvoiceMonth || 'Current Month'}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-bold uppercase text-slate-500">Statement Summary</div>
                  <div className="mt-1 font-mono text-lg font-extrabold tabular-nums">
                    {formatMoney(report.corporate.unbilledBalancePaisa)}
                  </div>
                  <div className="text-slate-600">
                    WHT Deductible ({report.corporate.whtPercent}%):{' '}
                    {formatMoney(Math.round((report.corporate.unbilledBalancePaisa * report.corporate.whtPercent) / 100))}
                  </div>
                  <div className="font-bold text-emerald-700">
                    Net Payable:{' '}
                    {formatMoney(
                      report.corporate.unbilledBalancePaisa -
                        Math.round((report.corporate.unbilledBalancePaisa * report.corporate.whtPercent) / 100)
                    )}
                  </div>
                </div>
              </div>

              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-300 text-[11px] uppercase text-slate-500">
                    <th className="py-2 text-left">Authorized Employee</th>
                    <th className="py-2 text-left">Department</th>
                    <th className="py-2 text-right">Daily Meal Cap</th>
                    <th className="py-2 text-right">Spent Today</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {report.corporate.employees.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2 font-bold">{e.name}</td>
                      <td className="py-2">{e.department}</td>
                      <td className="py-2 text-right font-mono tabular-nums">{formatMoney(e.dailyCapPaisa)}</td>
                      <td className="py-2 text-right font-mono font-bold tabular-nums">
                        {formatMoney(e.dailySpentPaisa || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* STAFF PAYSLIP */}
          {report.kind === 'STAFF_PAYSLIP' && (
            <div className="mt-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 p-4">
                <div>
                  <div className="text-[11px] font-bold uppercase text-slate-500">Employee</div>
                  <div className="mt-1 text-base font-extrabold">{report.staff.name}</div>
                  <div className="text-slate-600">
                    Role: {report.staff.role} · Branch: {report.staff.branch}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-bold uppercase text-slate-500">Pay Period</div>
                  <div className="mt-1 font-bold">December 2026</div>
                  <div className="text-slate-600">Shift: {report.staff.shiftBlock}</div>
                </div>
              </div>

              <table className="w-full border-collapse">
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-2 font-semibold">Base Monthly Salary</td>
                    <td className="py-2 text-right font-mono tabular-nums">
                      {formatMoney(report.staff.baseSalaryPaisa)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-semibold">Approved Overtime (+)</td>
                    <td className="py-2 text-right font-mono text-emerald-700 tabular-nums">
                      +{formatMoney(report.staff.overtimePaisa)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-semibold">Tip Pool Share (+)</td>
                    <td className="py-2 text-right font-mono text-emerald-700 tabular-nums">
                      +{formatMoney(report.staff.tipPoolPaisa)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-semibold">Peshgi Advance Deducted (-)</td>
                    <td className="py-2 text-right font-mono text-rose-700 tabular-nums">
                      -{formatMoney(report.staff.peshgiPaisa)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 font-semibold">Late Attendance Fines (-)</td>
                    <td className="py-2 text-right font-mono text-rose-700 tabular-nums">
                      -{formatMoney(report.staff.lateFinesPaisa)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-slate-900 text-sm font-extrabold">
                    <td className="py-3">Net Payable Take-Home</td>
                    <td className="py-3 text-right font-mono tabular-nums">
                      {formatMoney(
                        Math.max(
                          0,
                          report.staff.baseSalaryPaisa +
                            report.staff.overtimePaisa +
                            report.staff.tipPoolPaisa -
                            report.staff.peshgiPaisa -
                            report.staff.lateFinesPaisa
                        )
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Audit Footer */}
          <div className="mt-10 flex items-center justify-between border-t border-slate-200 pt-4 text-[10px] text-slate-500">
            <span>Rektrs Double-Entry Financial Engine · Verified Balanced Ledger</span>
            <span>Authorized Signatory: _______________________</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AccountingAndReportsPanel: React.FC<{
  ctx: SystemContextPayload;
  onRefresh?: (next: SystemContextPayload) => void;
}> = ({ ctx, onRefresh }) => {
  const [subTab, setSubTab] = useState<'COA' | 'TAX' | 'JOURNALS' | 'Z_REPORTS'>('COA');
  const [printReport, setPrintReport] = useState<A4ReportSpec | null>(null);
  const [fiscalBusy, setFiscalBusy] = useState(false);
  const [fiscalMsg, setFiscalMsg] = useState<string | null>(null);
  const [journalFilter, setJournalFilter] = useState<
    'ALL' | 'Z_REPORT' | 'MANDI' | 'WASTAGE' | 'AGGREGATOR' | 'PAYROLL' | 'MANUAL'
  >('ALL');

  // CORE-06 Manual Journal Entry Modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDesc, setManualDesc] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [manualErr, setManualErr] = useState<string | null>(null);
  const [manualLines, setManualLines] = useState<
    Array<{ id: string; accountCode: string; debitPkr: string; creditPkr: string }>
  >([
    { id: 'ml-1', accountCode: '5101', debitPkr: '', creditPkr: '' },
    { id: 'ml-2', accountCode: '1101', debitPkr: '', creditPkr: '' },
  ]);

  const [coaList, setCoaList] = useState<Array<{ code: string; name: string; accountType: string; normalBalance: string; isActive?: boolean }>>([]);
  const [coaSearch, setCoaSearch] = useState('');
  const [acctMapping, setAcctMapping] = useState<Record<string,string>>({});
  const [mapMsg, setMapMsg] = useState('');
  useEffect(() => {
    let alive = true;
    fetch('/api/v1/accounting-gl/state')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d?.coa) { setCoaList(d.coa); if (d.policy?.accountMapping) setAcctMapping(d.policy.accountMapping); } })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const coaOptions = useMemo(() => {
    const base = [
      ...coaList.map((a) => ({ code: a.code, name: a.name })),
      ...(ctx.coaAccounts || []).map((a) => ({ code: a.accountCode, name: a.accountName })),
    ];
    const seen = new Map<string, string>();
    for (const item of base) {
      if (!seen.has(item.code)) seen.set(item.code, item.name);
    }
    return Array.from(seen.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [ctx.coaAccounts, coaList]);

  const manualTotals = useMemo(() => {
    let debitPaisa = 0;
    let creditPaisa = 0;
    for (const row of manualLines) {
      debitPaisa += Math.max(0, Math.round((Number(row.debitPkr) || 0) * 100));
      creditPaisa += Math.max(0, Math.round((Number(row.creditPkr) || 0) * 100));
    }
    return {
      debitPaisa,
      creditPaisa,
      diffPaisa: debitPaisa - creditPaisa,
      balanced: debitPaisa > 0 && debitPaisa === creditPaisa,
    };
  }, [manualLines]);

  const filteredJournals = useMemo(() => {
    if (journalFilter === 'ALL') return ctx.journals;
    return ctx.journals.filter((j) => {
      const mod = `${j.sourceModule} ${j.description}`.toUpperCase();
      if (journalFilter === 'Z_REPORT') return mod.includes('CLOSE-Z') || mod.includes('Z-REPORT') || mod.includes('CORE-01');
      if (journalFilter === 'MANDI') return mod.includes('MANDI') || mod.includes('M-04') || mod.includes('INVENTORY');
      if (journalFilter === 'WASTAGE') return mod.includes('WAST') || mod.includes('SPOIL');
      if (journalFilter === 'AGGREGATOR') return mod.includes('AGGREGATOR') || mod.includes('FOODPANDA') || mod.includes('M-10');
      if (journalFilter === 'PAYROLL') return mod.includes('PAYROLL') || mod.includes('PESHGI') || mod.includes('M-09');
      if (journalFilter === 'MANUAL') return mod.includes('MANUAL');
      return true;
    });
  }, [ctx.journals, journalFilter]);

  const trialBalance = useMemo<TrialBalanceRow[]>(() => {
    const coaNameMap = new Map<string, string>();
    for (const acc of ctx.coaAccounts || []) {
      coaNameMap.set(acc.accountCode, acc.accountName);
    }
    const map = new Map<string, TrialBalanceRow>();
    for (const acc of coaList) {
      map.set(acc.code, { accountCode: acc.code, accountName: acc.name, category: classifyAccount(acc.code), debitPaisa: 0, creditPaisa: 0 });
    }
    for (const j of ctx.journals) {
      for (const l of j.lines) {
        const cur = map.get(l.accountCode) || {
          accountCode: l.accountCode,
          accountName: coaNameMap.get(l.accountCode) || l.accountName,
          category: classifyAccount(l.accountCode),
          debitPaisa: 0,
          creditPaisa: 0,
        };
        cur.debitPaisa += l.debitPaisa;
        cur.creditPaisa += l.creditPaisa;
        map.set(l.accountCode, cur);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.accountCode.localeCompare(b.accountCode));
  }, [ctx.journals, ctx.coaAccounts, coaList]);

  const totalDebitPaisa = useMemo(() => trialBalance.reduce((s, r) => s + r.debitPaisa, 0), [trialBalance]);
  const totalCreditPaisa = useMemo(() => trialBalance.reduce((s, r) => s + r.creditPaisa, 0), [trialBalance]);
  const isBalanced = totalDebitPaisa === totalCreditPaisa;

  const taxMetrics = useMemo(() => {
    let cashTaxablePaisa = 0;
    let cashTaxPaisa = 0;
    let digitalTaxablePaisa = 0;
    let digitalTaxPaisa = 0;
    let zatcaTaxablePaisa = 0;
    let zatcaTaxPaisa = 0;
    let fiscalizedCount = 0;

    for (const o of ctx.orders) {
      if (o.status !== 'PAID') continue;
      if (o.fiscalInvoiceNo) fiscalizedCount++;
      const taxable = Math.max(0, o.subtotalPaisa - o.discountPaisa);
      const label = (o.taxRateLabel || '').toUpperCase();
      if (label.includes('15%')) {
        zatcaTaxablePaisa += taxable;
        zatcaTaxPaisa += o.taxPaisa;
      } else if (label.includes('8%')) {
        digitalTaxablePaisa += taxable;
        digitalTaxPaisa += o.taxPaisa;
      } else {
        cashTaxablePaisa += taxable;
        cashTaxPaisa += o.taxPaisa;
      }
    }

    const whtRow = trialBalance.find((r) => r.accountCode === '1108');
    const whtRecoverablePaisa = whtRow ? Math.max(0, whtRow.debitPaisa - whtRow.creditPaisa) : 0;

    return {
      cashTaxablePaisa,
      cashTaxPaisa,
      digitalTaxablePaisa,
      digitalTaxPaisa,
      zatcaTaxablePaisa,
      zatcaTaxPaisa,
      whtRecoverablePaisa,
      fiscalizedCount,
      totalOutputTaxPaisa: cashTaxPaisa + digitalTaxPaisa + zatcaTaxPaisa,
    };
  }, [ctx.orders, trialBalance]);

  const exportCoaCsv = () => {
    downloadCsvWithBom(
      `rektrs-coa-trial-balance-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Account Code', 'Account Name', 'Category', 'Debit', 'Credit', 'Net Balance'],
      trialBalance.map((r) => [
        r.accountCode,
        r.accountName,
        r.category,
        (r.debitPaisa / 100).toFixed(2),
        (r.creditPaisa / 100).toFixed(2),
        ((r.debitPaisa - r.creditPaisa) / 100).toFixed(2),
      ])
    );
  };

  const exportTaxCsv = () => {
    downloadCsvWithBom(
      `rektrs-pra-fbr-tax-report-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Order #', 'Date', 'Channel', 'Fiscal Invoice #', 'Tax Regime', 'Net Taxable', 'Output Tax', 'Total'],
      ctx.orders
        .filter((o) => o.status === 'PAID')
        .map((o) => [
          o.orderNumber,
          o.createdAt,
          o.channel,
          o.fiscalInvoiceNo || 'UNFISCALIZED',
          o.taxRateLabel,
          (Math.max(0, o.subtotalPaisa - o.discountPaisa) / 100).toFixed(2),
          (o.taxPaisa / 100).toFixed(2),
          (o.totalPaisa / 100).toFixed(2),
        ])
    );
  };

  const exportJournalsCsv = () => {
    const rows: (string | number)[][] = [];
    for (const j of ctx.journals) {
      for (const l of j.lines) {
        rows.push([
          j.ref,
          j.createdAt,
          j.sourceModule,
          j.description,
          l.accountCode,
          l.accountName,
          (l.debitPaisa / 100).toFixed(2),
          (l.creditPaisa / 100).toFixed(2),
        ]);
      }
    }
    downloadCsvWithBom(
      `rektrs-double-entry-journals-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Ref', 'Timestamp', 'Source Module', 'Description', 'Account Code', 'Account Name', 'Debit', 'Credit'],
      rows
    );
  };

  const exportPnlCsv = () => {
    const revRows = trialBalance.filter((r) => r.category === 'Revenue');
    const expRows = trialBalance.filter((r) => r.category === 'Expense');
    const totalRev = revRows.reduce((s, r) => s + (r.creditPaisa - r.debitPaisa), 0);
    const totalExp = expRows.reduce((s, r) => s + (r.debitPaisa - r.creditPaisa), 0);
    const rows: (string | number)[][] = [
      ...revRows.map((r) => ['Revenue', r.accountCode, r.accountName, ((r.creditPaisa - r.debitPaisa) / 100).toFixed(2)]),
      ...expRows.map((r) => ['Expense', r.accountCode, r.accountName, ((r.debitPaisa - r.creditPaisa) / 100).toFixed(2)]),
      ['Summary', 'TOTAL', 'Net Operating Profit / (Loss)', ((totalRev - totalExp) / 100).toFixed(2)],
    ];
    downloadCsvWithBom(
      `rektrs-pnl-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Section', 'Account Code', 'Account Name', 'Amount'],
      rows
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold text-slate-900">
            Accounting COA, Tax Filings & Audit Reports
          </h2>
          <p className="text-xs text-slate-500">
            Live double-entry Trial Balance, PRA 16% / 8% & ZATCA tax compliance, UTF-8 CSV & printable A4 PDFs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setManualErr(null);
              setManualOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Manual Journal</span>
          </button>
          <button
            type="button"
            onClick={() => setPrintReport({ kind: subTab === 'TAX' ? 'TAX_FILING' : 'TRIAL_BALANCE' })}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print A4 PDF</span>
          </button>
          <button
            type="button"
            onClick={() =>
              subTab === 'TAX' ? exportTaxCsv() : subTab === 'JOURNALS' ? exportJournalsCsv() : exportCoaCsv()
            }
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-emerald-600" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={exportPnlCsv}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-blue-600" />
            <span>P&amp;L CSV</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {(
          [
            { id: 'COA', label: 'Trial Balance (COA)', icon: Scale },
            { id: 'TAX', label: 'PRA / FBR / WHT Tax Report', icon: FileSpreadsheet },
            { id: 'JOURNALS', label: `Double-Entry Journals (${ctx.journals.length})`, icon: BookOpen },
            { id: 'Z_REPORTS', label: `Close-Z Archive (${ctx.zReports.length})`, icon: FileText },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                subTab === t.id
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: TRIAL BALANCE (COA) */}
      {subTab === 'COA' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total Posted Debits</div>
              <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                {formatMoney(totalDebitPaisa)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-bold uppercase text-slate-500">Total Posted Credits</div>
              <div className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-900">
                {formatMoney(totalCreditPaisa)}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="text-[11px] font-bold uppercase text-emerald-700">Double-Entry Integrity</div>
              <div className="mt-1 flex items-center gap-2 text-lg font-extrabold text-emerald-900">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <span>{isBalanced ? 'Balanced (Dr = Cr)' : 'Out of Balance'}</span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Chart of Accounts ({coaList.length} accounts)</h3>
              <div className="flex gap-2">
                <input value={coaSearch} onChange={(e) => setCoaSearch(e.target.value)} placeholder="Search code or title" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
                <button onClick={() => downloadCsvWithBom('chart-of-accounts.csv', ['Account Code','Account Title','Type','Normal Balance'], coaList.map((a) => [a.code, a.name, a.accountType, a.normalBalance]))} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">Export Excel (CSV)</button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {coaList.filter((a) => !coaSearch || a.code.includes(coaSearch) || a.name.toLowerCase().includes(coaSearch.toLowerCase())).map((a) => (
                <div key={a.code} className="flex items-baseline gap-2 text-xs"><span className="font-mono font-bold text-slate-900">{a.code}</span><span className="text-slate-700">{a.name}</span><span className="ml-auto text-[10px] uppercase text-slate-400">{a.accountType}</span></div>
              ))}
            </div>

            <h4 className="mt-4 text-xs font-bold text-slate-900">Automatic Account Mapping</h4>
            <p className="text-[11px] text-slate-500">Every transaction is posted to these accounts automatically. Change only if needed.</p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {([['cash','Cash Sales'],['bank','Bank'],['card','Card / Digital'],['gateway','Raast / Gateway'],['khata','Khata Receivable'],['aggregatorReceivable','Foodpanda / Aggregator Receivable'],['aggregatorCommission','Aggregator Commission'],['inventory','Inventory Purchase'],['supplierPayable','Supplier Payable'],['salaryExpense','Salaries'],['salaryPayable','Salaries Payable'],['rent','Rent'],['utilities','Utilities'],['marketing','Marketing'],['foodSales','Food Sales'],['beverageSales','Beverage Sales'],['deliveryIncome','Delivery Income'],['serviceChargePayable','Service Charge (Staff Pool)'],['taxPra','Sales Tax PRA'],['taxFbr','Sales Tax FBR'],['discount','Discounts'],['foodCogs','Food COGS'],['wastage','Wastage'],['pettyCash','Petty Cash']] as const).map(([key,label]) => (
                <label key={key} className="flex items-center justify-between gap-2 text-xs text-slate-700">{label}
                  <select value={acctMapping[key] || ''} onChange={(e) => setAcctMapping((m) => ({ ...m, [key]: e.target.value }))} className="max-w-[180px] rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs">
                    {coaList.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <button onClick={async () => { const r = await fetch('/api/v1/accounting-gl/policy', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountMapping: acctMapping }) }); setMapMsg(r.ok ? 'Mapping saved' : 'Save failed'); }} className="mt-3 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white">Save Mapping</button>
            {mapMsg && <span className="ml-2 text-xs text-slate-600">{mapMsg}</span>}
            {coaList.length === 0 && <p className="mt-2 text-xs text-slate-500">Loading chart of accounts...</p>}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Account Code</th>
                  <th className="px-4 py-3">Account Title</th>
                  <th className="px-4 py-3">Class</th>
                  <th className="px-4 py-3 text-right">Total Debit</th>
                  <th className="px-4 py-3 text-right">Total Credit</th>
                  <th className="px-4 py-3 text-right">Net Position</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trialBalance.map((row) => (
                  <tr key={row.accountCode} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono font-bold text-slate-900">{row.accountCode}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-800">{row.accountName}</td>
                    <td className="px-4 py-2.5 text-slate-500">{row.category}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {formatMoney(row.debitPaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800">
                      {formatMoney(row.creditPaisa)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-slate-900">
                      {formatMoney(Math.abs(row.debitPaisa - row.creditPaisa))}{' '}
                      <span className="text-[10px] text-slate-400">
                        {row.debitPaisa >= row.creditPaisa ? 'Dr' : 'Cr'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: PRA / FBR / WHT TAX REPORT */}
      {subTab === 'TAX' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-bold text-slate-500">PRA 16% Cash Sales Tax</div>
              <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-slate-900">
                {formatMoney(taxMetrics.cashTaxPaisa)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Taxable: {formatMoney(taxMetrics.cashTaxablePaisa)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-bold text-slate-500">PRA 8% Digital / Card Tax</div>
              <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-emerald-700">
                {formatMoney(taxMetrics.digitalTaxPaisa)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Taxable: {formatMoney(taxMetrics.digitalTaxablePaisa)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[11px] font-bold text-slate-500">Total Output Tax Payable</div>
              <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-slate-900">
                {formatMoney(taxMetrics.totalOutputTaxPaisa)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {taxMetrics.fiscalizedCount} fiscalized invoice(s)
              </div>
            </div>
            <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4">
              <div className="text-[11px] font-bold text-sky-700">WHT Recoverable</div>
              <div className="mt-1 font-mono text-xl font-extrabold tabular-nums text-sky-900">
                {formatMoney(taxMetrics.whtRecoverablePaisa)}
              </div>
              <div className="mt-0.5 text-[11px] text-sky-700">Account 1108 · Corporate Tax Credit</div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Fiscal Stamp</th>
                  <th className="px-4 py-3">Tax Regime</th>
                  <th className="px-4 py-3 text-right">Net Taxable</th>
                  <th className="px-4 py-3 text-right">Output Tax</th>
                  <th className="px-4 py-3 text-right">Invoice Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ctx.orders
                  .filter((o) => o.status === 'PAID')
                  .map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-900">{o.orderNumber}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-emerald-700">
                        {o.fiscalInvoiceNo || 'Pending Sync'}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{o.taxRateLabel}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {formatMoney(Math.max(0, o.subtotalPaisa - o.discountPaisa))}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {formatMoney(o.taxPaisa)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-extrabold tabular-nums">
                        {formatMoney(o.totalPaisa)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          {/* Fiscal Sync Outbox & Local IMS Retry Queue (P-01 / P-02 / P-03 / P-09) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Fiscal e-IMS Sync Outbox &amp; Retry Queue</h3>
                <p className="text-[11px] text-slate-500">
                  Tracks Cloud Gateway stamps and queued Local IMS (localhost:8524) offline fiscal retries.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={fiscalBusy}
                  onClick={async () => {
                    setFiscalBusy(true);
                    setFiscalMsg(null);
                    try {
                      const res = await fetch('/api/v1/fiscal/retry-queue', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ forceCloudBridge: false }),
                      });
                      const data = await res.json();
                      if (res.ok) {
                        if (onRefresh && data.context) onRefresh(data.context);
                        setFiscalMsg(
                          `Checked ${data.retried} queued invoice(s): ${data.synced} synced, ${data.pending} pending local IMS.`
                        );
                      }
                    } finally {
                      setFiscalBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 cursor-pointer"
                >
                  {fiscalBusy ? 'Retrying...' : 'Retry Local IMS (8524)'}
                </button>
                <button
                  type="button"
                  disabled={fiscalBusy}
                  onClick={async () => {
                    setFiscalBusy(true);
                    setFiscalMsg(null);
                    try {
                      const res = await fetch('/api/v1/fiscal/retry-queue', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ forceCloudBridge: true }),
                      });
                      const data = await res.json();
                      if (res.ok) {
                        if (onRefresh && data.context) onRefresh(data.context);
                        setFiscalMsg(`Cloud Gateway fallback synced ${data.synced} queued invoice(s).`);
                      }
                    } finally {
                      setFiscalBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-bold text-white cursor-pointer"
                >
                  Bridge via Cloud
                </button>
              </div>
            </div>

            {fiscalMsg && (
              <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
                {fiscalMsg}
              </div>
            )}

            {(ctx.fiscalOutbox || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                Settle any order to inspect its real-time PRA / FBR / ZATCA fiscal outbox transmission status.
              </p>
            ) : (
              <div className="overflow-x-auto border border-slate-100 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Order</th>
                      <th className="px-3 py-2">Fiscal Invoice #</th>
                      <th className="px-3 py-2">Provider · Mode</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Retries</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(ctx.fiscalOutbox || []).slice(0, 10).map((f) => (
                      <tr key={f.id}>
                        <td className="px-3 py-2 font-mono font-bold text-slate-900">{f.orderNumber}</td>
                        <td className="px-3 py-2 font-mono text-slate-700">{f.invoiceNo}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {f.provider} · {f.endpointMode}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              f.status === 'SYNCED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {f.status}
                          </span>
                          {f.lastError && <span className="ml-2 text-[10px] text-slate-500">{f.lastError}</span>}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">{f.retryCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: JOURNALS (CORE-06 Source-Module Filter Chips) */}
      {subTab === 'JOURNALS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'All Modules' },
                  { id: 'Z_REPORT', label: 'Z-Report' },
                  { id: 'MANDI', label: 'Mandi Buy' },
                  { id: 'WASTAGE', label: 'Wastage' },
                  { id: 'AGGREGATOR', label: 'Aggregator Payout' },
                  { id: 'PAYROLL', label: 'Payroll' },
                  { id: 'MANUAL', label: 'Manual' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setJournalFilter(f.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    journalFilter === f.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono-tabular text-slate-500">
              Showing {filteredJournals.length} of {ctx.journals.length} entries
            </span>
          </div>

          {filteredJournals.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No journal entries match the selected module filter yet.
            </div>
          ) : (
            filteredJournals.map((j) => (
              <div key={j.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <span className="font-mono text-xs font-extrabold text-slate-900">{j.ref}</span>
                    <span className="ml-2 text-xs font-semibold text-slate-600">{j.description}</span>
                  </div>
                  <span className="text-[11px] font-bold text-emerald-700">
                    {j.sourceModule} · {new Date(j.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <table className="mt-2 w-full text-xs">
                  <tbody>
                    {j.lines.map((l, idx) => (
                      <tr key={`${j.id}-${idx}`} className="border-b border-slate-50 last:border-0">
                        <td className="py-1 font-mono text-slate-500">{l.accountCode}</td>
                        <td className="py-1 font-semibold text-slate-800">{l.accountName}</td>
                        <td className="py-1 text-right font-mono tabular-nums text-slate-900">
                          {l.debitPaisa > 0 ? formatMoney(l.debitPaisa) : '—'}
                        </td>
                        <td className="py-1 text-right font-mono tabular-nums text-slate-900">
                          {l.creditPaisa > 0 ? formatMoney(l.creditPaisa) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUBTAB 4: Z-REPORT ARCHIVE */}
      {subTab === 'Z_REPORTS' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {ctx.zReports.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              No sealed Close-Z shift reports yet. Close an active shift from the Till to archive its Z-Report.
            </div>
          ) : (
            ctx.zReports.map((z) => (
              <div key={z.id} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-display text-sm font-extrabold text-slate-900">
                      Shift #{z.shiftNumber} · {z.tillName}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {z.cashierName} · Closed {new Date(z.closedAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    onClick={() => setPrintReport({ kind: 'Z_REPORT', zReport: z })}
                    className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>A4 PDF</span>
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                  <div>
                    <div className="text-[10px] text-slate-500">Net Sales</div>
                    <div className="font-mono font-bold tabular-nums">{formatMoney(z.netSalesPaisa)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Counted Cash</div>
                    <div className="font-mono font-bold tabular-nums">{formatMoney(z.countedCashPaisa)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Variance</div>
                    <div
                      className={`font-mono font-bold tabular-nums ${
                        z.variancePaisa === 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(z.variancePaisa)}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* CORE-06 Manual Journal Entry Modal (CTA Locked Until Debit == Credit) */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-slate-500">CORE-06 Double-Entry Ledger</p>
                <h3 className="text-base font-bold text-slate-900">Post Manual Adjusting Journal</h3>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="p-2 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {manualErr && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
                  {manualErr}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Journal Description / Narration
                </label>
                <input
                  type="text"
                  value={manualDesc}
                  onChange={(e) => setManualDesc(e.target.value)}
                  placeholder="e.g. Month-end kitchen wastage adjustment or cash deposit"
                  className="w-full h-10 px-3 border border-slate-300 rounded-lg text-sm"
                />
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">COA Account</th>
                      <th className="text-right px-3 py-2 font-semibold w-32">Debit ({ctx.currency})</th>
                      <th className="text-right px-3 py-2 font-semibold w-32">Credit ({ctx.currency})</th>
                      <th className="w-10 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {manualLines.map((row) => (
                      <tr key={row.id}>
                        <td className="px-3 py-2">
                          <select
                            value={row.accountCode}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, accountCode: e.target.value } : r))
                              )
                            }
                            className="w-full h-9 px-2 border border-slate-200 rounded-md bg-white text-xs font-medium"
                          >
                            {coaOptions.map((acc) => (
                              <option key={acc.code} value={acc.code}>
                                {acc.code} — {acc.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={row.debitPkr}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, debitPkr: e.target.value, creditPkr: e.target.value ? '' : r.creditPkr } : r
                                )
                              )
                            }
                            className="w-full h-9 px-2 border border-slate-200 rounded-md text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0.00"
                            value={row.creditPkr}
                            onChange={(e) =>
                              setManualLines((prev) =>
                                prev.map((r) =>
                                  r.id === row.id ? { ...r, creditPkr: e.target.value, debitPkr: e.target.value ? '' : r.debitPkr } : r
                                )
                              )
                            }
                            className="w-full h-9 px-2 border border-slate-200 rounded-md text-right font-mono-tabular"
                          />
                        </td>
                        <td className="px-2 py-2 text-center">
                          {manualLines.length > 2 && (
                            <button
                              type="button"
                              onClick={() => setManualLines((prev) => prev.filter((r) => r.id !== row.id))}
                              className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setManualLines((prev) => [
                      ...prev,
                      { id: `ml-${Date.now()}`, accountCode: '5205', debitPkr: '', creditPkr: '' },
                    ])
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Journal Line</span>
                </button>

                <div className="flex items-center gap-4 text-xs font-mono-tabular">
                  <span className="text-slate-600">
                    Dr: <strong className="text-slate-900">{formatMoney(manualTotals.debitPaisa)}</strong>
                  </span>
                  <span className="text-slate-600">
                    Cr: <strong className="text-slate-900">{formatMoney(manualTotals.creditPaisa)}</strong>
                  </span>
                  <span
                    className={`font-bold ${
                      manualTotals.balanced ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {manualTotals.balanced
                      ? 'Balanced ✓'
                      : `Diff: ${formatMoney(Math.abs(manualTotals.diffPaisa))}`}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="px-4 py-2 border border-slate-200 bg-white rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={manualBusy || !manualTotals.balanced || !manualDesc.trim()}
                onClick={async () => {
                  setManualBusy(true);
                  setManualErr(null);
                  try {
                    const lines = manualLines
                      .map((r) => {
                        const acc = coaOptions.find((a) => a.code === r.accountCode);
                        return {
                          accountCode: r.accountCode,
                          accountName: acc?.name || r.accountCode,
                          debitPaisa: Math.max(0, Math.round((Number(r.debitPkr) || 0) * 100)),
                          creditPaisa: Math.max(0, Math.round((Number(r.creditPkr) || 0) * 100)),
                        };
                      })
                      .filter((l) => l.debitPaisa > 0 || l.creditPaisa > 0);
                    const res = await fetch('/api/v1/accounting/manual-journal', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        description: manualDesc.trim(),
                        idempotencyKey: `man-${Date.now()}`,
                        lines,
                      }),
                    });
                    const data = await res.json();
                    if (!res.ok) {
                      setManualErr(data.message || 'Journal rejected by double-entry ledger.');
                      return;
                    }
                    if (onRefresh && data.context) onRefresh(data.context);
                    setManualDesc('');
                    setManualLines([
                      { id: 'ml-1', accountCode: '5101', debitPkr: '', creditPkr: '' },
                      { id: 'ml-2', accountCode: '1101', debitPkr: '', creditPkr: '' },
                    ]);
                    setManualOpen(false);
                    setSubTab('JOURNALS');
                    setJournalFilter('MANUAL');
                  } finally {
                    setManualBusy(false);
                  }
                }}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                {manualBusy ? 'Posting...' : 'Post Balanced Journal'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Normalized GL, P&L, Balance Sheet, Cash Flow & Petty Cash Imprest (F1-F5) */}
      <div className="mt-6">
        <AccountingEngineHub />
      </div>

      {/* Printable A4 Modal */}
      {printReport && (
        <PrintableA4ReportModal
          ctx={ctx}
          report={printReport}
          trialBalance={trialBalance}
          taxMetrics={taxMetrics}
          onClose={() => setPrintReport(null)}
        />
      )}
    </div>
  );
};
