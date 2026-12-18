import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
import { buildEscPosKot, urduNameForItem } from '../src/lib/hardware-hub.ts';

test('KOT: table + Lawn/Ground full, course/item, no branch/kitchen/seat, Urdu derived', () => {
  const { textPreview } = buildEscPosKot(
    { orderNumber:'#1031', channel:'DINE_IN', tableName:'LWN-06', tableLocation:'Lawn · Ground Floor', waiterOrCashier:'Waiter',
      items:[{ lineId:'l1', qty:1, name:'Russian Salad', urduName:'', station:'Karahi', courseNo:1, seatNo:1, modifiers:[] } as any] },
    'Main Branch · Kitchen 1');
  assert.match(textPreview, /Table: LWN-06/);
  assert.match(textPreview, /Lawn · Ground Floor/);
  assert.match(textPreview, /Course 1/);
  assert.match(textPreview, /روسی سلاد/);
  assert.doesNotMatch(textPreview, /Main Branch|Kitchen 1|Seat/);
  assert.equal(urduNameForItem('Malai Boti (10 Pcs)'), 'ملائی بوٹی 10 پیس');
});

test('Till hard refresh stays Till; server KOT job carries table location', () => {
  const app=fs.readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
  const router=fs.readFileSync(new URL('../src/zb-site/pages/tenant/TenantHostRouter.tsx',import.meta.url),'utf8');
  const server=fs.readFileSync(new URL('../server.ts',import.meta.url),'utf8');
  assert.match(app,/zb_last_surface_/);
  assert.match(app,/initialSurface \|\| 'POS'/);
  assert.match(router,/zb_last_surface_/);
  assert.match(server,/tableLocation:/);
  assert.match(server,/sectionName/);
});
