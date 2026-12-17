import express, { type Request, type Response } from 'express';
import type { RektrsDatabase } from '../seed.ts';
import type { Rider } from '../../src/types/rektrs.ts';
import { assignRiderToOrder, pickBestAvailableRider } from '../services/smart-delivery.ts';

export interface SmartDeliveryRouterDeps {
  getDb: () => RektrsDatabase;
  getCurrentUser: () => { name: string; role: string } | null | undefined;
  saveDb: () => void;
  getPublicContext: () => unknown;
  addAudit: (actor: string, role: string, action: string, details: string) => void;
  queueSendqon: (payload: {
    recipientPhone: string;
    recipientName: string;
    eventType: string;
    messageBody: string;
  }) => void;
}

export function createSmartDeliveryRouter(deps: SmartDeliveryRouterDeps) {
  const router = express.Router();

  // List all riders with smart availability & workload metrics
  router.get('/riders', (_req: Request, res: Response) => {
    const db = deps.getDb();
    const riders = Array.isArray(db.riders) ? db.riders : [];
    const best = pickBestAvailableRider(riders);
    res.json({
      riders: riders.map((r) => ({
        ...r,
        activeOrderCount: r.assignedOrderIds?.length ?? 0,
        isRecommendedNext: best?.rider.id === r.id,
      })),
      recommendedRiderId: best?.rider.id ?? null,
      recommendedReason: best?.reason ?? null,
    });
  });

  // Create a new in-house delivery rider
  router.post('/riders', (req: Request, res: Response) => {
    const db = deps.getDb();
    const { name, phone, bikePlate, zone, openingFloatPkr } = req.body as {
      name?: string;
      phone?: string;
      bikePlate?: string;
      zone?: string;
      openingFloatPkr?: number;
    };

    const cleanName = name?.trim();
    const cleanPhone = phone?.trim();
    if (!cleanName || !cleanPhone) {
      res.status(400).json({ error: 'INVALID_RIDER', message: 'Rider name and phone number are required.' });
      return;
    }

    if (!Array.isArray(db.riders)) db.riders = [];
    if (db.riders.some((r) => r.phone === cleanPhone)) {
      res.status(409).json({ error: 'DUPLICATE_RIDER_PHONE', message: `Rider with phone ${cleanPhone} already exists.` });
      return;
    }

    const rider: Rider = {
      id: `rid-${Date.now().toString(36)}-${Math.floor(Math.random() * 900 + 100)}`,
      name: cleanName,
      phone: cleanPhone,
      bikePlate: bikePlate?.trim().toUpperCase() || undefined,
      zone: zone?.trim() || undefined,
      status: 'AVAILABLE',
      openingFloatPaisa: Math.max(0, Math.round((Number(openingFloatPkr) || 0) * 100)),
      codCollectedPaisa: 0,
      assignedOrderIds: [],
      settledAt: new Date().toISOString(),
    };

    db.riders.push(rider);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'RIDER_CREATED',
      `Added delivery rider ${rider.name} (${rider.phone}${rider.bikePlate ? `, ${rider.bikePlate}` : ''}).`
    );
    deps.saveDb();
    res.status(201).json({ rider, context: deps.getPublicContext() });
  });

  // Update rider profile or availability status
  router.patch('/riders/:id', (req: Request, res: Response) => {
    const db = deps.getDb();
    const rider = db.riders.find((r) => r.id === req.params.id);
    if (!rider) {
      res.status(404).json({ error: 'RIDER_NOT_FOUND', message: 'Rider not found.' });
      return;
    }

    const { name, phone, bikePlate, zone, status, openingFloatPkr } = req.body as {
      name?: string;
      phone?: string;
      bikePlate?: string;
      zone?: string;
      status?: Rider['status'];
      openingFloatPkr?: number;
    };

    if (status === 'OFF_DUTY' && (rider.assignedOrderIds?.length ?? 0) > 0) {
      res.status(409).json({
        error: 'RIDER_HAS_ACTIVE_ORDERS',
        message: 'Cannot mark rider OFF_DUTY while they have active delivery orders.',
      });
      return;
    }

    if (name?.trim()) rider.name = name.trim();
    if (phone?.trim()) rider.phone = phone.trim();
    if (bikePlate !== undefined) rider.bikePlate = bikePlate.trim().toUpperCase() || undefined;
    if (zone !== undefined) rider.zone = zone.trim() || undefined;
    if (status && ['AVAILABLE', 'ON_DELIVERY', 'SETTLED', 'OFF_DUTY'].includes(status)) {
      rider.status = status;
    }
    if (typeof openingFloatPkr === 'number' && Number.isFinite(openingFloatPkr)) {
      rider.openingFloatPaisa = Math.max(0, Math.round(openingFloatPkr * 100));
    }

    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'RIDER_UPDATED',
      `Updated rider ${rider.name} (status: ${rider.status}).`
    );
    deps.saveDb();
    res.json({ rider, context: deps.getPublicContext() });
  });

  // Delete a rider (only if no active orders or unsettled COD)
  router.delete('/riders/:id', (req: Request, res: Response) => {
    const db = deps.getDb();
    const idx = db.riders.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'RIDER_NOT_FOUND', message: 'Rider not found.' });
      return;
    }
    const rider = db.riders[idx];
    if ((rider.assignedOrderIds?.length ?? 0) > 0 || rider.codCollectedPaisa > 0) {
      res.status(409).json({
        error: 'RIDER_UNSETTLED',
        message: 'Settle active orders and COD cash before deleting this rider.',
      });
      return;
    }
    db.riders.splice(idx, 1);
    const actor = deps.getCurrentUser();
    deps.addAudit(
      actor?.name ?? 'Manager',
      actor?.role ?? 'MANAGER',
      'RIDER_DELETED',
      `Removed delivery rider ${rider.name} (${rider.phone}).`
    );
    deps.saveDb();
    res.json({ deletedId: rider.id, context: deps.getPublicContext() });
  });

  // Auto-assign the best available rider to a single delivery order
  router.post('/auto-assign', (req: Request, res: Response) => {
    const db = deps.getDb();
    const { orderId, etaMinutes, allowBusyFallback = true } = req.body as {
      orderId?: string;
      etaMinutes?: number;
      allowBusyFallback?: boolean;
    };
    const order = db.orders.find((o) => o.id === orderId);
    if (!order) {
      res.status(404).json({ error: 'ORDER_NOT_FOUND', message: 'Order not found.' });
      return;
    }
    if (order.riderId) {
      res.status(409).json({ error: 'ALREADY_ASSIGNED', message: `Order ${order.orderNumber} already has a rider assigned.` });
      return;
    }

    const selection = pickBestAvailableRider(db.riders, {
      preferredZone: order.deliveryZone,
      allowBusyFallback,
    });
    if (!selection) {
      res.status(409).json({
        error: 'NO_RIDERS_AVAILABLE',
        message: 'No available riders found. Add a rider or mark an off-duty rider as Available.',
      });
      return;
    }

    const cust = order.customerId ? db.customers.find((c) => c.id === order.customerId) : undefined;
    const actor = deps.getCurrentUser();
    const assignment = assignRiderToOrder({
      order,
      rider: selection.rider,
      autoAssigned: true,
      etaMinutes:
        typeof etaMinutes === 'number' && etaMinutes > 0
          ? Math.max(5, Math.min(180, Math.round(etaMinutes)))
          : undefined,
      actorName: actor?.name ?? 'Smart Dispatch',
      actorRole: actor?.role ?? 'CASHIER',
      customerPhone: cust?.phone,
      addAudit: deps.addAudit,
      queueSendqon: deps.queueSendqon,
    });

    deps.saveDb();
    res.json({
      assignment,
      reason: selection.reason,
      context: deps.getPublicContext(),
    });
  });

  // Batch auto-assign all unassigned active DELIVERY orders
  router.post('/auto-assign-all', (req: Request, res: Response) => {
    const db = deps.getDb();
    const { etaMinutes, allowBusyFallback = true } = (req.body || {}) as {
      etaMinutes?: number;
      allowBusyFallback?: boolean;
    };

    const unassigned = db.orders.filter(
      (o) =>
        o.channel === 'DELIVERY' &&
        !o.riderId &&
        o.status !== 'VOIDED' &&
        o.status !== 'REFUNDED'
    );

    const assignedResults: Array<{
      orderId: string;
      orderNumber: string;
      riderName: string;
      reason: string;
    }> = [];

    const actor = deps.getCurrentUser();
    for (const order of unassigned) {
      const selection = pickBestAvailableRider(db.riders, {
        preferredZone: order.deliveryZone,
        allowBusyFallback,
      });
      if (!selection) break;
      const cust = order.customerId ? db.customers.find((c) => c.id === order.customerId) : undefined;
      assignRiderToOrder({
        order,
        rider: selection.rider,
        autoAssigned: true,
        etaMinutes:
        typeof etaMinutes === 'number' && etaMinutes > 0
          ? Math.max(5, Math.min(180, Math.round(etaMinutes)))
          : undefined,
        actorName: actor?.name ?? 'Smart Dispatch',
        actorRole: actor?.role ?? 'CASHIER',
        customerPhone: cust?.phone,
        addAudit: deps.addAudit,
        queueSendqon: deps.queueSendqon,
      });
      assignedResults.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        riderName: selection.rider.name,
        reason: selection.reason,
      });
    }

    if (assignedResults.length > 0) {
      deps.saveDb();
    }

    res.json({
      totalUnassignedFound: unassigned.length,
      assignedCount: assignedResults.length,
      assignments: assignedResults,
      context: deps.getPublicContext(),
    });
  });

  return router;
}
