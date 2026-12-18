import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
import { buildEscPosKot, resolveKotPrinter, resolveReceiptPrinter } from '../src/lib/hardware-hub.ts';

const printers = [
  { id:'p-usb', name:'POS USB', kind:'RECEIPT' as const, transport:'USB' as const, enabled:true },
  { id:'p-bt', name:'Kitchen BT', kind:'KOT' as const, transport:'BLUETOOTH' as const, bluetoothPrinterName:'JP80M_A6CF', enabled:true },
];
const routing = { receiptPrinterId:'p-usb', defaultKotPrinterId:'p-bt' };

test('POS receipt USB primary, KOT Bluetooth primary; owner USB set kare to KOT USB par', () => {
  assert.equal(resolveReceiptPrinter(printers, routing, [])?.transport, 'USB');
  assert.equal(resolveKotPrinter(printers, routing, [], null)?.transport, 'BLUETOOTH');
  // Owner ne kitchen printer USB set kiya: wahi primary (fallback
  // default ON, koi hard lock nahi). Fallback OFF ho to purana sakht
  // rule: KOT USB par nahi, queue rahega.
  const kitchen:any = { id:'k1', name:'Kitchen', stations:['Grill'], output:'KOT', kotTransport:'USB', printerId:'p-usb', enabled:true };
  assert.equal(resolveKotPrinter(printers, routing, [kitchen], kitchen)?.id, 'p-usb');
  assert.equal(resolveKotPrinter(printers, { ...routing, printerFallbackEnabled: false }, [kitchen], kitchen), null);
});

test('KOT urdu name in preview, item double-height bold, no double-width', () => {
  const { bytes, textPreview } = buildEscPosKot(
    { orderNumber:'#1030', channel:'DINE_IN', tableName:'RT-01', waiterOrCashier:'Waiter',
      items:[{ lineId:'l1', qty:2, name:'Malai Boti', urduName:'ملائی بوٹی', station:'BBQ', modifiers:[] } as any] },
    'Saray-e-Nawab', '80mm', new Map([['l1', new Uint8Array([0x1d,0x76,0x30,0x00,1,0,1,0,0xff,0x0a])]]));
  assert.match(textPreview, /ملائی بوٹی/);
  const b=[...bytes];
  const sizes=b.flatMap((v,i)=>v===0x1d&&b[i+1]===0x21?[b[i+2]]:[]);
  assert.ok(sizes.includes(0x01), 'double-height item line');
  assert.ok(!sizes.some((x)=>x & 0x10), 'never double-width/stretch');
  assert.ok(b.some((v,i)=>v===0x1d&&b[i+1]===0x76&&b[i+2]===0x30), 'urdu raster present');
});

test('routing wired in App + hub, BT pair does not steal receipt', () => {
  const hub=fs.readFileSync(new URL('../src/lib/hardware-hub.ts',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
  assert.match(app,/setPrintRoutingConfig/);
  assert.match(hub,/printer: this\.routedReceiptPrinter\(\)/);
  assert.match(hub,/printer: routedKot/);
  assert.match(hub,/Jameel Noori Nastaleeq/);
  assert.ok(!/printerTransport: 'BLUETOOTH' as PrinterTransport/.test(hub));
});
