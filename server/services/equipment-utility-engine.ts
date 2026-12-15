import { DurableTenantStore } from './durable-module-store.ts';
import crypto from 'crypto';
import type { RektrsDatabase } from '../seed.ts';

export type AssetCategory =
  | 'REFRIGERATION'
  | 'COOKING_LINE'
  | 'HVAC_EXHAUST'
  | 'GENERATOR_UPS'
  | 'POS_HARDWARE'
  | 'WATER_FILTRATION';

export type AssetStatus = 'OPERATIONAL' | 'NEEDS_SERVICE' | 'OUT_OF_ORDER' | 'RETIRED';

export type TicketType = 'PREVENTIVE' | 'BREAKDOWN' | 'CALIBRATION' | 'WARRANTY_CLAIM';
export type TicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type TicketStatus = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';

export type UtilityType = 'ELECTRICITY_KWH' | 'GAS_MMBTU_KG' | 'DIESEL_LITERS' | 'WATER_UNITS';

export const UTILITY_LABELS: Record<UtilityType, { label: string; unit: string }> = {
  ELECTRICITY_KWH: { label: 'Electricity (WAPDA / MEPCO)', unit: 'kWh' },
  GAS_MMBTU_KG: { label: 'Gas / LPG Cylinders', unit: 'kg/unit' },
  DIESEL_LITERS: { label: 'Generator Diesel', unit: 'Liters' },
  WATER_UNITS: { label: 'Water Supply / RO Plant', unit: 'Units' },
};

export interface KitchenAssetRecord {
  id: string;
  assetTag: string;
  name: string;
  category: AssetCategory;
  location: string;
  serialNumber: string;
  vendorName: string;
  vendorPhone: string;
  purchaseCostPaisa: number;
  serviceIntervalDays: number;
  lastServicedAt: string;
  nextServiceDueAt: string;
  warrantyExpiresAt?: string;
  status: AssetStatus;
  createdAt: string;
}

export interface MaintenanceTicketRecord {
  id: string;
  ticketNumber: string;
  assetId: string;
  assetName: string;
  type: TicketType;
  priority: TicketPriority;
  description: string;
  technicianName: string;
  status: TicketStatus;
  costPaisa: number;
  downtimeMinutes: number;
  resolutionNotes?: string;
  paymentSource?: 'CASH' | 'AP';
  journalId?: string;
  createdBy: string;
  createdAt: string;
  completedAt?: string;
}

export interface UtilityMeterReadingRecord {
  id: string;
  utilityType: UtilityType;
  meterName: string;
  readingDate: string;
  previousReading: number;
  currentReading: number;
  consumedUnits: number;
  unitRatePaisa: number;
  totalCostPaisa: number;
  meterReset: boolean;
  loggedBy: string;
  notes?: string;
  createdAt: string;
}

export interface PreventiveAlertItem {
  assetId: string;
  assetTag: string;
  assetName: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  alertType: 'OUT_OF_ORDER' | 'SERVICE_OVERDUE' | 'SERVICE_DUE_SOON' | 'WARRANTY_EXPIRING';
  message: string;
  dueDate?: string;
}

export interface TenantEquipmentUtilityState {
  assets: KitchenAssetRecord[];
  tickets: MaintenanceTicketRecord[];
  utilityReadings: UtilityMeterReadingRecord[];
}

const stores = new DurableTenantStore<TenantEquipmentUtilityState>('equipment_utility');

export function getTenantEquipmentUtilityState(tenantId: string): TenantEquipmentUtilityState {
  let state = stores.get(tenantId);
  if (!state) {
    state = {
      assets: [],
      tickets: [],
      utilityReadings: [],
    };
    stores.set(tenantId, state);
    state = stores.get(tenantId)!;
  }
  return state;
}

function addDaysIso(baseIso: string, days: number): string {
  const dt = new Date(baseIso);
  if (Number.isNaN(dt.getTime())) {
    return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  }
  return new Date(dt.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

export function registerKitchenAsset(
  state: TenantEquipmentUtilityState,
  payload: {
    name: string;
    category: AssetCategory;
    location?: string;
    serialNumber?: string;
    vendorName?: string;
    vendorPhone?: string;
    purchaseCostPaisa?: number;
    serviceIntervalDays?: number;
    lastServicedAt?: string;
    warrantyExpiresAt?: string;
  }
): { ok: true; asset: KitchenAssetRecord } | { ok: false; error: string; message: string } {
  const name = String(payload.name || '').trim();
  const validCategories: AssetCategory[] = [
    'REFRIGERATION',
    'COOKING_LINE',
    'HVAC_EXHAUST',
    'GENERATOR_UPS',
    'POS_HARDWARE',
    'WATER_FILTRATION',
  ];
  if (!name || !validCategories.includes(payload.category)) {
    return { ok: false, error: 'INVALID_ASSET', message: 'Valid asset name and category are required.' };
  }

  const serviceIntervalDays = Math.max(7, Math.min(365, Math.round(Number(payload.serviceIntervalDays) || 90)));
  const purchaseCostPaisa = Math.max(0, Math.round(Number(payload.purchaseCostPaisa) || 0));
  const lastServicedAt = payload.lastServicedAt && /^\d{4}-\d{2}-\d{2}/.test(payload.lastServicedAt)
    ? payload.lastServicedAt.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const nextServiceDueAt = addDaysIso(lastServicedAt, serviceIntervalDays);

  const asset: KitchenAssetRecord = {
    id: `ast-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    assetTag: `AST-${String(state.assets.length + 1).padStart(3, '0')}`,
    name,
    category: payload.category,
    location: String(payload.location || 'Main Kitchen').trim(),
    serialNumber: String(payload.serialNumber || 'N/A').trim(),
    vendorName: String(payload.vendorName || 'Local Authorized Technician').trim(),
    vendorPhone: String(payload.vendorPhone || '').trim(),
    purchaseCostPaisa,
    serviceIntervalDays,
    lastServicedAt,
    nextServiceDueAt,
    warrantyExpiresAt: payload.warrantyExpiresAt ? payload.warrantyExpiresAt.slice(0, 10) : undefined,
    status: 'OPERATIONAL',
    createdAt: new Date().toISOString(),
  };

  state.assets.unshift(asset);
  return { ok: true, asset };
}

export function updateKitchenAssetStatus(
  state: TenantEquipmentUtilityState,
  assetId: string,
  status: AssetStatus
): { ok: true; asset: KitchenAssetRecord } | { ok: false; error: string; message: string } {
  const valid: AssetStatus[] = ['OPERATIONAL', 'NEEDS_SERVICE', 'OUT_OF_ORDER', 'RETIRED'];
  if (!valid.includes(status)) {
    return { ok: false, error: 'INVALID_STATUS', message: 'Unsupported asset status.' };
  }
  const asset = state.assets.find((a) => a.id === assetId);
  if (!asset) return { ok: false, error: 'ASSET_NOT_FOUND', message: 'Kitchen asset not found.' };
  asset.status = status;
  return { ok: true, asset };
}

export function createMaintenanceTicket(
  state: TenantEquipmentUtilityState,
  payload: {
    assetId: string;
    type: TicketType;
    priority: TicketPriority;
    description: string;
    technicianName?: string;
    createdBy: string;
  }
): { ok: true; ticket: MaintenanceTicketRecord } | { ok: false; error: string; message: string } {
  const asset = state.assets.find((a) => a.id === payload.assetId);
  if (!asset) {
    return { ok: false, error: 'ASSET_NOT_FOUND', message: 'Referenced kitchen asset not found.' };
  }
  const description = String(payload.description || '').trim();
  if (!description) {
    return { ok: false, error: 'DESCRIPTION_REQUIRED', message: 'Issue or service description is required.' };
  }

  const ticket: MaintenanceTicketRecord = {
    id: `mnt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    ticketNumber: `MNT-${String(state.tickets.length + 101)}`,
    assetId: asset.id,
    assetName: `${asset.assetTag} — ${asset.name}`,
    type: payload.type || 'BREAKDOWN',
    priority: payload.priority || 'MEDIUM',
    description,
    technicianName: String(payload.technicianName || asset.vendorName || 'In-House Tech').trim(),
    status: 'OPEN',
    costPaisa: 0,
    downtimeMinutes: 0,
    createdBy: payload.createdBy || 'Manager',
    createdAt: new Date().toISOString(),
  };

  if (ticket.type === 'BREAKDOWN' && ticket.priority === 'CRITICAL') {
    asset.status = 'OUT_OF_ORDER';
  } else if (asset.status === 'OPERATIONAL') {
    asset.status = 'NEEDS_SERVICE';
  }

  state.tickets.unshift(ticket);
  return { ok: true, ticket };
}

export function completeMaintenanceTicket(
  state: TenantEquipmentUtilityState,
  db: RektrsDatabase,
  ticketId: string,
  payload: {
    costPaisa: number;
    downtimeMinutes?: number;
    resolutionNotes: string;
    paymentSource?: 'CASH' | 'AP';
    completedBy: string;
  }
): { ok: true; ticket: MaintenanceTicketRecord; journalId?: string } | { ok: false; error: string; message: string } {
  const ticket = state.tickets.find((t) => t.id === ticketId);
  if (!ticket) return { ok: false, error: 'TICKET_NOT_FOUND', message: 'Maintenance ticket not found.' };
  if (ticket.status === 'COMPLETED') {
    return { ok: false, error: 'ALREADY_COMPLETED', message: 'Maintenance ticket is already completed.' };
  }

  const resolutionNotes = String(payload.resolutionNotes || '').trim();
  if (!resolutionNotes) {
    return { ok: false, error: 'RESOLUTION_REQUIRED', message: 'Resolution notes are required to close ticket.' };
  }

  const costPaisa = Math.max(0, Math.round(Number(payload.costPaisa) || 0));
  const downtimeMinutes = Math.max(0, Math.round(Number(payload.downtimeMinutes) || 0));
  const paymentSource: 'CASH' | 'AP' = payload.paymentSource === 'AP' ? 'AP' : 'CASH';
  const todayIso = new Date().toISOString().slice(0, 10);

  ticket.status = 'COMPLETED';
  ticket.costPaisa = costPaisa;
  ticket.downtimeMinutes = downtimeMinutes;
  ticket.resolutionNotes = resolutionNotes;
  ticket.paymentSource = paymentSource;
  ticket.completedAt = new Date().toISOString();

  // Advance asset service schedule and restore operational status
  const asset = state.assets.find((a) => a.id === ticket.assetId);
  if (asset && asset.status !== 'RETIRED') {
    asset.lastServicedAt = todayIso;
    asset.nextServiceDueAt = addDaysIso(todayIso, asset.serviceIntervalDays);
    asset.status = 'OPERATIONAL';
  }

  let journalId: string | undefined;
  if (costPaisa > 0) {
    journalId = `jrn-mnt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const creditCode = paymentSource === 'AP' ? '2000' : '1000';
    const creditName = paymentSource === 'AP' ? 'Accounts Payable — Maintenance Vendors' : 'Cash & Bank';

    db.journals.unshift({
      id: journalId,
      ref: ticket.ticketNumber,
      sourceModule: 'EQUIPMENT_MAINTENANCE',
      createdAt: new Date().toISOString(),
      description: `Equipment Maintenance (${ticket.assetName}): ${resolutionNotes}`,
      balanced: true,
      lines: [
        {
          accountCode: '5310',
          accountName: 'Equipment Repair & Maintenance Expense',
          debitPaisa: costPaisa,
          creditPaisa: 0,
        },
        {
          accountCode: creditCode,
          accountName: creditName,
          debitPaisa: 0,
          creditPaisa: costPaisa,
        },
      ],
    });
    ticket.journalId = journalId;
  }

  return { ok: true, ticket, journalId };
}

export function logUtilityMeterReading(
  state: TenantEquipmentUtilityState,
  payload: {
    utilityType: UtilityType;
    meterName: string;
    readingDate?: string;
    previousReading: number;
    currentReading: number;
    unitRatePaisa: number;
    meterReset?: boolean;
    loggedBy: string;
    notes?: string;
  }
): { ok: true; reading: UtilityMeterReadingRecord } | { ok: false; error: string; message: string } {
  const meterName = String(payload.meterName || '').trim();
  const prev = Number(payload.previousReading);
  const curr = Number(payload.currentReading);
  const unitRatePaisa = Math.max(0, Math.round(Number(payload.unitRatePaisa) || 0));
  const meterReset = Boolean(payload.meterReset);

  if (!UTILITY_LABELS[payload.utilityType] || !meterName || !Number.isFinite(prev) || !Number.isFinite(curr) || prev < 0 || curr < 0) {
    return {
      ok: false,
      error: 'INVALID_METER_READING',
      message: 'Valid utilityType, meterName, and non-negative previous/current readings are required.',
    };
  }

  if (!meterReset && curr < prev) {
    return {
      ok: false,
      error: 'READING_ROLLBACK_BLOCKED',
      message: 'Current reading cannot be lower than previous reading unless meterReset is enabled.',
    };
  }

  const consumedUnits = meterReset ? Number(curr.toFixed(2)) : Number((curr - prev).toFixed(2));
  const totalCostPaisa = Math.round(consumedUnits * unitRatePaisa);

  const reading: UtilityMeterReadingRecord = {
    id: `utl-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    utilityType: payload.utilityType,
    meterName,
    readingDate: payload.readingDate && /^\d{4}-\d{2}-\d{2}/.test(payload.readingDate)
      ? payload.readingDate.slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    previousReading: prev,
    currentReading: curr,
    consumedUnits,
    unitRatePaisa,
    totalCostPaisa,
    meterReset,
    loggedBy: payload.loggedBy || 'Supervisor',
    notes: payload.notes ? String(payload.notes).trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  state.utilityReadings.unshift(reading);
  return { ok: true, reading };
}

export function computePreventiveAlerts(
  state: TenantEquipmentUtilityState,
  nowMs: number = Date.now()
): PreventiveAlertItem[] {
  const alerts: PreventiveAlertItem[] = [];
  const dayMs = 86_400_000;

  for (const a of state.assets) {
    if (a.status === 'RETIRED') continue;

    if (a.status === 'OUT_OF_ORDER') {
      alerts.push({
        assetId: a.id,
        assetTag: a.assetTag,
        assetName: a.name,
        severity: 'CRITICAL',
        alertType: 'OUT_OF_ORDER',
        message: `${a.name} (${a.location}) is currently OUT OF ORDER.`,
      });
    }

    const dueMs = new Date(`${a.nextServiceDueAt}T00:00:00Z`).getTime();
    if (!Number.isNaN(dueMs)) {
      const daysUntilDue = Math.ceil((dueMs - nowMs) / dayMs);
      if (daysUntilDue < 0) {
        alerts.push({
          assetId: a.id,
          assetTag: a.assetTag,
          assetName: a.name,
          severity: 'CRITICAL',
          alertType: 'SERVICE_OVERDUE',
          message: `Preventive service overdue by ${Math.abs(daysUntilDue)} day(s).`,
          dueDate: a.nextServiceDueAt,
        });
      } else if (daysUntilDue <= 7) {
        alerts.push({
          assetId: a.id,
          assetTag: a.assetTag,
          assetName: a.name,
          severity: 'WARNING',
          alertType: 'SERVICE_DUE_SOON',
          message: `Preventive service due in ${daysUntilDue} day(s).`,
          dueDate: a.nextServiceDueAt,
        });
      }
    }

    if (a.warrantyExpiresAt) {
      const wMs = new Date(`${a.warrantyExpiresAt}T00:00:00Z`).getTime();
      if (!Number.isNaN(wMs)) {
        const daysLeft = Math.ceil((wMs - nowMs) / dayMs);
        if (daysLeft >= 0 && daysLeft <= 30) {
          alerts.push({
            assetId: a.id,
            assetTag: a.assetTag,
            assetName: a.name,
            severity: 'INFO',
            alertType: 'WARRANTY_EXPIRING',
            message: `Vendor warranty expires in ${daysLeft} day(s) (${a.warrantyExpiresAt}).`,
            dueDate: a.warrantyExpiresAt,
          });
        }
      }
    }
  }

  return alerts;
}
