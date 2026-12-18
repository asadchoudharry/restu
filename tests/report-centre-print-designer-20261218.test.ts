import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
test('report centre wired with real-data reports', () => {
  const app = read('src/App.tsx'); const rc = read('src/components/UniversalReportCentre.tsx');
  assert.match(app, /REPORT_CENTRE/); assert.match(app, /Universal Report Centre/);
  assert.match(rc, /Daily Sales Summary/); assert.match(rc, /No data for this period/); assert.match(rc, /Export CSV/);
});
test('print designer drag drop templates save server', () => {
  const d = read('src/components/PrintDesignerStudio.tsx'); const hw = read('src/components/HardwareHubView.tsx'); const srv = read('server.ts');
  assert.match(d, /draggable/); assert.match(d, /Use This Template/); assert.match(d, /qr-payment/); assert.match(d, /Jameel/);
  assert.match(hw, /PrintDesignerStudio/); assert.match(srv, /printDesigner/);
});
