import express, { type Request, type RequestHandler, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import { isTenantTaxFree } from '../services/loyalty-and-ordering.ts';
import {
  buildFranchiseMultiBranchRollup,
  buildTableQrToken,
  createGuestWaiterCall,
  createPublicTableQrOrder,
  getTenantTableQrExpoState,
  verifyExpoHandover,
} from '../services/table-qr-and-expo.ts';

export function createTableQrAndExpoRouter(deps: {
  tillRoles: RequestHandler;
  financeReadRoles: RequestHandler;
}) {
  const router = express.Router();

  // ── PUBLIC Table QR Self-Ordering & Guest Waiter Call (no auth required) ──
  router.get('/public/table/:tableId', (req: Request, res: Response) => {
    const scope = getRequestScope();
    const tableId = String(req.params.tableId || '').trim();
    const table = (scope.db.tables || []).find((t) => t.id === tableId || t.name === tableId);
    const extDb = scope.db as typeof scope.db & {
      businessProfile?: { businessName?: string; logoDataUrl?: string };
      enterpriseProfile?: { legalName?: string; logoUrl?: string };
    };
    res.json({
      tenantId: scope.tenantId,
      branchName: scope.db.branchName,
      businessName: extDb.businessProfile?.businessName || extDb.enterpriseProfile?.legalName || scope.db.branchName,
      logoUrl: extDb.businessProfile?.logoDataUrl || extDb.enterpriseProfile?.logoUrl || '',
      currency: scope.db.currency || 'PKR',
      isTaxFree: isTenantTaxFree(scope.db),
      table: {
        id: table?.id || tableId,
        name: table?.name || `Table ${tableId}`,
        seats: table?.seats || 4,
      },
      menu: (scope.db.catalog || [])
        .filter((m) => !m.soldOut86)
        .map((m) => ({
          id: m.id,
          name: m.name,
          urduName: m.urduName,
          category: m.category,
          pricePaisa: m.pricePaisa,
          imageUrl: m.imageUrl,
        })),
    });
  });

  router.post('/public/table/:tableId/order', (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    const b = req.body || {};
    const result = createPublicTableQrOrder(state, scope.db, {
      tableId: String(req.params.tableId || ''),
      guestName: b.guestName,
      guestPhone: b.guestPhone,
      items: b.items,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.status(201).json(result);
  });

  router.post('/public/table/:tableId/call-waiter', (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    const b = req.body || {};
    const call = createGuestWaiterCall(state, scope.db, {
      tableId: String(req.params.tableId || ''),
      kind: b.kind,
      note: b.note,
    });
    res.status(201).json({ ok: true, call });
  });

  // ── AUTHENTICATED Expo Verification Board, Table QR Codes & Waiter Calls ──
  router.get('/expo/board', deps.tillRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    const tables = (scope.db.tables || []).map((t) => ({
      id: t.id,
      name: t.name,
      seats: t.seats,
      status: t.status,
      qrToken: buildTableQrToken(scope.tenantId, t.id),
      qrOrderPath: `/t/${encodeURIComponent(scope.tenantId)}/qr/${encodeURIComponent(t.id)}?token=${buildTableQrToken(scope.tenantId, t.id)}`,
    }));

    res.json({
      ok: true,
      branchName: scope.db.branchName,
      isTaxFree: isTenantTaxFree(scope.db),
      tables,
      qrOrders: state.qrOrders.slice(0, 60),
      waiterCalls: state.waiterCalls.slice(0, 60),
    });
  });

  router.post('/expo/orders/:id/verify-handover', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    const b = req.body || {};
    const result = verifyExpoHandover(state, {
      orderId: String(req.params.id || ''),
      itemsVerified: Boolean(b.itemsVerified),
      condimentsPacked: Boolean(b.condimentsPacked),
      tamperSealApplied: Boolean(b.tamperSealApplied),
      handoverTarget: b.handoverTarget === 'RIDER' || b.handoverTarget === 'GUEST_PICKUP' ? b.handoverTarget : 'WAITER',
      actor: scope.user?.name || 'Expo Staff',
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/expo/waiter-calls/:id/resolve', deps.tillRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    const call = state.waiterCalls.find((c) => c.id === req.params.id);
    if (!call) {
      res.status(404).json({ error: 'CALL_NOT_FOUND', message: 'Waiter call not found.' });
      return;
    }
    call.status = 'RESOLVED';
    call.resolvedBy = scope.user?.name || 'Floor Staff';
    call.resolvedAt = new Date().toISOString();
    res.json({ ok: true, call });
  });

  // ── AUTHENTICATED Multi-Branch Franchise Consolidated Rollup ──
  router.get('/franchise/summary', deps.financeReadRoles, (_req: Request, res: Response) => {
    const scope = getRequestScope();
    const state = getTenantTableQrExpoState(scope.tenantId);
    res.json({
      ok: true,
      summary: buildFranchiseMultiBranchRollup(scope.db, state),
    });
  });

  return router;
}
