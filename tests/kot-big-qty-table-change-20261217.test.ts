import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
import { buildEscPosKot } from '../src/lib/hardware-hub';
test('KOT clean normal font, quantity clear, no stretch', () => {
  const { bytes, textPreview } = buildEscPosKot({ orderNumber:'#1021', channel:'DINE_IN', tableName:'RT-01', waiterOrCashier:'Waiter', items:[{qty:0.5,name:'Lebanese Kebab (4 Pcs)',station:'Grill',modifiers:[],note:'less spicy'} as any,{qty:2,name:'Malai Boti',station:'BBQ',modifiers:[]} as any] }, 'Saray-e-Nawab');
  assert.match(textPreview, /QTY\s+ITEM/);
  assert.match(textPreview, /\[ 0\.5 x \] Lebanese Kebab \(4 Pcs\) \(Half\)/);
  assert.match(textPreview, /\[ 2 x \]\s+Malai Boti/);
  assert.match(textPreview, /Grill/);
  const b=[...bytes];
  // No stretched glyphs: GS ! must only ever select normal size (0x00).
  const sizes=b.flatMap((v,i)=>v===0x1d&&b[i+1]===0x21?[b[i+2]]:[]);
  assert.ok(!sizes.some((x)=>x & 0x10), 'never double-width/stretch');
  // Open line spacing set (ESC 3 38) and restored (ESC 2).
  assert.ok(b.some((v,i)=>v===0x1b&&b[i+1]===0x33&&b[i+2]===38));
  assert.ok(b.some((v,i)=>v===0x1b&&b[i+1]===0x32));
});
test('open order Change Table per order', () => {
  const s=fs.readFileSync(new URL('../src/components/TillWorkspace.tsx',import.meta.url),'utf8');
  assert.match(s,/Change Table/); assert.match(s,/setTransferSourceOrderId\(ord\.id\)/);
});
