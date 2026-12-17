import express, { type Request, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  computeMenuIntelligenceReport,
  createBlankMysteryShopperAudit,
  createUnifiedReservation,
  getPhaseCState,
  getRealBranchRollup,
  OFFLINE_CAPABILITY_MATRIX,
  redeemReviewVoucherAtTill,
  registerHardwareDevice,
  registerOrHeartbeatTerminal,
  renderPrintTemplatePreview,
  savePrintTemplateV2,
  submitMysteryShopperAudit,
  submitUnifiedReview,
  syncOfflineOutboxBatch,
  testHardwareDevice,
  updateCanonicalBusinessProfile,
  upsertBranch,
  upsertFloorTable,
} from '../services/phase-c-consolidation.ts';

function getTenantId(): string {
  return getRequestScope()?.tenantId || 'default-tenant';
}

export function createPhaseCConsolidationRouter() {
  const router = express.Router();

  // C1: Branch Operations & Floor Operations
  router.get('/branches', (_req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    res.json({ branches: state.branches, rollup: getRealBranchRollup(getTenantId()) });
  });

  router.post('/branches', (req: Request, res: Response) => {
    try {
      res.status(201).json({ branch: upsertBranch(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Branch save failed' });
    }
  });

  router.get('/floor', (req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
    const tables = branchId ? state.tables.filter((t) => t.branchId === branchId) : state.tables;
    const reservations = branchId ? state.reservations.filter((r) => r.branchId === branchId) : state.reservations;
    res.json({ tables, reservations });
  });

  router.post('/floor/tables', (req: Request, res: Response) => {
    res.status(201).json({ table: upsertFloorTable(getTenantId(), req.body) });
  });

  router.post('/floor/reservations', (req: Request, res: Response) => {
    try {
      res.status(201).json({ reservation: createUnifiedReservation(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Reservation failed' });
    }
  });

  // C2: Menu Intelligence Single Engine
  router.post('/menu-intelligence/report', (req: Request, res: Response) => {
    res.json(
      computeMenuIntelligenceReport(getTenantId(), {
        branchId: req.body?.branchId,
        fromDate: req.body?.fromDate,
        toDate: req.body?.toDate,
        recipeCostByItemId: req.body?.recipeCostByItemId || {},
      })
    );
  });

  // C3: Canonical Business Profile
  router.get('/business-profile', (_req: Request, res: Response) => {
    res.json({ profile: getPhaseCState(getTenantId()).businessProfile });
  });

  router.put('/business-profile', (req: Request, res: Response) => {
    try {
      res.json({ profile: updateCanonicalBusinessProfile(getTenantId(), req.body || {}) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Profile update failed' });
    }
  });

  // C4: Print Centre Block Designer
  router.get('/print-designer/templates', (_req: Request, res: Response) => {
    res.json({ templates: getPhaseCState(getTenantId()).printTemplates });
  });

  router.post('/print-designer/templates', (req: Request, res: Response) => {
    try {
      res.json({
        template: savePrintTemplateV2(getTenantId(), req.body.template, req.body?.fiscalActive ?? true),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Template save failed' });
    }
  });

  router.post('/print-designer/templates/:id/preview', (req: Request, res: Response) => {
    try {
      res.json(renderPrintTemplatePreview(getTenantId(), req.params.id, req.body));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Preview failed' });
    }
  });

  // C5: Offline Sync & Terminals (Tier A)
  router.get('/offline/overview', (_req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    res.json({
      terminals: state.terminals,
      conflicts: state.offlineConflicts,
      syncedCount: state.syncedOfflineIds.length,
      capabilityMatrix: OFFLINE_CAPABILITY_MATRIX,
      serverTimeIso: new Date().toISOString(),
    });
  });

  router.post('/offline/terminals/heartbeat', (req: Request, res: Response) => {
    res.json({ terminal: registerOrHeartbeatTerminal(getTenantId(), req.body) });
  });

  router.post('/offline/sync-batch', (req: Request, res: Response) => {
    res.json(syncOfflineOutboxBatch(getTenantId(), String(req.body?.terminalId || 'unknown'), req.body?.items || []));
  });

  // C6: Unified Review Centre & Mystery Shopper
  router.get('/reviews/overview', (_req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    res.json({
      settings: state.reviewSettings,
      reviews: state.reviews,
      mysteryAudits: state.mysteryAudits,
    });
  });

  router.put('/reviews/settings', (req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    Object.assign(state.reviewSettings, req.body || {});
    res.json({ settings: state.reviewSettings });
  });

  router.post('/reviews/submit', (req: Request, res: Response) => {
    res.status(201).json(submitUnifiedReview(getTenantId(), req.body));
  });

  router.post('/reviews/vouchers/redeem', (req: Request, res: Response) => {
    try {
      res.json(redeemReviewVoucherAtTill(getTenantId(), String(req.body?.voucherCode || '')));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Voucher redeem failed' });
    }
  });

  router.post('/reviews/mystery', (req: Request, res: Response) => {
    res.status(201).json({ audit: createBlankMysteryShopperAudit(getTenantId(), req.body.branchId, req.body.scheduledDate) });
  });

  router.post('/reviews/mystery/:id/submit', (req: Request, res: Response) => {
    try {
      res.json({ audit: submitMysteryShopperAudit(getTenantId(), req.params.id, req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Mystery audit submit failed' });
    }
  });

  // C6: Hardware Device Registry
  router.get('/hardware/devices', (req: Request, res: Response) => {
    const state = getPhaseCState(getTenantId());
    const terminalId = typeof req.query.terminalId === 'string' ? req.query.terminalId : undefined;
    const devices = terminalId ? state.hardwareDevices.filter((d) => d.terminalId === terminalId) : state.hardwareDevices;
    res.json({ devices, printJobs: state.printJobs });
  });

  router.post('/hardware/devices', (req: Request, res: Response) => {
    res.status(201).json({ device: registerHardwareDevice(getTenantId(), req.body) });
  });

  router.post('/hardware/devices/:id/test', (req: Request, res: Response) => {
    try {
      res.json(testHardwareDevice(getTenantId(), req.params.id));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Device not found' });
    }
  });

  return router;
}
