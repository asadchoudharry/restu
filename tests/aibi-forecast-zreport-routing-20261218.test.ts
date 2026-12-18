import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { computeBiInsights } from '../server/services/ai-bi-engine.ts';
import { resolveZReportPrinter } from '../src/lib/hardware-hub.ts';

function dbWith(orders: any[]) {
  return { orders, catalog: [], ingredients: [], currency: 'PKR' } as any;
}

test('AI forecast has no invented minimums and ignores unpaid orders', () => {
  const empty = computeBiInsights(dbWith([
    { status: 'FIRED', totalPaisa: 999900, discountPaisa: 0, tenders: [], items: [], createdAt: new Date().toISOString() },
  ]));
  assert.equal(empty.kpis.completedOrders, 0);
  assert.equal(empty.kpis.grossSalesPaisa, 0);
  assert.ok(empty.forecast7Days.every((d) => d.projectedOrders === 0 && d.projectedRevenuePaisa === 0));
  assert.ok(empty.forecast7Days.every((d) => d.recommendedStaffCount === 0));
});

test('AI forecast uses actual paid daily average (owner Z numbers)', () => {
  // 10 paid orders, one trading day, total Rs 16,096.20 like live Saray-e-Nawab
  const orders = Array.from({ length: 10 }, () => ({
    status: 'PAID', totalPaisa: 160962, discountPaisa: 1125, tenders: [{ method: 'CASH' }],
    items: [], createdAt: new Date().toISOString(), paidAt: new Date().toISOString(),
  }));
  const r = computeBiInsights(dbWith(orders));
  assert.equal(r.forecastBasis.paidOrders, 10);
  assert.equal(r.forecastBasis.activeDays, 1);
  assert.ok(r.forecast7Days.every((d) => d.projectedOrders === 10));
});

test('Z report printer resolves to routed USB receipt printer, not KOT Bluetooth', () => {
  const printers: any[] = [
    { id: 'usb', name: 'POS USB', kind: 'RECEIPT', transport: 'USB', enabled: true },
    { id: 'bt', name: 'Kitchen BT', kind: 'KOT', transport: 'BLUETOOTH', bluetoothPrinterName: 'JP80M_A6CF', enabled: true },
  ];
  const picked = resolveZReportPrinter(printers, { receiptPrinterId: 'usb', zReportPrinterId: 'usb' } as any, []);
  assert.equal(picked?.id, 'usb');
  const fallback = resolveZReportPrinter(printers, { receiptPrinterId: 'usb' } as any, []);
  assert.equal(fallback?.id, 'usb');
});

test('Z print path has no fake OS spooler success and modal reconciles service charges', () => {
  const hub = readFileSync(new URL('../src/lib/hardware-hub.ts', import.meta.url), 'utf8');
  assert.ok(!hub.includes('Dispatched to OS Print Spooler'));
  assert.ok(hub.includes('routedZReportPrinter()'));
  const modal = readFileSync(new URL('../src/components/DailyZReportModal.tsx', import.meta.url), 'utf8');
  assert.ok(modal.includes('serviceChargePaisa'));
  assert.ok(modal.includes('Total Collected'));
  const hw = readFileSync(new URL('../src/components/HardwareHubView.tsx', import.meta.url), 'utf8');
  assert.ok(hw.includes('Print Z Report (80mm)'));
});
