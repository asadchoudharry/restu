import type { OrderItem } from '../types/rektrs.ts';

export interface PoleDisplayState {
  tenantId: string;
  branchName: string;
  currency: string;
  mode: 'IDLE' | 'CART' | 'PAID';
  items: Array<{
    lineId: string;
    name: string;
    urduName?: string;
    qty: number;
    unitPricePaisa: number;
    modifiers: string[];
  }>;
  subtotalPaisa: number;
  discountPaisa: number;
  cashTaxPaisa: number;
  digitalTaxPaisa: number;
  /** Configured rates only; 0/absent = no tax, show no percentage. */
  cashTaxBps?: number;
  digitalTaxBps?: number;
  totalCashPaisa: number;
  totalDigitalPaisa: number;
  paidTotalPaisa?: number;
  changeDuePaisa?: number;
  orderNumber?: string;
  customerName?: string;
  updatedAt: string;
}

const CHANNEL_PREFIX = 'rektrs_pole_display_v31_';
const STORAGE_PREFIX = 'rektrs_pole_last_state_';

export function buildPoleChannelName(tenantId: string): string {
  return `${CHANNEL_PREFIX}${tenantId || 'rektrs-flagship'}`;
}

export function broadcastPoleDisplayState(state: PoleDisplayState): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${state.tenantId}`, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const ch = new BroadcastChannel(buildPoleChannelName(state.tenantId));
      ch.postMessage(state);
      ch.close();
    } catch {
      // ignore channel error
    }
  }
}

export function loadLastPoleDisplayState(tenantId: string): PoleDisplayState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${tenantId}`);
    if (!raw) return null;
    return JSON.parse(raw) as PoleDisplayState;
  } catch {
    return null;
  }
}

export function mapCartItemsForPole(items: OrderItem[]): PoleDisplayState['items'] {
  return items.map((it) => ({
    lineId: it.lineId,
    name: it.name,
    urduName: it.urduName,
    qty: it.qty,
    unitPricePaisa: it.unitPricePaisa,
    modifiers: it.modifiers.map((m) => m.label),
  }));
}
