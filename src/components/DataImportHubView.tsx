import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import type { ImportBatchRecord, SystemContextPayload } from '../types/rektrs.ts';

interface TemplateItem {
  key: string;
  sheetName: string;
  title: string;
  prdModule: string;
  upsertKey: string;
  description: string;
  liveRecordCount: number;
  readOnly?: boolean;
  downloadUrls: { sample: string; blank: string; export_live: string };
}

interface FeaturedBundle {
  key: string;
  title: string;
  description: string;
  downloadUrls: { sample: string; blank: string; export_live: string };
}

interface ValidationResult {
  validationToken: string;
  canCommit: boolean;
  sheets: Array<{
    key: string;
    sheetName: string;
    totalRows: number;
    insertCount: number;
    updateCount: number;
    warningCount: number;
    errorCount: number;
  }>;
  errors: Array<{ sheet: string; row: number; column: string; value: string; message: string }>;
  warnings: Array<{ sheet: string; row: number; column: string; value: string; message: string }>;
}

interface DataImportHubViewProps {
  ctx: SystemContextPayload;
  onRefresh: (next: SystemContextPayload) => void;
}

export const DataImportHubView: React.FC<DataImportHubViewProps> = ({ ctx, onRefresh }) => {
  const [featured, setFeatured] = useState<FeaturedBundle[]>([]);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [history, setHistory] = useState<ImportBatchRecord[]>(ctx.importBatches || []);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // 2-step upload & validation state
  const [dragActive, setDragActive] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<'UPSERT' | 'SKIP_EXISTING'>('UPSERT');
  const [postAccountingJournals, setPostAccountingJournals] = useState(true);
  const [confirmCommitOpen, setConfirmCommitOpen] = useState(false);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 6000);
  };

  const loadMetadata = useCallback(async () => {
    try {
      const [tRes, hRes] = await Promise.all([
        fetch('/api/v1/import/templates'),
        fetch('/api/v1/import/history'),
      ]);
      if (tRes.ok) {
        const d = (await tRes.json()) as { featured: FeaturedBundle[]; templates: TemplateItem[] };
        setFeatured(d.featured || []);
        setTemplates(d.templates || []);
      }
      if (hRes.ok) {
        const h = (await hRes.json()) as { batches: ImportBatchRecord[] };
        setHistory(h.batches || []);
      }
    } catch {
      notify('err', 'Failed to load Excel template catalog.');
    }
  }, []);

  useEffect(() => {
    void loadMetadata();
  }, [loadMetadata]);

  const triggerDownload = (url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleValidateFile = async (file: File) => {
    setBusy(true);
    setSelectedFileName(file.name);
    setValidation(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch('/api/v1/import/validate', {
        method: 'POST',
        body: fd,
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'File validation failed.');
        return;
      }
      setValidation(data as ValidationResult);
      if (data.canCommit) {
        notify('ok', `Dry-run passed with 0 errors across ${(data.sheets || []).length} sheet(s). Ready to commit.`);
      } else {
        notify('err', `Found ${(data.errors || []).length} validation error(s). Download the Error Sheet to fix them.`);
      }
    } catch {
      notify('err', 'Could not upload file for validation.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadErrors = async () => {
    if (!validation) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/import/errors-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ validationToken: validation.validationToken, errors: validation.errors }),
      });
      if (!r.ok) {
        notify('err', 'Could not generate error report.');
        return;
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ZillBill_Import_Errors_Report.xlsx';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  };

  const handleCommitImport = async () => {
    if (!validation?.canCommit) return;
    setBusy(true);
    try {
      const r = await fetch('/api/v1/import/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          validationToken: validation.validationToken,
          duplicateStrategy,
          postAccountingJournals,
        }),
      });
      const data = await r.json();
      if (!r.ok) {
        notify('err', data.message || data.error || 'Commit failed.');
        return;
      }
      setConfirmCommitOpen(false);
      setValidation(null);
      setSelectedFileName(null);
      notify(
        'ok',
        `Imported cleanly: +${data.batch?.rowsInserted ?? 0} inserted, ${data.batch?.rowsUpdated ?? 0} updated across ${(data.batch?.sheetsProcessed || []).length} sheet(s).`
      );
      const ctxRes = await fetch('/api/v1/session/context');
      if (ctxRes.ok) onRefresh((await ctxRes.json()) as SystemContextPayload);
      await loadMetadata();
    } finally {
      setBusy(false);
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return templates.filter((t) => !t.readOnly);
    return templates.filter(
      (t) =>
        !t.readOnly &&
        (t.title.toLowerCase().includes(q) ||
          t.sheetName.toLowerCase().includes(q) ||
          t.prdModule.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q))
    );
  }, [templates, search]);

  return (
    <div className="min-h-full bg-[#F8F9FB] p-4 sm:p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[11px] font-bold mb-1.5">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Built-In Excel Template Engine · All 15 PRD Sheets
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
            Excel Import, Live Export &amp; Recipe BOM Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Download styled `.xlsx` templates with live dropdowns &amp; formulas, export your current restaurant data for round-trip bulk editing, and validate before committing.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadMetadata()}
          className="h-11 px-4 rounded-xl bg-white border border-[#E5E7EB] hover:bg-slate-50 text-xs font-bold text-slate-800 inline-flex items-center gap-2 cursor-pointer shrink-0"
        >
          <RefreshCw className="w-4 h-4" /> Refresh Counts
        </button>
      </div>

      {toast && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {toast.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* SECTION A: FEATURED HERO WORKBOOKS */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {featured.map((bundle, idx) => (
          <div
            key={bundle.key}
            className="bg-white rounded-2xl border border-[#E5E7EB] p-5 shadow-xs flex flex-col justify-between gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    idx === 0 ? 'bg-[#4338CA] text-white' : 'bg-[#C8F546] text-slate-950'
                  }`}
                >
                  {idx === 0 ? 'MASTER 15-SHEET WORKBOOK' : 'SMART RECIPES & COSTING'}
                </span>
              </div>
              <h2 className="text-base font-extrabold text-slate-900">{bundle.title}</h2>
              <p className="text-xs text-slate-600 leading-relaxed">{bundle.description}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => triggerDownload(bundle.downloadUrls.sample)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[#4338CA] hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>Download Sample</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(bundle.downloadUrls.blank)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-white border border-[#E5E7EB] hover:bg-slate-50 text-slate-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#4338CA] shrink-0" />
                <span>Clean + Dropdowns</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(bundle.downloadUrls.export_live)}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-[#C8F546] hover:brightness-95 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span>Export Live Data</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* SECTION B: DRAG & DROP UPLOAD + 2-STEP VALIDATION WIZARD */}
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#4338CA]" />
              Step 1 &amp; 2 — Safe Bulk Import Wizard (Dry-Run Preview → Atomic Commit)
            </h2>
            <p className="text-xs text-slate-600">
              Upload any `.xlsx` workbook or `.csv` file (up to 10MB). Zero database changes happen until validation passes 100% and you click Commit.
            </p>
          </div>
          {selectedFileName && (
            <span className="px-3 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-mono font-bold text-slate-700">
              {selectedFileName}
            </span>
          )}
        </div>

        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleValidateFile(f);
          }}
          className={`block rounded-2xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
            dragActive
              ? 'border-[#4338CA] bg-indigo-50/70'
              : 'border-slate-300 bg-[#F8F9FB] hover:border-[#4338CA]'
          }`}
        >
          <Upload className="w-8 h-8 text-[#4338CA] mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-900">
            {busy ? 'Validating workbook across all sheets...' : 'Drag & drop your Zill Bill Excel (.xlsx) or CSV file here'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Or click to browse from your computer · Cross-sheet codes (ING-xxx, SUB-xxx, SKU-xxx) &amp; Trial Balance validated automatically
          </p>
          <input
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleValidateFile(f);
              e.target.value = '';
            }}
          />
        </label>

        {/* Dry-Run Validation Results */}
        {validation && (
          <div className="space-y-4 pt-2 border-t border-slate-200">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {validation.sheets.map((s) => (
                <div key={s.key} className="p-3.5 rounded-xl border border-[#E5E7EB] bg-[#F8F9FB] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 truncate">{s.sheetName}</span>
                    {s.errorCount > 0 ? (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                        {s.errorCount} Err
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        Ready
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-600">
                    <span className="text-emerald-700 font-bold">+{s.insertCount} New</span>
                    <span className="text-indigo-700 font-bold">{s.updateCount} Upd</span>
                    {s.warningCount > 0 && <span className="text-amber-700 font-bold">{s.warningCount} Warn</span>}
                  </div>
                </div>
              ))}
            </div>

            {validation.errors.length > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-rose-900 font-bold text-xs">
                    <XCircle className="w-4 h-4 text-rose-600" />
                    <span>{validation.errors.length} Blocking Error(s) Found — Fix before Commit</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDownloadErrors()}
                    className="h-9 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Error Sheet (.xlsx)
                  </button>
                </div>
                <div className="overflow-x-auto max-h-56 overflow-y-auto bg-white rounded-lg border border-rose-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-rose-50 text-rose-900 font-bold sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Sheet</th>
                        <th className="px-3 py-2">Row #</th>
                        <th className="px-3 py-2">Column</th>
                        <th className="px-3 py-2">Fix Hint</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100">
                      {validation.errors.map((e, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-mono text-[11px]">{e.sheet}</td>
                          <td className="px-3 py-2 font-mono font-bold">{e.row}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{e.column}</td>
                          <td className="px-3 py-2 text-rose-800">{e.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {validation.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <p className="font-bold">Advisory Warnings ({validation.warnings.length}):</p>
                {validation.warnings.slice(0, 5).map((w, idx) => (
                  <p key={idx}>• [{w.sheet} Row {w.row}] {w.message}</p>
                ))}
              </div>
            )}

            {/* Commit Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
                  Duplicate Rule:
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as 'UPSERT' | 'SKIP_EXISTING')}
                    className="rounded-lg border border-slate-300 px-2.5 py-1.5 bg-white text-xs font-bold"
                  >
                    <option value="UPSERT">Upsert (Update Existing + Insert New)</option>
                    <option value="SKIP_EXISTING">Skip Existing Records</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={postAccountingJournals}
                    onChange={(e) => setPostAccountingJournals(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Post Balanced Double-Entry Accounting Journals
                </label>
              </div>
              <button
                type="button"
                disabled={busy || !validation.canCommit}
                onClick={() => setConfirmCommitOpen(true)}
                className="min-h-[44px] px-5 rounded-xl bg-[#4338CA] hover:bg-indigo-800 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                Commit Validated Import
              </button>
            </div>
          </div>
        )}
      </div>

      {/* SECTION A2: INDIVIDUAL MODULE TEMPLATES GRID */}
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#4338CA]" />
            <h2 className="text-base font-extrabold text-slate-900">Individual Module Excel Templates (15 PRD Sheets)</h2>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search recipes, ingredients, khata, staff..."
              className="w-full h-10 pl-9 pr-3 rounded-xl border border-[#E5E7EB] bg-[#F8F9FB] text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredTemplates.map((t) => (
            <div key={t.key} className="p-4 rounded-xl border border-[#E5E7EB] bg-[#F8F9FB]/60 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-[#4338CA] border border-indigo-200">
                    {t.prdModule}
                  </span>
                  <span className="text-[11px] font-mono font-bold tabular-nums text-slate-700 bg-white px-2 py-0.5 rounded border border-slate-200">
                    {t.liveRecordCount} live
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900">{t.title}</h3>
                <p className="text-[11px] text-slate-600 mt-0.5">{t.description}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => triggerDownload(t.downloadUrls.sample)}
                  className="flex-1 h-9 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[11px] font-bold text-slate-800 cursor-pointer"
                >
                  Sample
                </button>
                <button
                  type="button"
                  onClick={() => triggerDownload(t.downloadUrls.blank)}
                  className="flex-1 h-9 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-[11px] font-bold text-[#4338CA] cursor-pointer"
                >
                  Clean
                </button>
                <button
                  type="button"
                  onClick={() => triggerDownload(t.downloadUrls.export_live)}
                  className="flex-1 h-9 rounded-lg bg-slate-900 hover:bg-slate-800 text-[11px] font-bold text-white cursor-pointer"
                >
                  Export Live
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* SECTION C: IMPORT AUDIT HISTORY TABLE */}
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-[#4338CA]" />
          <h2 className="text-base font-extrabold text-slate-900">Import Audit History</h2>
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500">No bulk imports committed yet. Upload a validated Excel workbook above to see its audit trail here.</p>
        ) : (
          <div className="overflow-x-auto border border-[#E5E7EB] rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8F9FB] text-slate-600 font-bold uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">File</th>
                  <th className="px-3 py-2.5">Sheets</th>
                  <th className="px-3 py-2.5 text-right">Inserted / Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((b) => (
                  <tr key={b.id}>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{b.createdAt.slice(0, 16).replace('T', ' ')}</td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{b.actorName} ({b.actorRole})</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{b.fileName}</td>
                    <td className="px-3 py-2.5 text-slate-600">{b.sheetsProcessed.join(', ')}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold tabular-nums">
                      <span className="text-emerald-700">+{b.rowsInserted}</span> / <span className="text-indigo-700">{b.rowsUpdated}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirmation Modal */}
      {confirmCommitOpen && validation && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200">
            <h3 className="text-base font-extrabold text-slate-900">Confirm Atomic Bulk Import</h3>
            <p className="text-xs text-slate-600">
              You are about to commit <strong>{selectedFileName}</strong> ({validation.sheets.length} sheet(s)) using{' '}
              <strong>{duplicateStrategy}</strong> strategy. All monetary values will be stored in exact integer paisa and audited.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCommitOpen(false)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCommitImport()}
                className="h-10 px-4 rounded-xl bg-[#4338CA] text-white text-xs font-extrabold cursor-pointer"
              >
                {busy ? 'Committing...' : 'Yes, Commit Now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
