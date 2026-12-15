import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  buildVendorApAgingReport,
  computeAutoReorderSuggestions,
  createPurchaseOrder,
  getTenantProcurementState,
  receiveGrnAndMatchInvoice,
  recordVendorApPayment,
  type PurchaseOrderRecord,
} from '../services/procurement-ap-engine.ts';

export function createProcurementApRouter(deps: {
  adminOnly: RequestHandler;
  financeReadRoles: RequestHandler;
}) {
  const router = express.Router();

  router.get('/overview', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantProcurementState(scope.tenantId);
    const reorderSuggestions = computeAutoReorderSuggestions(scope.db);
    const agingReport = buildVendorApAgingReport(state);
    const discrepancyHoldCount = state.apBills.filter((b) => b.status === 'ON_HOLD').length;

    res.json({
      ok: true,
      stats: {
        lowStockSuggestionsCount: reorderSuggestions.length,
        openPoCount: state.purchaseOrders.filter((p) => p.status === 'DRAFT' || p.status === 'SENT' || p.status === 'PARTIALLY_RECEIVED').length,
        totalApPayablePaisa: agingReport.totalPayablePaisa,
        discrepancyHoldCount,
      },
      reorderSuggestions,
      purchaseOrders: state.purchaseOrders.slice(0, 60),
      threeWayMatches: state.threeWayMatches.slice(0, 60),
      apBills: state.apBills.slice(0, 60),
      agingReport,
    });
  });

  router.post('/purchase-orders', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantProcurementState(scope.tenantId);
    const b = req.body || {};
    const result = createPurchaseOrder(state, scope.db, {
      supplierName: b.supplierName,
      supplierPhone: b.supplierPhone,
      expectedDate: b.expectedDate,
      paymentTermsDays: b.paymentTermsDays,
      lines: b.lines,
      notes: b.notes,
      actor: scope.user?.name || 'Procurement Manager',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.patch('/purchase-orders/:id/status', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantProcurementState(scope.tenantId);
    const po = state.purchaseOrders.find((p) => p.id === req.params.id);
    if (!po) {
      res.status(404).json({ error: 'PO_NOT_FOUND', message: 'Purchase order not found.' });
      return;
    }
    const allowed: PurchaseOrderRecord['status'][] = ['DRAFT', 'SENT', 'CANCELLED'];
    const status = String(req.body?.status || '').toUpperCase() as PurchaseOrderRecord['status'];
    if (!allowed.includes(status)) {
      res.status(400).json({ error: 'INVALID_STATUS', message: 'Status must be DRAFT, SENT, or CANCELLED.' });
      return;
    }
    po.status = status;
    res.json({ ok: true, po });
  });

  router.post('/purchase-orders/:id/receive-match', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantProcurementState(scope.tenantId);
    const b = req.body || {};
    const result = receiveGrnAndMatchInvoice(state, scope.db, {
      poId: String(req.params.id || ''),
      vendorInvoiceNumber: b.vendorInvoiceNumber,
      vendorInvoiceTotalPaisa: Number(b.vendorInvoiceTotalPaisa || 0),
      receivedLines: b.receivedLines || [],
      issueDate: b.issueDate,
      actor: scope.user?.name || 'Storekeeper',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/ap-bills/:id/payments', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantProcurementState(scope.tenantId);
    const b = req.body || {};
    const result = recordVendorApPayment(state, {
      billId: String(req.params.id || ''),
      amountPaisa: Number(b.amountPaisa || 0),
      method: b.method || 'IBFT',
      reference: b.reference,
      actor: scope.user?.name || 'Accountant',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  return router;
}
