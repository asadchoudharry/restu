/**
 * Phase 04 — Print Designer Studio Express Routes (/api/v1/print/*)
 *
 * Role & Security Enforcement:
 * - Every route requires an authenticated session AND explicit role guard.
 * - Cashier/Waiter can read published templates & preview only (cannot edit, publish, rollback, or upload assets).
 * - Owner / Manager / Platform Admin can save drafts, publish immutable revisions, rollback, upload assets, and trigger test prints.
 */

import { Router } from 'express';
import {
  enqueueTemplateTestPrint,
  getPrintCapabilities,
  getTenantPrintDesignerState,
  previewTemplateCanonical,
  publishTemplateRevision,
  registerPrintAsset,
  rollbackTemplateRevision,
  saveDraftTemplate,
} from '../services/print-designer-engine.ts';
import type { CanonicalPrintSnapshot, DesignerBlock, DesignerDocumentType, PaperWidthMm } from '../../src/lib/canonical-print-renderer.ts';

export interface PrintDesignerRouterDeps {
  getTenantId: () => string;
  getBranchId: () => string;
  getActor: () => { id: string; name: string; role: string } | null;
  recordAudit?: (action: string, details: string) => void;
}

const READ_ROLES = new Set(['OWNER', 'MANAGER', 'PLATFORM_ADMIN', 'CASHIER', 'WAITER', 'ACCOUNTANT']);
const EDIT_ROLES = new Set(['OWNER', 'MANAGER', 'PLATFORM_ADMIN']);

export function createPrintDesignerRouter(deps: PrintDesignerRouterDeps): Router {
  const router = Router();

  router.get('/print/capabilities', (_req, res) => {
    const actor = deps.getActor();
    if (!actor || !READ_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized staff role required.' });
      return;
    }
    res.json(getPrintCapabilities());
  });

  router.get('/print/templates', (_req, res) => {
    const actor = deps.getActor();
    if (!actor || !READ_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized staff role required.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrintDesignerState(tenantId, branchId);
    const canEdit = EDIT_ROLES.has(actor.role);

    const templates = state.templates
      .filter((t) => t.branchId === branchId)
      .map((t) => {
        const activeRev = t.revisions.find((r) => r.id === t.activeRevisionId) || null;
        return {
          id: t.id,
          branchId: t.branchId,
          documentType: t.documentType,
          name: t.name,
          paperWidthMm: t.paperWidthMm,
          activeRevisionId: t.activeRevisionId,
          activeRevision: activeRev,
          // Cashiers only receive published blocks; Owner/Manager receive drafts too
          draftBlocks: canEdit ? t.draftBlocks : (activeRev?.blocks || t.draftBlocks),
          revisionCount: t.revisions.length,
          updatedBy: t.updatedBy,
          updatedAt: t.updatedAt,
        };
      });

    res.json({ tenantId, branchId, canEdit, templates });
  });

  router.get('/print/templates/:id/versions', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to view template version history.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const branchId = deps.getBranchId();
    const state = getTenantPrintDesignerState(tenantId, branchId);
    const tpl = state.templates.find((t) => t.id === req.params.id && t.branchId === branchId);
    if (!tpl) {
      res.status(404).json({ error: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' });
      return;
    }
    res.json({
      templateId: tpl.id,
      activeRevisionId: tpl.activeRevisionId,
      revisions: tpl.revisions,
    });
  });

  router.post('/print/templates', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to edit print templates.' });
      return;
    }
    const body = (req.body || {}) as {
      templateId?: string;
      documentType?: DesignerDocumentType;
      name?: string;
      paperWidthMm?: PaperWidthMm;
      blocks?: DesignerBlock[];
    };
    const docType = body.documentType === 'KOT' ? 'KOT' : 'RECEIPT';
    const result = await saveDraftTemplate({
      tenantId: deps.getTenantId(),
      branchId: deps.getBranchId(),
      templateId: body.templateId,
      documentType: docType,
      name: String(body.name || `${docType} Template`),
      paperWidthMm: (body.paperWidthMm ?? 80) as PaperWidthMm,
      blocks: Array.isArray(body.blocks) ? body.blocks : [],
      actorName: actor.name,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('PRINT_TEMPLATE_DRAFT_SAVED', `${result.template.name} (${docType}) by ${actor.name}`);
    res.status(200).json({ template: result.template });
  });

  router.post('/print/templates/:id/preview', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !READ_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized staff role required.' });
      return;
    }
    const body = (req.body || {}) as { useDraft?: boolean; snapshot?: CanonicalPrintSnapshot };
    if (!body.snapshot || typeof body.snapshot !== 'object') {
      res.status(400).json({ error: 'MISSING_SNAPSHOT', message: 'Provide a source snapshot object for canonical preview.' });
      return;
    }
    const useDraft = Boolean(body.useDraft && EDIT_ROLES.has(actor.role));
    const result = previewTemplateCanonical({
      tenantId: deps.getTenantId(),
      branchId: deps.getBranchId(),
      templateId: req.params.id,
      useDraft,
      snapshot: body.snapshot,
    });
    if (!result.ok) {
      res.status(422).json({ error: result.error, message: result.message });
      return;
    }
    res.json(result);
  });

  router.post('/print/templates/:id/publish', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to publish templates.' });
      return;
    }
    const body = (req.body || {}) as { publishNote?: string };
    const result = await publishTemplateRevision({
      tenantId: deps.getTenantId(),
      branchId: deps.getBranchId(),
      templateId: req.params.id,
      actorName: actor.name,
      publishNote: body.publishNote,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.(
      'PRINT_TEMPLATE_PUBLISHED',
      `${result.template.name} rev #${result.revision.revisionNumber} by ${actor.name}`
    );
    res.status(201).json({ template: result.template, revision: result.revision });
  });

  router.post('/print/templates/:id/rollback', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to rollback templates.' });
      return;
    }
    const body = (req.body || {}) as { revisionId?: string };
    const result = await rollbackTemplateRevision({
      tenantId: deps.getTenantId(),
      branchId: deps.getBranchId(),
      templateId: req.params.id,
      revisionId: String(body.revisionId || ''),
      actorName: actor.name,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.(
      'PRINT_TEMPLATE_ROLLBACK',
      `${result.template.name} rolled back to rev #${result.activeRevision.revisionNumber} by ${actor.name}`
    );
    res.json({ template: result.template, activeRevision: result.activeRevision });
  });

  router.post('/print/templates/:id/test-print', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to send a template test print.' });
      return;
    }
    const body = (req.body || {}) as { snapshot?: CanonicalPrintSnapshot };
    if (!body.snapshot || typeof body.snapshot !== 'object') {
      res.status(400).json({ error: 'MISSING_SNAPSHOT', message: 'Provide a snapshot for test print.' });
      return;
    }
    const result = enqueueTemplateTestPrint({
      tenantId: deps.getTenantId(),
      branchId: deps.getBranchId(),
      templateId: req.params.id,
      snapshot: body.snapshot,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('PRINT_TEMPLATE_TEST_PRINT', `Template ${req.params.id} queued on ${result.allowedTransport} by ${actor.name}`);
    res.status(202).json(result);
  });

  router.post('/print/assets', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !EDIT_ROLES.has(actor.role)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Owner or Manager role required to upload print assets.' });
      return;
    }
    const body = (req.body || {}) as { mimeType?: string; widthPx?: number; heightPx?: number; dataUrl?: string };
    const result = await registerPrintAsset({
      tenantId: deps.getTenantId(),
      mimeType: String(body.mimeType || ''),
      widthPx: Number(body.widthPx || 0),
      heightPx: Number(body.heightPx || 0),
      dataUrl: String(body.dataUrl || ''),
      actorName: actor.name,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('PRINT_ASSET_UPLOADED', `Asset ${result.asset.id} (${result.asset.widthPx}x${result.asset.heightPx}) by ${actor.name}`);
    res.status(201).json({ asset: result.asset });
  });

  return router;
}
