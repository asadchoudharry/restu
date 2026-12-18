// Print Designer Studio — supports qr-payment, Jameel Noori Nastaleeq, drag-and-drop
import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  MessageSquare,
  Printer,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import {
  BLOCK_PALETTE,
  TEMPLATE_GALLERY,
  buildBlocksFromPreset,
  createDesignerBlock,
  renderCanonicalDocument,
  type CanonicalPrintSnapshot,
  type DesignerBlock,
  type DesignerBlockType,
  type DesignerDocumentType,
  type DesignerFontFamily,
  type PaperWidthMm,
} from '../lib/canonical-print-renderer.ts';

interface SavedDesignerBundle {
  RECEIPT: { paperWidthMm: PaperWidthMm; blocks: DesignerBlock[] };
  KOT: { paperWidthMm: PaperWidthMm; blocks: DesignerBlock[] };
}

function parseSavedBundle(raw: unknown): SavedDesignerBundle {
  const fallback: SavedDesignerBundle = {
    RECEIPT: { paperWidthMm: 80, blocks: buildBlocksFromPreset('tpl-classic-itemized') },
    KOT: { paperWidthMm: 80, blocks: buildBlocksFromPreset('tpl-kot-standard') },
  };
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.RECEIPT && parsed.KOT) {
      return {
        RECEIPT: {
          paperWidthMm: [58, 72, 80].includes(parsed.RECEIPT.paperWidthMm) ? parsed.RECEIPT.paperWidthMm : 80,
          blocks: Array.isArray(parsed.RECEIPT.blocks) && parsed.RECEIPT.blocks.length ? parsed.RECEIPT.blocks : fallback.RECEIPT.blocks,
        },
        KOT: {
          paperWidthMm: [58, 72, 80].includes(parsed.KOT.paperWidthMm) ? parsed.KOT.paperWidthMm : 80,
          blocks: Array.isArray(parsed.KOT.blocks) && parsed.KOT.blocks.length ? parsed.KOT.blocks : fallback.KOT.blocks,
        },
      };
    }
    if (Array.isArray(parsed) && parsed.length > 0) {
      return {
        ...fallback,
        RECEIPT: {
          paperWidthMm: 80,
          blocks: parsed.map((b: Partial<DesignerBlock>, i: number) => ({
            ...createDesignerBlock((b.type || 'text') as DesignerBlockType, i),
            ...b,
            visible: b.visible !== false,
            fontFamily: b.fontFamily || (b.type === 'urdu' ? 'JAMEEL_NASTALEEQ' : 'THERMAL_MONO'),
          })),
        },
      };
    }
  } catch {
    // keep fallback
  }
  return fallback;
}

const FONT_LABELS: Record<DesignerFontFamily, string> = {
  THERMAL_MONO: 'Thermal Monospace',
  CLEAN_SANS: 'Clean Sans-Serif',
  JAMEEL_NASTALEEQ: 'Jameel Noori Nastaleeq (Urdu)',
};

const FONT_CSS: Record<DesignerFontFamily, string> = {
  THERMAL_MONO: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  CLEAN_SANS: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
  JAMEEL_NASTALEEQ: "'Jameel Noori Nastaleeq', 'Noto Nastaliq Urdu', serif",
};

export const PrintDesignerStudio: React.FC<{
  ctx: SystemContextPayload;
  onRefresh: (c: SystemContextPayload) => void;
  notify: (m: string) => void;
}> = ({ ctx, onRefresh, notify }) => {
  const initialBundle = useMemo(() => parseSavedBundle((ctx.businessProfile as Record<string, unknown> | undefined)?.printDesigner), [ctx.businessProfile]);
  const [doc, setDoc] = useState<DesignerDocumentType>('RECEIPT');
  const [bundle, setBundle] = useState<SavedDesignerBundle>(initialBundle);
  const [undoStack, setUndoStack] = useState<SavedDesignerBundle[]>([]);
  const [redoStack, setRedoStack] = useState<SavedDesignerBundle[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'THERMAL' | 'WHATSAPP'>('THERMAL');
  const [saving, setSaving] = useState(false);

  const currentDoc = bundle[doc];
  const blocks = currentDoc.blocks;
  const selectedBlock = blocks.find((b) => b.id === selectedId) || null;

  const commitBlocks = (nextBlocks: DesignerBlock[], nextPaper?: PaperWidthMm) => {
    setUndoStack((prev) => [...prev.slice(-19), bundle]);
    setRedoStack([]);
    setBundle((prev) => ({
      ...prev,
      [doc]: {
        paperWidthMm: nextPaper ?? prev[doc].paperWidthMm,
        blocks: nextBlocks,
      },
    }));
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, bundle]);
    setUndoStack((u) => u.slice(0, -1));
    setBundle(previous);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, bundle]);
    setRedoStack((r) => r.slice(0, -1));
    setBundle(next);
  };

  const moveBlock = (fromId: string, toId: string) => {
    const arr = [...blocks];
    const fromIdx = arr.findIndex((b) => b.id === fromId);
    const toIdx = arr.findIndex((b) => b.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = arr.splice(fromIdx, 1);
    arr.splice(toIdx, 0, moved);
    commitBlocks(arr);
  };

  const nudgeBlock = (id: string, delta: -1 | 1) => {
    const idx = blocks.findIndex((b) => b.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= blocks.length) return;
    const arr = [...blocks];
    const [moved] = arr.splice(idx, 1);
    arr.splice(target, 0, moved);
    commitBlocks(arr);
  };

  const patchSelected = (patch: Partial<DesignerBlock>) => {
    if (!selectedId) return;
    commitBlocks(blocks.map((b) => (b.id === selectedId ? { ...b, ...patch } : b)));
  };

  // Build real-shape preview snapshot from live business profile & latest order (or clean fixture when empty)
  const previewSnapshot: CanonicalPrintSnapshot = useMemo(() => {
    const bp = (ctx.businessProfile || {}) as Record<string, unknown>;
    const latestOrder = ctx.orders?.[0];
    const taxConfigured = Boolean((ctx.taxConfig?.cashTaxBps || 0) > 0 || (ctx.taxConfig?.digitalTaxBps || 0) > 0);
    const subtotalPaisa = latestOrder?.subtotalPaisa ?? 100000;
    const discountPaisa = latestOrder?.discountPaisa ?? 10000;
    const serviceChargePaisa = latestOrder?.serviceChargePaisa ?? 9000;
    const taxPaisa = taxConfigured ? (latestOrder?.taxPaisa ?? 0) : 0;
    const totalPaisa = latestOrder?.totalPaisa ?? (subtotalPaisa - discountPaisa + serviceChargePaisa + taxPaisa);

    return {
      documentType: doc,
      orderNumber: latestOrder?.orderNumber || 'PREVIEW-1001',
      channel: latestOrder?.channel || 'DINE_IN',
      createdAt: latestOrder?.createdAt || new Date().toISOString(),
      tableName: latestOrder?.tableName || 'T-04',
      floorSectionName: 'Main Dining Hall',
      waiterOrCashier: ctx.user?.name || 'Cashier',
      customerName: latestOrder?.customerName,
      businessName: String(bp.businessName || ctx.branchName || 'Restaurant'),
      address: typeof bp.address === 'string' ? bp.address : undefined,
      phone: typeof bp.phone === 'string' ? bp.phone : undefined,
      logoDataUrl: typeof bp.logoDataUrl === 'string' ? bp.logoDataUrl : undefined,
      logoWidthPx: 400,
      logoHeightPx: 200,
      taxConfigured,
      taxRateLabel: ctx.taxConfig?.appliedRuleName || ctx.taxConfig?.taxAuthority || 'GST',
      fiscalProvider: latestOrder?.fiscalProvider,
      fiscalInvoiceNo: latestOrder?.fiscalInvoiceNo,
      subtotalPaisa,
      discountPaisa,
      serviceChargePaisa,
      taxPaisa,
      totalPaisa,
      tenders: latestOrder?.tenders?.length ? latestOrder.tenders : [{ method: 'Cash', amountPaisa: totalPaisa }],
      changeDuePaisa: latestOrder?.changeDuePaisa ?? 0,
      items:
        latestOrder?.items?.length
          ? latestOrder.items.map((it) => ({
              itemId: it.itemId,
              lineId: it.lineId,
              name: it.name,
              urduName: it.urduName,
              qty: it.qty,
              unitPricePaisa: it.unitPricePaisa,
              courseNo: it.courseNo || 1,
              station: it.station,
              modifiers: it.modifiers,
              note: it.note,
            }))
          : [
              { name: 'Chicken Malai Boti', urduName: 'چکن ملائی بوٹی', qty: 1, unitPricePaisa: 65000, courseNo: 1, station: 'BBQ' },
              { name: 'Garlic Naan', urduName: 'گارلک نان', qty: 2, unitPricePaisa: 17500, courseNo: 1, station: 'Tandoor' },
            ],
      qrReviewUrl: typeof bp.googleReviewUrl === 'string' ? bp.googleReviewUrl : undefined,
      qrMenuUrl: typeof bp.menuUrl === 'string' ? bp.menuUrl : undefined,
      qrWifiSsid: typeof bp.wifiQrText === 'string' ? bp.wifiQrText : undefined,
      qrWifiPassword: undefined,
      qrPaymentRaastId: typeof bp.paymentQrText === 'string' ? bp.paymentQrText : undefined,
      thankYouText: typeof bp.receiptFooter === 'string' ? bp.receiptFooter : 'Thank you for dining with us!',
    };
  }, [ctx, doc]);

  const canonical = useMemo(
    () =>
      renderCanonicalDocument({
        blocks,
        snapshot: previewSnapshot,
        paperWidthMm: currentDoc.paperWidthMm,
        templateRevision: 1,
      }),
    [blocks, previewSnapshot, currentDoc.paperWidthMm]
  );

  const handleSaveAndPublish = async () => {
    setSaving(true);
    try {
      // 1. Save draft & publish immutable revision in Phase 04 durable template store
      const saveTplRes = await fetch('/api/v1/print/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentType: doc,
          name: `${doc === 'KOT' ? 'Kitchen KOT' : 'Paid Receipt'} Design`,
          paperWidthMm: currentDoc.paperWidthMm,
          blocks,
        }),
      });
      const saveTplData = await saveTplRes.json().catch(() => ({}));
      if (!saveTplRes.ok) {
        notify(saveTplData.message || 'Owner or Manager sign-in is required to save print designs.');
        return;
      }

      if (saveTplData.template?.id) {
        await fetch(`/api/v1/print/templates/${encodeURIComponent(saveTplData.template.id)}/publish`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ publishNote: 'Published from Print Designer Studio' }),
        });
      }

      // 2. Sync published bundle to business profile so live thermal & WhatsApp renderers print it immediately
      const res = await fetch('/api/v1/business/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(ctx.businessProfile || {}),
          printDesigner: JSON.stringify(bundle),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(d.message || 'Saved template revision, but business profile sync requires admin sign-in.');
        return;
      }
      if (d.context) onRefresh(d.context);
      notify('Print design saved and published — thermal prints and WhatsApp bills now use this layout.');
    } catch {
      notify('Could not save print design — server unreachable.');
    } finally {
      setSaving(false);
    }
  };

  const templatesForDoc = TEMPLATE_GALLERY.filter((t) => t.documentType === doc);
  const paletteForDoc = BLOCK_PALETTE.filter((p) => p.allowedDocs.includes(doc));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-black text-slate-900">Print Designer Studio</h2>
          <p className="text-xs text-slate-500">
            Drag and drop blocks, pick a template, set font family and size per block. The live preview uses the same canonical layout as thermal printing and WhatsApp bills.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 inline-flex items-center gap-1"
          >
            <Undo2 className="w-3.5 h-3.5" /> Undo
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 inline-flex items-center gap-1"
          >
            <Redo2 className="w-3.5 h-3.5" /> Redo
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAndPublish()}
            disabled={saving}
            className="h-10 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving & Publishing...' : 'Save & Publish Design'}
          </button>
        </div>
      </div>

      {/* Document Type & Paper Width Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          {(['RECEIPT', 'KOT'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setDoc(d);
                setSelectedId(null);
              }}
              className={`h-9 px-4 rounded-lg text-xs font-black ${
                doc === d ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
              }`}
            >
              {d === 'RECEIPT' ? 'Paid Receipt (receipt printer)' : 'Kitchen KOT (kitchen printer)'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-bold text-slate-600">Paper Width:</span>
          {([80, 72, 58] as PaperWidthMm[]).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => commitBlocks(blocks, w)}
              className={`h-8 px-2.5 rounded-md font-bold ${
                currentDoc.paperWidthMm === w ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
              }`}
            >
              {w}mm
            </button>
          ))}
        </div>
      </div>

      {/* Select Template Gallery */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
        <p className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-2">
          Select Template ({doc === 'KOT' ? 'Kitchen KOT Templates' : 'Receipt Templates'})
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {templatesForDoc.map((tpl) => (
            <div key={tpl.id} className="border border-slate-200 rounded-xl p-2.5 flex flex-col justify-between gap-2 bg-slate-50/50">
              <div>
                <div className="text-xs font-bold text-slate-900">{tpl.name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">{tpl.description}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  commitBlocks(buildBlocksFromPreset(tpl.id), tpl.paperWidthMm);
                  setSelectedId(null);
                  notify(`Loaded template "${tpl.name}". Click Save & Publish Design to apply.`);
                }}
                className="h-8 px-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 text-[11px] font-bold inline-flex items-center justify-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Use This Template
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Main 3-Column Designer Workspace */}
      <div className="grid lg:grid-cols-[230px_1fr_270px] gap-4 items-start">
        {/* Left: Block Palette */}
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1">
          <p className="text-[11px] font-black uppercase tracking-wider text-slate-400 mb-2">
            Elements (Drag or Click)
          </p>
          {paletteForDoc.map((item) => (
            <button
              key={item.type}
              type="button"
              draggable
              onDragStart={() => setDragId(`new:${item.type}`)}
              onClick={() => commitBlocks([...blocks, createDesignerBlock(item.type, blocks.length)])}
              className="block w-full text-left px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-grab"
            >
              + {item.label}
            </button>
          ))}
        </div>

        {/* Center: Canonical Live Preview (Thermal & WhatsApp Parity) */}
        <div
          className="bg-slate-100 border border-slate-200 rounded-2xl p-4 space-y-3"
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            if (dragId?.startsWith('new:')) {
              const type = dragId.slice(4) as DesignerBlockType;
              commitBlocks([...blocks, createDesignerBlock(type, blocks.length)]);
            }
            setDragId(null);
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewMode('THERMAL')}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                  previewMode === 'THERMAL' ? 'bg-slate-900 text-white' : 'bg-white border border-slate-300 text-slate-700'
                }`}
              >
                <Printer className="w-3.5 h-3.5" /> Thermal Preview ({currentDoc.paperWidthMm}mm)
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('WHATSAPP')}
                className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                  previewMode === 'WHATSAPP' ? 'bg-emerald-700 text-white' : 'bg-white border border-slate-300 text-slate-700'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" /> WhatsApp Bill Preview
              </button>
            </div>
            {canonical.ok && (
              <span className="text-[11px] font-mono text-slate-500">
                Hash: {canonical.snapshotHash}
              </span>
            )}
          </div>

          {!canonical.ok ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 font-semibold">
              {canonical.message}
            </div>
          ) : previewMode === 'WHATSAPP' ? (
            <div className="mx-auto max-w-[360px] bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
              <pre className="text-xs font-mono text-slate-900 whitespace-pre-wrap leading-relaxed">
                {canonical.whatsappText}
              </pre>
              <p className="text-[10px] text-emerald-900/80 border-t border-emerald-200 pt-2">
                {canonical.whatsappParityNotice}
              </p>
            </div>
          ) : (
            <div
              className="mx-auto bg-white shadow-sm border border-slate-200 p-4 space-y-1"
              style={{ width: currentDoc.paperWidthMm === 58 ? 260 : 330 }}
            >
              {blocks.map((b) => {
                const rendered = canonical.renderedBlocks.find((rb) => rb.blockId === b.id);
                const isSelected = selectedId === b.id;
                return (
                  <div
                    key={b.id}
                    draggable
                    onDragStart={() => setDragId(b.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      if (dragId && !dragId.startsWith('new:')) moveBlock(dragId, b.id);
                      setDragId(null);
                    }}
                    onClick={() => setSelectedId(b.id)}
                    className={`px-2 py-1 rounded cursor-grab transition ${
                      isSelected ? 'outline outline-2 outline-emerald-500 bg-emerald-50/40' : 'hover:bg-slate-50'
                    }`}
                    style={{
                      textAlign: b.align,
                      fontFamily: FONT_CSS[b.fontFamily],
                      fontSize: `${b.size}px`,
                      fontWeight: b.bold ? 700 : 400,
                    }}
                  >
                    {b.type === 'logo' && previewSnapshot.logoDataUrl ? (
                      <img
                        src={previewSnapshot.logoDataUrl}
                        alt="Business Logo"
                        className="mx-auto object-contain"
                        style={{
                          maxWidth: rendered?.logoBox?.renderedWidth ?? 200,
                          maxHeight: rendered?.logoBox?.renderedHeight ?? 100,
                        }}
                      />
                    ) : rendered && rendered.lines.length > 0 ? (
                      <div className="whitespace-pre-wrap leading-snug">
                        {rendered.lines.map((ln, idx) => {
                          const isUrdu = /[\u0600-\u06FF]/.test(ln);
                          return (
                            <div
                              key={idx}
                              dir={isUrdu ? 'rtl' : 'ltr'}
                              style={
                                isUrdu
                                  ? { fontFamily: FONT_CSS.JAMEEL_NASTALEEQ, fontSize: '15px', fontWeight: 700 }
                                  : undefined
                              }
                            >
                              {ln}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400 italic">
                        [{b.label} — hidden when not configured]
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-center text-[11px] text-slate-500 flex items-center justify-center gap-1">
            <Eye className="w-3.5 h-3.5" />
            Fiscal QR and tax lines appear only when tax is configured and tax &gt; 0.
          </p>
        </div>

        {/* Right: Block Properties Inspector */}
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-3">
          <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">
            Block Properties
          </p>
          {!selectedBlock ? (
            <p className="text-xs text-slate-400">
              Select a block on the canvas to adjust font family, font size, alignment, or order.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="text-xs font-black text-slate-900">
                {selectedBlock.label}
                {selectedBlock.locked ? ' (Required)' : ''}
              </div>

              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => nudgeBlock(selectedBlock.id, -1)}
                  className="flex-1 h-8 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1"
                >
                  <ArrowUp className="w-3.5 h-3.5" /> Move Up
                </button>
                <button
                  type="button"
                  onClick={() => nudgeBlock(selectedBlock.id, 1)}
                  className="flex-1 h-8 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center justify-center gap-1"
                >
                  <ArrowDown className="w-3.5 h-3.5" /> Move Down
                </button>
              </div>

              <label className="block text-xs font-bold text-slate-700">
                Font Family
                <select
                  value={selectedBlock.fontFamily}
                  onChange={(e) => patchSelected({ fontFamily: e.target.value as DesignerFontFamily })}
                  className="mt-1 w-full h-9 px-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                >
                  {(Object.keys(FONT_LABELS) as DesignerFontFamily[]).map((ff) => (
                    <option key={ff} value={ff}>
                      {FONT_LABELS[ff]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-bold text-slate-700">
                Font Size: {selectedBlock.size}pt
                <input
                  type="range"
                  min={8}
                  max={32}
                  value={selectedBlock.size}
                  onChange={(e) => patchSelected({ size: Number(e.target.value) })}
                  className="w-full mt-1"
                />
              </label>

              <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={selectedBlock.bold}
                  onChange={(e) => patchSelected({ bold: e.target.checked })}
                />
                Bold Text
              </label>

              <div className="flex gap-1">
                {(['left', 'center', 'right'] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => patchSelected({ align: a })}
                    className={`flex-1 h-8 rounded-lg text-xs font-bold capitalize ${
                      selectedBlock.align === a ? 'bg-slate-900 text-white' : 'border border-slate-300 text-slate-700'
                    }`}
                  >
                    {a}
                  </button>
                ))}
              </div>

              {['thanks', 'terms', 'coupon', 'text'].includes(selectedBlock.type) && (
                <label className="block text-xs font-bold text-slate-700">
                  Custom Text
                  <textarea
                    rows={3}
                    value={selectedBlock.customText || ''}
                    onChange={(e) => patchSelected({ customText: e.target.value })}
                    placeholder="Enter text for this block..."
                    className="mt-1 w-full p-2 rounded-lg border border-slate-300 text-xs font-normal"
                  />
                </label>
              )}

              {!selectedBlock.locked && (
                <button
                  type="button"
                  onClick={() => {
                    commitBlocks(blocks.filter((b) => b.id !== selectedBlock.id));
                    setSelectedId(null);
                  }}
                  className="w-full h-9 border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove Block
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  commitBlocks(buildBlocksFromPreset(doc === 'KOT' ? 'tpl-kot-standard' : 'tpl-classic-itemized'), 80);
                  setSelectedId(null);
                }}
                className="w-full h-8 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset to Default Layout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
