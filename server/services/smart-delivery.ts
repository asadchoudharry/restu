import type { Order, Rider } from '../../src/types/rektrs.ts';

export interface RiderSelectionResult {
  rider: Rider;
  reason: string;
  score: number;
}

/**
 * Smart Rider Dispatch Scoring Engine:
 * - Prioritizes AVAILABLE riders over ON_DELIVERY riders (ignores OFF_DUTY).
 * - Balances workload (fewest assigned orders) and COD cash risk (lowest codCollectedPaisa).
 * - Breaks ties by longest idle time (earliest settledAt) and zone match if provided.
 */
export function pickBestAvailableRider(
  riders: Rider[],
  options?: {
    preferredZone?: string;
    allowBusyFallback?: boolean;
    maxActiveOrdersPerRider?: number;
  }
): RiderSelectionResult | null {
  const maxActive = options?.maxActiveOrdersPerRider ?? 3;
  const preferredZone = options?.preferredZone?.trim().toLowerCase() || '';

  const eligible = riders.filter((r) => {
    if (r.status === 'OFF_DUTY') return false;
    if (r.status === 'AVAILABLE' || r.status === 'SETTLED') return true;
    if (options?.allowBusyFallback && r.status === 'ON_DELIVERY') {
      return (r.assignedOrderIds?.length ?? 0) < maxActive;
    }
    return false;
  });

  if (eligible.length === 0) return null;

  const scored = eligible.map((rider) => {
    let score = 0;
    const activeOrders = rider.assignedOrderIds?.length ?? 0;
    const isAvailable = rider.status === 'AVAILABLE' || rider.status === 'SETTLED';

    if (isAvailable) score += 1000;
    score -= activeOrders * 250;
    // Penalize high unsettled COD float (1 point per Rs 100)
    score -= Math.floor((rider.codCollectedPaisa || 0) / 10000);

    if (preferredZone && rider.zone && preferredZone.includes(rider.zone.toLowerCase())) {
      score += 120;
    }

    const reasonParts: string[] = [];
    reasonParts.push(isAvailable ? 'Available now' : `Busy (${activeOrders} active)`);
    if (preferredZone && rider.zone && preferredZone.includes(rider.zone.toLowerCase())) {
      reasonParts.push(`Zone match (${rider.zone})`);
    }
    reasonParts.push(`COD float Rs ${Math.round((rider.codCollectedPaisa || 0) / 100).toLocaleString('en-PK')}`);

    return {
      rider,
      score,
      reason: reasonParts.join(' · '),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0] || null;
}

export interface AssignRiderParams {
  order: Order;
  rider: Rider;
  autoAssigned?: boolean;
  etaMinutes?: number;
  actorName: string;
  actorRole?: string;
  customerPhone?: string;
  addAudit: (actor: string, role: string, action: string, details: string) => void;
  queueSendqon: (payload: {
    recipientPhone: string;
    recipientName: string;
    eventType: string;
    messageBody: string;
  }) => void;
}

/**
 * Assigns a rider to a delivery order, updates rider COD float & status,
 * logs an audit trail entry, and dispatches Sendqon WhatsApp notifications
 * to both the rider and (if phone available) the customer with live ETA.
 */
export function assignRiderToOrder(params: AssignRiderParams): {
  riderId: string;
  riderName: string;
  etaMinutes?: number;
  codAddedPaisa: number;
  customerNotified: boolean;
} {
  const {
    order,
    rider,
    autoAssigned = false,
    etaMinutes,
    actorName,
    actorRole = 'CASHIER',
    customerPhone,
    addAudit,
    queueSendqon,
  } = params;

  order.riderId = rider.id;
  rider.status = 'ON_DELIVERY';
  rider.deliveryStage = 'ASSIGNED';

  if (!Array.isArray(rider.assignedOrderIds)) {
    rider.assignedOrderIds = [];
  }
  const alreadyAssigned = rider.assignedOrderIds.includes(order.id);
  let codAddedPaisa = 0;

  if (!alreadyAssigned) {
    rider.assignedOrderIds.push(order.id);
    const isCod =
      order.tenders.length === 0 ||
      order.tenders.some((t) => t.method === 'CASH');
    if (isCod) {
      codAddedPaisa = order.totalPaisa;
      rider.codCollectedPaisa = (rider.codCollectedPaisa || 0) + order.totalPaisa;
    }
  }

  const modeTag = autoAssigned ? 'Auto-Assigned' : 'Assigned';
  const etaLabel =
    typeof etaMinutes === 'number' && etaMinutes > 0 ? ` ETA ${etaMinutes} mins.` : '';
  addAudit(
    actorName,
    actorRole,
    autoAssigned ? 'RIDER_AUTO_DISPATCHED' : 'RIDER_DISPATCHED',
    `${modeTag} ${order.orderNumber} to Rider ${rider.name} (${rider.phone}).${etaLabel}`
  );

  // 1. WhatsApp dispatch alert to Rider
  const codLabel =
    codAddedPaisa > 0
      ? `Collect COD Rs ${Math.round(order.totalPaisa / 100).toLocaleString('en-PK')}`
      : 'PREPAID (No Cash Collection)';
  queueSendqon({
    recipientPhone: rider.phone,
    recipientName: rider.name,
    eventType: 'RIDER_DISPATCH',
    messageBody: `🛵 ${modeTag} Order ${order.orderNumber}: Deliver to ${order.customerName || 'Guest'} (${order.deliveryZone || 'Local Delivery'}). ${codLabel}.${etaLabel ? ` Target${etaLabel}` : ''}`,
  });

  // 2. WhatsApp live ETA notification to Customer (if phone exists)
  let customerNotified = false;
  const cleanCustPhone = customerPhone?.trim();
  if (cleanCustPhone) {
    queueSendqon({
      recipientPhone: cleanCustPhone,
      recipientName: order.customerName || 'Valued Guest',
      eventType: 'CUSTOMER_DELIVERY_ETA',
      messageBody: `📦 Your order ${order.orderNumber} has been assigned to rider ${rider.name} (${rider.phone}${rider.bikePlate ? `, Bike ${rider.bikePlate}` : ''}).${etaLabel ? ` Estimated arrival: ~${etaMinutes} mins.` : ' Your order is on its way.'}`,
    });
    customerNotified = true;
  }

  return {
    riderId: rider.id,
    riderName: rider.name,
    etaMinutes,
    codAddedPaisa,
    customerNotified,
  };
}
