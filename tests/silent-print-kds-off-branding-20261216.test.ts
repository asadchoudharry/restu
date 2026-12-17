import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildEscPosReceipt, printHtmlViaIframe } from '../src/lib/hardware-hub.ts';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('print dialog kabhi nahi: iframe helper no-op, no win.print in hardware hub', async () => {
  assert.equal(await printHtmlViaIframe('<html></html>'), false);
  const hub = read('src/lib/hardware-hub.ts');
  assert.ok(!hub.includes('win.print'), 'OS dialog code must be gone');
  assert.ok(!hub.includes('opened OS Print dialog'));
  const till = read('src/components/TillWorkspace.tsx');
  assert.ok(!till.includes('OS / PDF'), 'OS/PDF button removed');
  assert.ok(!till.includes('forceOsDialog: true'));
});

test('KDS off persist: server setting syncs into terminal, hub hides kitchen', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('enterpriseProfile?.kdsDisplayEnabled'));
  assert.ok(app.includes('hardwareHub.setKdsDisplayEnabled(serverKds)'));
  const hubRouter = read('src/zb-site/pages/tenant/TenantHostRouter.tsx');
  assert.ok(hubRouter.includes("surface.id !== 'kitchen'"));
  assert.ok(read('server.ts').includes("app.get('/api/v1/kitchen-mode'"));
});

test('KDS option best jagah: Business Settings card + Hardware mirror', () => {
  const biz = read('src/components/OwnerBusinessAndExportsView.tsx');
  assert.ok(biz.includes('Kitchen Mode — KDS Screen or Paper KOT'));
  assert.ok(biz.includes('KDS OFF — Paper KOT Only'));
  assert.ok(read('src/components/HardwareHubView.tsx').includes('also in Business Settings'));
});

test('har kitchen KDS ya KOT only select, global off overrides KDS-only', () => {
  const hw = read('src/components/HardwareHubView.tsx');
  assert.ok(hw.includes('Paper KOT only (no KDS)'));
  assert.ok(hw.includes('KDS screen only'));
  assert.ok(read('src/lib/hardware-hub.ts').includes("kitchen.output === 'KDS' && !this.state.kdsDisplayEnabled"));
  assert.ok(read('server.ts').includes("kitchen.output === 'KDS' && kdsOff"));
});

test('waiter KDS off: Expo hide, checks par Mark Delivered', () => {
  const w = read('src/components/WaiterHandheldWorkspace.tsx');
  assert.ok(w.includes('Mark Delivered'));
  assert.ok(w.includes("tab === 'READY' && !kdsOff"));
  assert.ok(read('server.ts').includes('deliveredOrder.deliveredAt'));
});

test('universal receipt header/footer/business name branding', () => {
  const order = {
    orderNumber: '#1', channel: 'DINE_IN', createdAt: new Date().toISOString(),
    items: [{ qty: 1, name: 'Karahi', unitPricePaisa: 10000, modifiers: [] }],
    subtotalPaisa: 10000, discountPaisa: 0, taxPaisa: 0, taxRateLabel: 'No Tax',
    totalPaisa: 10000, tenders: [], changeDuePaisa: 0,
  } as never;
  const { textPreview } = buildEscPosReceipt(order, 'Main Branch', '80mm', false, {
    businessName: 'Saray-e-Nawab', header: 'Main Road · 0300-1', footer: 'Shukriya! Phir aayein',
  });
  assert.ok(textPreview.includes('Saray-e-Nawab'));
  assert.ok(textPreview.includes('Main Road'));
  assert.ok(textPreview.includes('Shukriya'));
  assert.ok(read('src/components/OwnerBusinessAndExportsView.tsx').includes('Receipt Header (har receipt'));
});

test('Print Station templates: 72mm width + header/footer design select', () => {
  assert.ok(read('src/components/HardwareHubView.tsx').includes('72mm print (80mm roll)'));
  assert.ok(read('src/lib/hardware-hub.ts').includes("'72mm'"));
  assert.ok(read('src/components/OwnerBusinessAndExportsView.tsx').includes('Header / Footer Design Template'));
});
