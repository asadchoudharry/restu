import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  postProcurementGrnJournal,
  postPurchaseReturnJournal,
  postSupplierPaymentJournal,
  recordGlPostingFailure,
} from '../services/accounting-gl-engine.ts';
import {
  buildVendorApAgingReport,
  computeAutoReorderSuggestions,
  createPurchaseOrder,
  getTenantProcurementState,
  receiveGrnAndMatchInvoice,
  recordVendorApPayment,
  upsertSupplier, supplierSummaries, buildSupplierLedger, createDirectPurchase,
  createPurchaseReturn, paySupplierFifo, buildContacts, buildPoWhatsApp,
  type PurchaseOrderRecord,
} from '../services/procurement-ap-engine.ts';

export function createProcurementApRouter(deps: {
  adminOnly: RequestHandler;
  financeReadRoles: RequestHandler;
  /** Persist tenant snapshot after a contact add mutates db.customers. */
  saveDb?: (eventReason?: string) => unknown;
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
    try {
      const bill = (result as { bill?: { id?: string; supplierId?: string; totalPaisa?: number; taxPaisa?: number } }).bill;
      const totalPaisa = Math.round(Number(bill?.totalPaisa || b.vendorInvoiceTotalPaisa || 0));
      const taxPaisa = Math.round(Number(bill?.taxPaisa || 0));
      const subtotalPaisa = Math.max(0, totalPaisa - taxPaisa);
      if (subtotalPaisa > 0) {
        postProcurementGrnJournal(scope.tenantId, {
          grnId: bill?.id || String(req.params.id),
          grnNumber: String(b.vendorInvoiceNumber || bill?.id || req.params.id),
          supplierId: bill?.supplierId || String(b.supplierId || 'SUPPLIER'),
          netInventoryPaisa: subtotalPaisa,
          inputTaxPaisa: taxPaisa,
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Storekeeper',
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, {
        ref: String(req.params.id),
        sourceModule: 'ProcurementGRN',
        sourceDocId: String(req.params.id),
        errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
      });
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
    try {
      const amt = Math.round(Number(b.amountPaisa || 0));
      if (amt > 0) {
        postSupplierPaymentJournal(scope.tenantId, {
          paymentId: `ap-pay-${String(req.params.id)}-${String(b.reference || Date.now())}`,
          supplierId: String((result as { bill?: { supplierId?: string } }).bill?.supplierId || b.supplierId || 'SUPPLIER'),
          amountPaisa: amt,
          sourceAccountCode: String(b.method || 'IBFT').toUpperCase() === 'CASH' ? '1001' : '1010',
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Accountant',
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, {
        ref: String(req.params.id),
        sourceModule: 'SupplierPayment',
        sourceDocId: String(req.params.id),
        errorMessage: glErr instanceof Error ? glErr.message : String(glErr),
      });
    }
    res.json(result);
  });

  // ---- Buyer Centre ----
  router.get('/suppliers', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    res.json({ ok: true, suppliers: supplierSummaries(state) });
  });
  router.post('/suppliers', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    const r = upsertSupplier(state, req.body || {});
    if (!r.ok) { res.status(400).json(r); return; }
    res.status(201).json(r);
  });
  router.get('/suppliers/:id/ledger', deps.financeReadRoles, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    const ledger = buildSupplierLedger(state, String(req.params.id));
    if (!ledger) { res.status(404).json({ error: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found.' }); return; }
    res.json({ ok: true, ...ledger });
  });
  router.post('/suppliers/:id/purchase', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId); const b = req.body || {};
    const r = createDirectPurchase(state, scope.db, { supplierId: String(req.params.id), vendorInvoiceNumber: b.vendorInvoiceNumber, issueDate: b.issueDate, lines: b.lines || [], paidPaisa: b.paidPaisa, paymentMethod: b.paymentMethod, paymentReference: b.paymentReference, actor: scope.user?.name || 'Buyer' });
    if (!r.ok) { res.status(400).json(r); return; }
    try {
      const bill = (r as { bill?: { id?: string; totalPaisa?: number } }).bill;
      const totalPaisa = Math.round(Number(bill?.totalPaisa || 0));
      if (totalPaisa > 0) {
        postProcurementGrnJournal(scope.tenantId, {
          grnId: bill?.id || `dp-${Date.now()}`,
          grnNumber: String(b.vendorInvoiceNumber || bill?.id || `DP-${Date.now()}`),
          supplierId: String(req.params.id),
          netInventoryPaisa: totalPaisa,
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Buyer',
        });
      }
      const paidPaisa = Math.round(Number(b.paidPaisa || 0));
      if (paidPaisa > 0) {
        postSupplierPaymentJournal(scope.tenantId, {
          paymentId: `dp-pay-${bill?.id || Date.now()}`,
          supplierId: String(req.params.id),
          amountPaisa: paidPaisa,
          sourceAccountCode: String(b.paymentMethod || 'CASH').toUpperCase() === 'CASH' ? '1001' : '1010',
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Buyer',
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(req.params.id), sourceModule: 'DirectPurchase', errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.status(201).json(r);
  });
  router.post('/suppliers/:id/returns', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId); const b = req.body || {};
    const r = createPurchaseReturn(state, scope.db, { supplierId: String(req.params.id), billId: b.billId, reason: b.reason, settlement: b.settlement, lines: b.lines || [], actor: scope.user?.name || 'Storekeeper' });
    if (!r.ok) { res.status(400).json(r); return; }
    try {
      const ret = (r as { purchaseReturn?: { id?: string; totalPaisa?: number } }).purchaseReturn;
      const amt = Math.round(Number(ret?.totalPaisa || 0));
      if (amt > 0) {
        postPurchaseReturnJournal(scope.tenantId, {
          returnId: ret?.id || `pr-${Date.now()}`,
          supplierId: String(req.params.id),
          netInventoryPaisa: amt,
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Storekeeper',
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(req.params.id), sourceModule: 'PurchaseReturn', errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.status(201).json(r);
  });
  router.post('/suppliers/:id/payments', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId); const b = req.body || {};
    const r = paySupplierFifo(state, { supplierId: String(req.params.id), amountPaisa: Number(b.amountPaisa || 0), method: b.method || 'CASH', reference: b.reference, actor: scope.user?.name || 'Accountant' });
    if (!r.ok) { res.status(400).json(r); return; }
    try {
      const amt = Math.round(Number(b.amountPaisa || 0));
      if (amt > 0) {
        postSupplierPaymentJournal(scope.tenantId, {
          paymentId: `sup-pay-${String(req.params.id)}-${String(b.reference || Date.now())}`,
          supplierId: String(req.params.id),
          amountPaisa: amt,
          sourceAccountCode: String(b.method || 'CASH').toUpperCase() === 'CASH' ? '1001' : '1010',
          branchId: scope.db?.branchName || 'HQ',
          actor: scope.user?.name || 'Accountant',
        });
      }
    } catch (glErr) {
      recordGlPostingFailure(scope.tenantId, { ref: String(req.params.id), sourceModule: 'SupplierPaymentFifo', errorMessage: glErr instanceof Error ? glErr.message : String(glErr) });
    }
    res.json(r);
  });
  router.get('/purchase-orders/:id/whatsapp', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    const r = buildPoWhatsApp(state, String(req.params.id), scope.db?.branchName || 'Restaurant');
    if (!r.ok) { res.status(400).json(r); return; }
    res.json(r);
  });
  router.get('/contacts', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    res.json({ ok: true, contacts: buildContacts(state, scope.db) });
  });

  // Add Contact (Buyer Centre / Contacts): one form, customer or supplier.
  // Supplier -> procurement supplier ledger; customer -> db.customers khata.
  router.post('/contacts', deps.adminOnly, (req: Request, res: Response) => {
    const scope = getRequestScope(); const state = getTenantProcurementState(scope.tenantId);
    const b = (req.body || {}) as Record<string, unknown>;
    const kind = String(b.kind || b.type || '').toUpperCase();
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').trim();
    if (kind !== 'CUSTOMER' && kind !== 'SUPPLIER') {
      res.status(400).json({ ok: false, error: 'INVALID_CONTACT_TYPE', message: 'Contact type must be Customer or Supplier.' });
      return;
    }
    if (!name || !phone) {
      res.status(400).json({ ok: false, error: 'INVALID_CONTACT', message: 'Contact name and phone number are required.' });
      return;
    }
    if (kind === 'SUPPLIER') {
      const r = upsertSupplier(state, b);
      if (!r.ok) { res.status(400).json(r); return; }
      res.status(201).json({ ok: true, kind, contact: r.supplier, contacts: buildContacts(state, scope.db) });
      return;
    }
    const existing = (scope.db.customers || []).find(
      (c) => c.phone.replace(/\D/g, '') === phone.replace(/\D/g, '') && phone.replace(/\D/g, '').length >= 7
    );
    if (existing) {
      res.status(409).json({ ok: false, error: 'CONTACT_EXISTS', message: `A customer with phone ${phone} already exists (${existing.name}).` });
      return;
    }
    const customer = {
      id: `cust-${Date.now().toString(36)}`,
      name,
      phone,
      address: [String(b.address || '').trim(), String(b.city || '').trim()].filter(Boolean).join(', '),
      creditLimitPaisa: Math.max(0, Math.round(Number(b.creditLimitPaisa || 0))),
      currentDuePaisa: 0,
      loyaltyCashbackPaisa: 0,
    };
    scope.db.customers.unshift(customer);
    deps.saveDb?.('CONTACT_CUSTOMER_CREATED');
    res.status(201).json({ ok: true, kind, contact: customer, contacts: buildContacts(state, scope.db) });
  });

  return router;
}
