/**
 * Phase 04 — Print Designer Studio Backend Engine (Durable Tenant Store)
 *
 * - Persists templates, immutable published revisions, and sanitized logo assets via DurableTenantStore
 *   (PostgreSQL tenant_module_states with FORCE RLS when DATABASE_URL is configured; atomic disk fallback otherwise).
 * - Never loses state across restarts.
 * - Enforces schema validation, KOT payment-block prohibition, tax-zero rule, and Phase 02 locked routing on test print.
 */

import crypto from 'node:crypto';
import {
  TEMPLATE_GALLERY,
  buildBlocksFromPreset,
  encodeCanonicalEscPosBytes,
  renderCanonicalDocument,
  validateDesignerBlocks,
  type CanonicalPrintSnapshot,
  type CanonicalRenderResult,
  type DesignerBlock,
  type DesignerDocumentType,
  type PaperWidthMm,
} from '../../src/lib/canonical-print-renderer.ts';
import { DurableTenantStore } from './durable-module-store.ts';
import { enqueueDurablePrintJob, getTenantPrinterCoreState } from './printer-core-engine.ts';

export interface PrintTemplateRevisionRecord {
  id: string;
  templateId: string;
  revisionNumber: number;
  paperWidthMm: PaperWidthMm;
  blocks: DesignerBlock[];
  schemaHash: string;
  publishedBy: string;
  publishNote?: string;
  publishedAt: string;
}

export interface PrintTemplateRecord {
  id: string;
  tenantId: string;
  branchId: string;
  documentType: DesignerDocumentType;
  name: string;
  paperWidthMm: PaperWidthMm;
  draftBlocks: DesignerBlock[];
  activeRevisionId: string | null;
  revisions: PrintTemplateRevisionRecord[];
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrintAssetRecord {
  id: string;
  tenantId: string;
  assetHash: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  widthPx: number;
  heightPx: number;
  dataUrl: string;
  uploadedBy: string;
  createdAt: string;
}

export interface TenantPrintDesignerState {
  templates: PrintTemplateRecord[];
  assets: PrintAssetRecord[];
}

const designerStore = new DurableTenantStore<TenantPrintDesignerState>('print_designer_state', 500, 1);

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function defaultStateForTenant(tenantId: string, branchId: string): TenantPrintDesignerState {
  const now = new Date().toISOString();
  const receiptBlocks = buildBlocksFromPreset('tpl-classic-itemized');
  const kotBlocks = buildBlocksFromPreset('tpl-kot-standard');

  const receiptRev: PrintTemplateRevisionRecord = {
    id: `rev-receipt-1`,
    templateId: `tpl-receipt-${branchId}`,
    revisionNumber: 1,
    paperWidthMm: 80,
    blocks: receiptBlocks,
    schemaHash: sha256(JSON.stringify(receiptBlocks)),
    publishedBy: 'System Baseline',
    publishNote: 'Migrated version 1 receipt template',
    publishedAt: now,
  };
  const kotRev: PrintTemplateRevisionRecord = {
    id: `rev-kot-1`,
    templateId: `tpl-kot-${branchId}`,
    revisionNumber: 1,
    paperWidthMm: 80,
    blocks: kotBlocks,
    schemaHash: sha256(JSON.stringify(kotBlocks)),
    publishedBy: 'System Baseline',
    publishNote: 'Migrated version 1 KOT template',
    publishedAt: now,
  };

  return {
    templates: [
      {
        id: receiptRev.templateId,
        tenantId,
        branchId,
        documentType: 'RECEIPT',
        name: 'Classic Itemized',
        paperWidthMm: 80,
        draftBlocks: receiptBlocks,
        activeRevisionId: receiptRev.id,
        revisions: [receiptRev],
        updatedBy: 'System Baseline',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: kotRev.templateId,
        tenantId,
        branchId,
        documentType: 'KOT',
        name: 'KOT — Standard Kitchen',
        paperWidthMm: 80,
        draftBlocks: kotBlocks,
        activeRevisionId: kotRev.id,
        revisions: [kotRev],
        updatedBy: 'System Baseline',
        createdAt: now,
        updatedAt: now,
      },
    ],
    assets: [],
  };
}

export function getTenantPrintDesignerState(tenantId: string, branchId = 'branch-main'): TenantPrintDesignerState {
  let state = designerStore.get(tenantId);
  if (!state) {
    state = defaultStateForTenant(tenantId, branchId);
    designerStore.set(tenantId, state);
  }
  return state;
}

export async function persistPrintDesignerState(tenantId: string, state: TenantPrintDesignerState): Promise<void> {
  await designerStore.setAndAwait(tenantId, state);
}

export function resetTenantPrintDesignerStateForTest(tenantId: string): void {
  designerStore.delete(tenantId);
}

export function getPrintCapabilities() {
  return {
    supportedPaperWidthsMm: [58, 72, 80] as PaperWidthMm[],
    supportedFonts: [
      { id: 'THERMAL_MONO', label: 'Thermal Monospace (Native ESC/POS)', urduRasterRequired: false },
      { id: 'CLEAN_SANS', label: 'Clean Sans-Serif', urduRasterRequired: false },
      {
        id: 'JAMEEL_NASTALEEQ',
        label: 'Jameel Noori Nastaleeq (with Noto Nastaliq Urdu fallback)',
        urduRasterRequired: true,
        licensingNote: 'Uses locally installed licensed Jameel Noori Nastaleeq on Windows PC or Noto Nastaliq Urdu fallback; never bundles unlicensed font files.',
      },
    ],
    fontSizeRangePt: { min: 8, max: 32 },
    routingPolicy: {
      receiptTransport: 'USB_COM',
      kotTransport: 'BLUETOOTH_JP80M_A6CF',
      crossFallbackAllowed: false,
      fiscalQrRule: 'Rendered ONLY when tax is configured AND taxPaisa > 0 AND fiscal fields exist.',
    },
    templateGallery: TEMPLATE_GALLERY,
  };
}

export async function saveDraftTemplate(params: {
  tenantId: string;
  branchId: string;
  templateId?: string;
  documentType: DesignerDocumentType;
  name: string;
  paperWidthMm: PaperWidthMm;
  blocks: DesignerBlock[];
  actorName: string;
}): Promise<{ ok: true; template: PrintTemplateRecord } | { ok: false; status: number; error: string; message: string }> {
  const valid = validateDesignerBlocks(params.documentType, params.blocks);
  if (!valid.ok) {
    return { ok: false, status: 400, error: valid.error, message: valid.message };
  }
  if (![58, 72, 80].includes(params.paperWidthMm)) {
    return { ok: false, status: 400, error: 'INVALID_PAPER_WIDTH', message: 'Paper width must be 58, 72, or 80 mm.' };
  }

  const state = getTenantPrintDesignerState(params.tenantId, params.branchId);
  const now = new Date().toISOString();
  let tpl = params.templateId
    ? state.templates.find((t) => t.id === params.templateId && t.branchId === params.branchId)
    : state.templates.find((t) => t.documentType === params.documentType && t.branchId === params.branchId);

  if (tpl) {
    tpl.name = params.name.trim() || tpl.name;
    tpl.paperWidthMm = params.paperWidthMm;
    tpl.draftBlocks = params.blocks;
    tpl.updatedBy = params.actorName;
    tpl.updatedAt = now;
  } else {
    tpl = {
      id: params.templateId || `tpl-${params.documentType.toLowerCase()}-${Date.now()}`,
      tenantId: params.tenantId,
      branchId: params.branchId,
      documentType: params.documentType,
      name: params.name.trim() || `${params.documentType} Template`,
      paperWidthMm: params.paperWidthMm,
      draftBlocks: params.blocks,
      activeRevisionId: null,
      revisions: [],
      updatedBy: params.actorName,
      createdAt: now,
      updatedAt: now,
    };
    state.templates.push(tpl);
  }

  await persistPrintDesignerState(params.tenantId, state);
  return { ok: true, template: tpl };
}

export async function publishTemplateRevision(params: {
  tenantId: string;
  branchId: string;
  templateId: string;
  actorName: string;
  publishNote?: string;
}): Promise<{ ok: true; template: PrintTemplateRecord; revision: PrintTemplateRevisionRecord } | { ok: false; status: number; error: string; message: string }> {
  const state = getTenantPrintDesignerState(params.tenantId, params.branchId);
  const tpl = state.templates.find((t) => t.id === params.templateId && t.branchId === params.branchId);
  if (!tpl) {
    return { ok: false, status: 404, error: 'TEMPLATE_NOT_FOUND', message: 'Template not found in this branch.' };
  }
  const valid = validateDesignerBlocks(tpl.documentType, tpl.draftBlocks);
  if (!valid.ok) {
    return { ok: false, status: 400, error: valid.error, message: valid.message };
  }

  const nextRevNo = tpl.revisions.reduce((m, r) => Math.max(m, r.revisionNumber), 0) + 1;
  const clonedBlocks: DesignerBlock[] = JSON.parse(JSON.stringify(tpl.draftBlocks));
  const rev: PrintTemplateRevisionRecord = {
    id: `rev-${tpl.id}-${nextRevNo}`,
    templateId: tpl.id,
    revisionNumber: nextRevNo,
    paperWidthMm: tpl.paperWidthMm,
    blocks: clonedBlocks,
    schemaHash: sha256(JSON.stringify({ paperWidthMm: tpl.paperWidthMm, blocks: clonedBlocks })),
    publishedBy: params.actorName,
    publishNote: params.publishNote?.trim() || `Published revision ${nextRevNo}`,
    publishedAt: new Date().toISOString(),
  };

  tpl.revisions.unshift(rev);
  tpl.activeRevisionId = rev.id;
  tpl.updatedBy = params.actorName;
  tpl.updatedAt = rev.publishedAt;

  await persistPrintDesignerState(params.tenantId, state);
  return { ok: true, template: tpl, revision: rev };
}

export async function rollbackTemplateRevision(params: {
  tenantId: string;
  branchId: string;
  templateId: string;
  revisionId: string;
  actorName: string;
}): Promise<{ ok: true; template: PrintTemplateRecord; activeRevision: PrintTemplateRevisionRecord } | { ok: false; status: number; error: string; message: string }> {
  const state = getTenantPrintDesignerState(params.tenantId, params.branchId);
  const tpl = state.templates.find((t) => t.id === params.templateId && t.branchId === params.branchId);
  if (!tpl) {
    return { ok: false, status: 404, error: 'TEMPLATE_NOT_FOUND', message: 'Template not found in this branch.' };
  }
  const targetRev = tpl.revisions.find((r) => r.id === params.revisionId);
  if (!targetRev) {
    return { ok: false, status: 404, error: 'REVISION_NOT_FOUND', message: 'Target revision not found for this template.' };
  }

  tpl.activeRevisionId = targetRev.id;
  tpl.paperWidthMm = targetRev.paperWidthMm;
  tpl.draftBlocks = JSON.parse(JSON.stringify(targetRev.blocks));
  tpl.updatedBy = params.actorName;
  tpl.updatedAt = new Date().toISOString();

  await persistPrintDesignerState(params.tenantId, state);
  return { ok: true, template: tpl, activeRevision: targetRev };
}

export function previewTemplateCanonical(params: {
  tenantId: string;
  branchId: string;
  templateId: string;
  useDraft?: boolean;
  snapshot: CanonicalPrintSnapshot;
}): CanonicalRenderResult {
  const state = getTenantPrintDesignerState(params.tenantId, params.branchId);
  const tpl = state.templates.find((t) => t.id === params.templateId && t.branchId === params.branchId);
  if (!tpl) {
    return { ok: false, error: 'TEMPLATE_NOT_FOUND', message: 'Template not found in this branch.' };
  }
  const activeRev = tpl.revisions.find((r) => r.id === tpl.activeRevisionId);
  const blocks = params.useDraft ? tpl.draftBlocks : (activeRev?.blocks || tpl.draftBlocks);
  const revNo = params.useDraft ? (activeRev?.revisionNumber ?? 0) : (activeRev?.revisionNumber ?? 1);

  return renderCanonicalDocument({
    blocks,
    snapshot: { ...params.snapshot, documentType: tpl.documentType },
    paperWidthMm: tpl.paperWidthMm,
    templateRevision: revNo,
  });
}

export function enqueueTemplateTestPrint(params: {
  tenantId: string;
  branchId: string;
  templateId: string;
  snapshot: CanonicalPrintSnapshot;
}): { ok: true; jobId: string; allowedTransport: string; snapshotHash: string } | { ok: false; status: number; error: string; message: string } {
  const rendered = previewTemplateCanonical({
    tenantId: params.tenantId,
    branchId: params.branchId,
    templateId: params.templateId,
    useDraft: false,
    snapshot: params.snapshot,
  });
  if (!rendered.ok) {
    return { ok: false, status: 422, error: rendered.error, message: rendered.message };
  }

  const bytes = encodeCanonicalEscPosBytes(rendered);
  const pState = getTenantPrinterCoreState(params.tenantId);
  const enq = enqueueDurablePrintJob(pState, {
    tenantId: params.tenantId,
    branchId: params.branchId,
    documentType: rendered.documentType === 'KOT' ? 'KOT' : 'BILL',
    sourceId: `TEST-PRINT-${params.templateId}-${Date.now()}`,
    sourceRevision: rendered.templateRevision,
    payloadBase64: Buffer.from(bytes).toString('base64'),
    financialCheck: rendered.documentType === 'RECEIPT' ? { totalPaisa: params.snapshot.totalPaisa } : undefined,
  });

  if (!enq.ok) {
    return { ok: false, status: enq.status, error: enq.error, message: enq.message };
  }

  return {
    ok: true,
    jobId: enq.job.id,
    allowedTransport: enq.job.allowedTransport,
    snapshotHash: rendered.snapshotHash,
  };
}

const ALLOWED_ASSET_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function registerPrintAsset(params: {
  tenantId: string;
  mimeType: string;
  widthPx: number;
  heightPx: number;
  dataUrl: string;
  actorName: string;
}): Promise<{ ok: true; asset: PrintAssetRecord } | { ok: false; status: number; error: string; message: string }> {
  if (!ALLOWED_ASSET_MIMES.has(params.mimeType)) {
    return { ok: false, status: 400, error: 'UNSUPPORTED_ASSET_MIME', message: 'Only PNG, JPEG, and WebP logo assets are permitted.' };
  }
  if (!Number.isInteger(params.widthPx) || params.widthPx < 16 || params.widthPx > 2048 || !Number.isInteger(params.heightPx) || params.heightPx < 16 || params.heightPx > 2048) {
    return { ok: false, status: 400, error: 'INVALID_ASSET_DIMENSIONS', message: 'Logo dimensions must be between 16x16 and 2048x2048 pixels.' };
  }
  if (!params.dataUrl.startsWith(`data:${params.mimeType};base64,`)) {
    return { ok: false, status: 400, error: 'INVALID_DATA_URL', message: 'Asset dataUrl must match its declared MIME type.' };
  }
  if (params.dataUrl.length > 512 * 1024) {
    return { ok: false, status: 413, error: 'ASSET_TOO_LARGE', message: 'Logo asset exceeds 512 KB limit.' };
  }

  const state = getTenantPrintDesignerState(params.tenantId);
  const assetHash = sha256(params.dataUrl);
  const existing = state.assets.find((a) => a.assetHash === assetHash);
  if (existing) {
    return { ok: true, asset: existing };
  }

  const asset: PrintAssetRecord = {
    id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId: params.tenantId,
    assetHash,
    mimeType: params.mimeType as PrintAssetRecord['mimeType'],
    widthPx: params.widthPx,
    heightPx: params.heightPx,
    dataUrl: params.dataUrl,
    uploadedBy: params.actorName,
    createdAt: new Date().toISOString(),
  };
  state.assets.unshift(asset);
  await persistPrintDesignerState(params.tenantId, state);
  return { ok: true, asset };
}
