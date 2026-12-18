/**
 * Phase 05 — Universal Report Centre Express Routes (/api/v1/reports/*)
 *
 * Security & RBAC:
 * - Every route requires an authenticated session AND explicit role validation.
 * - Salary / payroll / labour-cost reports (R068–R072) are strictly OWNER / HR / PLATFORM_ADMIN ONLY
 *   across data, drilldowns, and exports.
 * - Branch scoping enforced server-side from session; consolidated multi-branch requires Owner/Platform Admin.
 */

import { Router } from 'express';
import type { ReportSourceDatabase } from '../services/report-centre-engine.ts';
import {
  REPORT_CATALOGUE,
  canRoleAccessReport,
  createReportExport,
  executeReport,
  executeReportDrilldown,
  getTenantReportCentreState,
  persistReportCentreState,
  resolveReportDefinition,
  type ReportExportFormat,
} from '../services/report-centre-engine.ts';

export interface ReportCentreRouterDeps {
  getTenantId: () => string;
  getBranchId: () => string;
  getDb: () => ReportSourceDatabase;
  getActor: () => { id: string; name: string; role: string } | null;
  recordAudit?: (action: string, details: string) => void;
}

const VALID_EXPORT_FORMATS = new Set<ReportExportFormat>(['CSV', 'EXCEL_CSV', 'PDF_A4', 'THERMAL_USB']);
const REPORT_CENTRE_ROLES = new Set(['OWNER', 'MANAGER', 'ACCOUNTANT', 'HR', 'CASHIER', 'PLATFORM_ADMIN']);

export function createReportCentreRouter(deps: ReportCentreRouterDeps): Router {
  const router = Router();

  router.get('/reports/catalogue', (_req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required to access Report Centre.' });
      return;
    }
    const state = getTenantReportCentreState(deps.getTenantId());
    const favs = new Set(state.favouritesByUser[actor.id] || []);

    const items = REPORT_CATALOGUE.map((def) => ({
      ...def,
      permittedForRole: canRoleAccessReport(actor.role, def),
      isFavourite: favs.has(def.id),
    }));

    res.json({
      totalCatalogueCount: items.length,
      liveCount: items.filter((i) => i.availability === 'LIVE').length,
      blockedCount: items.filter((i) => i.availability === 'BLOCKED_MISSING_SOURCE').length,
      categories: Array.from(new Set(items.map((i) => i.category))),
      reports: items,
    });
  });

  router.get('/reports/favourites', (_req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const state = getTenantReportCentreState(deps.getTenantId());
    res.json({ favourites: state.favouritesByUser[actor.id] || [] });
  });

  router.post('/reports/favourites', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const body = (req.body || {}) as { reportId?: string; favourite?: boolean };
    const def = resolveReportDefinition(String(body.reportId || ''));
    if (!def) {
      res.status(404).json({ error: 'REPORT_NOT_FOUND', message: 'Report not found.' });
      return;
    }
    const tenantId = deps.getTenantId();
    const state = getTenantReportCentreState(tenantId);
    const cur = new Set(state.favouritesByUser[actor.id] || []);
    if (body.favourite === false) {
      cur.delete(def.id);
    } else {
      cur.add(def.id);
    }
    state.favouritesByUser[actor.id] = Array.from(cur);
    await persistReportCentreState(tenantId, state);
    res.json({ favourites: state.favouritesByUser[actor.id] });
  });

  router.get('/reports/exports/:exportId', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const state = getTenantReportCentreState(deps.getTenantId());
    const exp = state.exports.find((e) => e.id === req.params.exportId);
    if (!exp) {
      res.status(404).json({ error: 'EXPORT_NOT_FOUND', message: 'Report export not found.' });
      return;
    }
    const def = resolveReportDefinition(exp.reportId);
    if (def && !canRoleAccessReport(actor.role, def)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Your role cannot download this restricted report export.' });
      return;
    }
    res.json({ exportJob: exp });
  });

  router.get('/reports/:id/definition', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const def = resolveReportDefinition(req.params.id);
    if (!def) {
      res.status(404).json({ error: 'REPORT_NOT_FOUND', message: 'Report not found.' });
      return;
    }
    res.json({
      definition: def,
      permittedForRole: canRoleAccessReport(actor.role, def),
    });
  });

  router.get('/reports/:id/data', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const result = executeReport({
      tenantId: deps.getTenantId(),
      db: deps.getDb(),
      reportId: req.params.id,
      actorRole: actor.role,
      actorBranchId: deps.getBranchId(),
      filters: {
        fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
        toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        shiftId: typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined,
        channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
        consolidated: req.query.consolidated === 'true',
        page: req.query.page ? Number(req.query.page) : 1,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : 100,
      },
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json(result);
  });

  router.get('/reports/:id/drilldown', (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const result = executeReportDrilldown({
      tenantId: deps.getTenantId(),
      db: deps.getDb(),
      reportId: req.params.id,
      actorRole: actor.role,
      actorBranchId: deps.getBranchId(),
      filters: {
        fromIso: typeof req.query.from === 'string' ? req.query.from : undefined,
        toIso: typeof req.query.to === 'string' ? req.query.to : undefined,
        branchId: typeof req.query.branchId === 'string' ? req.query.branchId : undefined,
        consolidated: req.query.consolidated === 'true',
      },
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    res.json(result);
  });

  router.post('/reports/:id/exports', async (req, res) => {
    const actor = deps.getActor();
    if (!actor || !REPORT_CENTRE_ROLES.has(actor.role.toUpperCase())) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Authorized role required.' });
      return;
    }
    const body = (req.body || {}) as {
      format?: ReportExportFormat;
      from?: string;
      to?: string;
      branchId?: string;
      shiftId?: string;
      channel?: string;
      consolidated?: boolean;
    };
    const format = String(body.format || 'CSV').toUpperCase() as ReportExportFormat;
    if (!VALID_EXPORT_FORMATS.has(format)) {
      res.status(400).json({ error: 'INVALID_EXPORT_FORMAT', message: 'format must be CSV, EXCEL_CSV, PDF_A4, or THERMAL_USB.' });
      return;
    }

    const result = await createReportExport({
      tenantId: deps.getTenantId(),
      db: deps.getDb(),
      reportId: req.params.id,
      format,
      actorId: actor.id,
      actorRole: actor.role,
      actorBranchId: deps.getBranchId(),
      filters: {
        fromIso: body.from,
        toIso: body.to,
        branchId: body.branchId,
        shiftId: body.shiftId,
        channel: body.channel,
        consolidated: Boolean(body.consolidated),
      },
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    deps.recordAudit?.('REPORT_EXPORTED', `${result.exportJob.reportId} (${format}, ${result.exportJob.rowCount} rows) by ${actor.name}`);
    res.status(201).json({ exportJob: result.exportJob });
  });

  return router;
}
