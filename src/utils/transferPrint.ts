/**
 * Stock transfer challan printing — one shared path for every surface that
 * lists transfers (Warehouse ERP console, Enterprise Suite, future screens).
 * A4 goes through the tenant A4 template (printA4TableDocument); thermal
 * goes direct to the paired ESC/POS printer via the hardware hub, with no
 * OS/PDF dialog (silent print rule).
 */
import {
  hardwareHub,
  resolveReceiptPrinter,
  stockTransferStatusLabel,
  type EscPosJob,
  type StockTransferChallanParams,
} from '../lib/hardware-hub.ts';
import type { KitchenProfile, PrinterProfile, PrintRoutingConfig, StockMovement } from '../types/rektrs.ts';
import { formatPKR } from './money.ts';
import { printA4TableDocument, type A4TableDocument } from './printDocument.ts';

export { stockTransferStatusLabel };

export interface TransferPrintWarehouse {
  id: string;
  code?: string;
  name?: string;
}

export interface TransferPrintLine {
  ingredientName: string;
  unit: string;
  requestedQty: number;
  issuedQty?: number;
  receivedQty?: number;
  unitCostPaisa?: number;
  lotNumber?: string;
}

/** Structural shape so both WarehouseTransferOrder and lighter API payloads print. */
export interface TransferPrintOrder {
  transferNo: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  kind?: string;
  status: string;
  lines: TransferPrintLine[];
  totalValuePaisa: number;
  requestedBy?: string;
  approvedBy?: string;
  issuedBy?: string;
  receivedBy?: string;
  createdAt?: string;
  journalId?: string;
  issueJournalId?: string;
}

/** Human label for a movement type — issue, return and transfer stay distinct on paper. */
export function stockMovementTypeLabel(kind?: string): string {
  switch (String(kind || '').toUpperCase()) {
    case 'RETURN_TO_MAIN':
    case 'STOCK_RETURN':
      return 'Stock Return';
    case 'INTER_BRANCH':
    case 'STOCK_TRANSFER':
      return 'Stock Transfer';
    case 'GOODS_RECEIPT':
      return 'Goods Receipt';
    case 'RETURN_TO_VENDOR':
      return 'Return to Vendor';
    case 'PRODUCTION':
      return 'Production';
    case 'KITCHEN_REQUISITION':
    case 'STOCK_ISSUE':
    default:
      return 'Stock Issue';
  }
}

/** Direction for a transfer note: return notes are RETURN, received is IN, everything else OUT. */
export function stockTransferDirection(transfer: {
  kind?: string;
  status: string;
}): 'OUT' | 'IN' | 'RETURN' {
  if (String(transfer.kind || '').toUpperCase() === 'RETURN_TO_MAIN') return 'RETURN';
  if (String(transfer.status || '').toUpperCase() === 'RECEIVED') return 'IN';
  return 'OUT';
}

export function stockDirectionLabel(direction: 'OUT' | 'IN' | 'RETURN'): string {
  return direction === 'IN'
    ? 'STOCK IN (Received)'
    : direction === 'RETURN'
      ? 'STOCK RETURN (Wapas)'
      : 'STOCK OUT (Issued)';
}

/** Selected POS/receipt printer from tenant Hardware routing settings. */
export function receiptPrinterFor(ctx?: {
  enterpriseProfile?: {
    printers?: PrinterProfile[];
    printRouting?: PrintRoutingConfig;
    kitchens?: KitchenProfile[];
  } | null;
} | null): PrinterProfile | null {
  return resolveReceiptPrinter(
    ctx?.enterpriseProfile?.printers,
    ctx?.enterpriseProfile?.printRouting,
    ctx?.enterpriseProfile?.kitchens
  );
}

/** "Kitchen Warehouse (WH-KITCHEN)" — never a raw warehouse id when the warehouse is known. */
export function resolveWarehouseLabel(
  warehouseId: string,
  warehouses?: TransferPrintWarehouse[] | null
): string {
  const wh = (warehouses || []).find((w) => w.id === warehouseId);
  if (!wh) return warehouseId;
  if (wh.name && wh.code) return `${wh.name} (${wh.code})`;
  return wh.name || wh.code || warehouseId;
}

export function buildStockTransferChallanParams(
  transfer: TransferPrintOrder,
  warehouses?: TransferPrintWarehouse[] | null,
  branchName?: string
): StockTransferChallanParams {
  return {
    branchName: branchName || '',
    transferNo: transfer.transferNo,
    kind: stockMovementTypeLabel(transfer.kind),
    status: transfer.status,
    title:
      transfer.kind === 'RETURN_TO_MAIN'
        ? 'STOCK RETURN NOTE'
        : transfer.kind === 'INTER_BRANCH'
          ? 'STOCK TRANSFER NOTE'
          : 'STOCK ISSUE NOTE',
    direction: stockTransferDirection(transfer),
    approvedBy: transfer.approvedBy,
    journalId: transfer.journalId || transfer.issueJournalId,
    fromWarehouseLabel: resolveWarehouseLabel(transfer.fromWarehouseId, warehouses),
    toWarehouseLabel: resolveWarehouseLabel(transfer.toWarehouseId, warehouses),
    requestedBy: transfer.requestedBy,
    issuedBy: transfer.issuedBy,
    receivedBy: transfer.receivedBy,
    createdAt: transfer.createdAt,
    lines: (transfer.lines || []).map((line) => ({
      ingredientName: line.ingredientName,
      unit: line.unit,
      requestedQty: line.requestedQty,
      issuedQty: line.issuedQty,
      receivedQty: line.receivedQty,
      unitCostPaisa: line.unitCostPaisa,
      lotNumber: line.lotNumber,
    })),
    totalValuePaisa: transfer.totalValuePaisa || 0,
  };
}

function formatQty(qty: number | undefined): string {
  const n = Number(qty) || 0;
  return n === 0 ? '—' : String(Number(n.toFixed(3)));
}

export function buildStockTransferA4Document(
  transfer: TransferPrintOrder,
  warehouses?: TransferPrintWarehouse[] | null,
  branchName?: string
): A4TableDocument {
  const params = buildStockTransferChallanParams(transfer, warehouses, branchName);
  return {
    title: params.title
      ? params.title.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
      : 'Stock Transfer Challan',
    subtitle: `${transfer.transferNo} · ${stockDirectionLabel(params.direction || 'OUT')} · ${stockTransferStatusLabel(transfer.status)}`,
    meta: [
      ['Reference', transfer.transferNo],
      ['Direction', stockDirectionLabel(params.direction || 'OUT')],
      ['Status', stockTransferStatusLabel(transfer.status)],
      ['Type', stockMovementTypeLabel(transfer.kind)],
      ['From', params.fromWarehouseLabel],
      ['To', params.toWarehouseLabel],
      ['Requested By', transfer.requestedBy || ''],
      ['Approved By', transfer.approvedBy || ''],
      ['Issued By', transfer.issuedBy || ''],
      ['Received By', transfer.receivedBy || ''],
      ['Ledger Journal', transfer.journalId || transfer.issueJournalId || ''],
      ['Date / Time', transfer.createdAt ? new Date(transfer.createdAt).toLocaleString('en-PK') : ''],
      ['Branch', branchName || ''],
    ],
    columns: [
      { label: '#' },
      { label: 'Ingredient' },
      { label: 'Unit', align: 'center' },
      { label: 'Requested', align: 'right' },
      { label: 'Issued', align: 'right' },
      { label: 'Received', align: 'right' },
      { label: 'Unit Cost', align: 'right' },
      { label: 'Line Value', align: 'right' },
    ],
    rows: (transfer.lines || []).map((line, idx) => [
      idx + 1,
      line.lotNumber ? `${line.ingredientName} (Lot ${line.lotNumber})` : line.ingredientName,
      line.unit,
      formatQty(line.requestedQty),
      formatQty(line.issuedQty),
      formatQty(line.receivedQty),
      line.unitCostPaisa ? formatPKR(line.unitCostPaisa) : '—',
      line.unitCostPaisa
        ? formatPKR(Math.round((Number(line.requestedQty) || 0) * line.unitCostPaisa))
        : '—',
    ]),
    totals: [['Total Value', formatPKR(transfer.totalValuePaisa || 0)]],
    notes: 'Issued By: ______________________        Received By: ______________________',
    emptyText: 'This transfer has no lines.',
  };
}

/** A4 challan through the tenant A4 template. Returns false outside a browser. */
export function printStockTransferA4(
  transfer: TransferPrintOrder,
  warehouses?: TransferPrintWarehouse[] | null,
  branchName?: string
): boolean {
  return printA4TableDocument(buildStockTransferA4Document(transfer, warehouses, branchName));
}

/** Thermal challan direct to the paired printer — no print dialog, job recorded either way. */
export async function printStockTransferThermal(
  transfer: TransferPrintOrder,
  warehouses?: TransferPrintWarehouse[] | null,
  branchName?: string,
  printer?: PrinterProfile | null
): Promise<EscPosJob> {
  return hardwareHub.printStockTransferChallan(
    buildStockTransferChallanParams(transfer, warehouses, branchName),
    { printer }
  );
}

/** Movement receipt params — same challan design, direction and reference front and centre. */
export function buildStockMovementReceiptParams(
  movement: StockMovement,
  branchName?: string
): StockTransferChallanParams {
  return {
    branchName: branchName || '',
    transferNo: movement.reference,
    kind: stockMovementTypeLabel(movement.movementType),
    status: movement.status,
    title: 'STOCK MOVEMENT RECEIPT',
    direction: movement.direction,
    fromWarehouseLabel: movement.fromLabel,
    toWarehouseLabel: movement.toLabel,
    requestedBy: movement.requestedBy,
    approvedBy: movement.approvedBy,
    issuedBy: movement.issuedBy,
    receivedBy: movement.receivedBy,
    journalId: movement.journalId,
    createdAt: movement.createdAt,
    lines: (movement.lines || []).map((line) => ({
      ingredientName: line.ingredientName,
      unit: line.unit,
      requestedQty: line.qty,
      issuedQty: line.issuedQty,
      receivedQty: line.receivedQty,
      unitCostPaisa: line.unitCostPaisa,
      lotNumber: line.lotNumber,
    })),
    totalValuePaisa: movement.totalValuePaisa || 0,
  };
}

export function buildStockMovementA4Document(
  movement: StockMovement,
  branchName?: string
): A4TableDocument {
  const params = buildStockMovementReceiptParams(movement, branchName);
  return {
    title: 'Stock Movement Receipt',
    subtitle: `${movement.reference} · ${stockDirectionLabel(movement.direction)} · ${stockTransferStatusLabel(movement.status)}`,
    meta: [
      ['Reference', movement.reference],
      ['Direction', stockDirectionLabel(movement.direction)],
      ['Movement', stockMovementTypeLabel(movement.movementType)],
      ['Status', stockTransferStatusLabel(movement.status)],
      ['From', movement.fromLabel],
      ['To', movement.toLabel],
      ['Requested By', movement.requestedBy || ''],
      ['Approved By', movement.approvedBy || ''],
      ['Issued By', movement.issuedBy || ''],
      ['Received By', movement.receivedBy || ''],
      ['Ledger Journal', movement.journalId || ''],
      ['Date / Time', movement.createdAt ? new Date(movement.createdAt).toLocaleString('en-PK') : ''],
      ['Branch', branchName || ''],
    ],
    columns: [
      { label: '#' },
      { label: 'Item' },
      { label: 'Qty', align: 'right' },
      { label: 'Unit', align: 'center' },
      { label: 'Unit Cost', align: 'right' },
      { label: 'Line Value', align: 'right' },
    ],
    rows: params.lines.map((line, idx) => [
      idx + 1,
      line.lotNumber ? `${line.ingredientName} (Lot ${line.lotNumber})` : line.ingredientName,
      formatQty(line.requestedQty),
      line.unit,
      line.unitCostPaisa ? formatPKR(line.unitCostPaisa) : '—',
      line.unitCostPaisa
        ? formatPKR(Math.round((Number(line.requestedQty) || 0) * line.unitCostPaisa))
        : '—',
    ]),
    totals: [['Total Value', formatPKR(movement.totalValuePaisa || 0)]],
    notes: 'Issued By: ______________________        Received By: ______________________',
    emptyText: 'This movement has no lines.',
  };
}

/** A4 movement receipt through the tenant Print Centre A4 template. */
export function printStockMovementA4(movement: StockMovement, branchName?: string): boolean {
  return printA4TableDocument(buildStockMovementA4Document(movement, branchName));
}

/** Thermal movement receipt direct on the selected POS/receipt printer — no dialog. */
export async function printStockMovementThermal(
  movement: StockMovement,
  branchName?: string,
  printer?: PrinterProfile | null
): Promise<EscPosJob> {
  return hardwareHub.printStockTransferChallan(
    buildStockMovementReceiptParams(movement, branchName),
    { printer, jobKind: 'MOVEMENT_RECEIPT' }
  );
}
