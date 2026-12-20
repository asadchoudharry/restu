/**
 * Multi-Bluetooth v1.3.1 test — Assad report 2026-12-20: desktop app
 * mein do Bluetooth printers ek hi time par connect nahi ho sakte.
 *
 * Proves with a fake driver (two distinct Bluetooth COM endpoints):
 * - both Bluetooth printers report CONNECTED at the same time
 * - Bill (BT1) and KOT (BT2) writes overlap in time (parallel), neither
 *   disconnects the other
 * - writes to the SAME printer serialize (bytes never interleave)
 * - queue drain prints Bill + KOT lanes concurrently
 * - discovery maps two paired BT printers to two distinct OUTGOING
 *   ports; incoming (zero-MAC) ports never steal the mapping
 * - single printer on all three slots still works (fallback dedupe)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrinterTransportManager } from '../dist/transports.js';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';
import { parsePrinterDiscovery, comPortForBluetoothName } from '../dist/printer-discovery.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BILL_BT = {
  stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'BLUETOOTH',
  purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true,
  bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5',
};
const KOT1_BT = {
  stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer', transport: 'BLUETOOTH',
  purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true,
  bluetoothName: 'JP80M_A6CF', deviceName: 'JP80M_A6CF', comPort: 'COM6',
  kitchenName: 'Kitchen 1',
};
const KOT2_OFF = {
  stableHardwareId: 'slot-kot2', displayName: 'Kitchen 2 KOT Printer', transport: 'BLUETOOTH',
  purpose: 'KOT_KITCHEN_2', slot: 'KOT2', enabled: false,
  bluetoothName: '', deviceName: '', comPort: '', kitchenName: 'Kitchen 2',
};

/** Fake driver: each COM endpoint independently connected; slow writes. */
function fakeDriver() {
  const events = [];
  let active = 0;
  let maxActive = 0;
  return {
    events,
    get maxActive() { return maxActive; },
    async probe(printer) {
      return printer.comPort
        ? { connected: true }
        : { connected: false, reason: 'COM_PORT_NOT_CONFIGURED' };
    },
    async write(printer, payload) {
      active += 1; maxActive = Math.max(maxActive, active);
      events.push({ type: 'start', slot: printer.slot, port: printer.comPort, at: Date.now() });
      await sleep(120);
      events.push({ type: 'end', slot: printer.slot, port: printer.comPort, bytes: payload.length, at: Date.now() });
      active -= 1;
    },
    async release() {},
  };
}

async function manager(driver, printers = [BILL_BT, KOT1_BT, KOT2_OFF]) {
  const m = new PrinterTransportManager({ driver, fallbackEnabled: true });
  for (const p of printers) {
    const reg = m.registerPrinter({ ...p });
    if (!reg.ok) throw new Error(`register ${p.slot}: ${reg.message}`);
  }
  await m.probeAll();
  return m;
}

/* 1. Both Bluetooth printers CONNECTED at the same time */
{
  const driver = fakeDriver();
  const m = await manager(driver);
  const st = m.getStatuses();
  ok(st.find((x) => x.slot === 'BILL').connected === true, 'Bill Bluetooth (COM5) connected');
  ok(st.find((x) => x.slot === 'KOT1').connected === true, 'Kitchen Bluetooth (COM6) connected ek sath');
}

/* 2. Bill + KOT print concurrently, overlap proven, no disconnect */
{
  const driver = fakeDriver();
  const m = await manager(driver);
  const [bill, kot] = await Promise.all([
    m.printWithFallback('BILL', Buffer.from('BILL BYTES')),
    m.printWithFallback('KOT', Buffer.from('KOT BYTES'), { kitchenName: 'Kitchen 1' }),
  ]);
  ok(bill.slot === 'BILL' && kot.slot === 'KOT1' && !bill.fallbackUsed && !kot.fallbackUsed,
    'dono apne owner slot par print, fallback nahi');
  ok(driver.maxActive === 2, 'dono writes ek waqt overlap hue (parallel)', `maxActive=${driver.maxActive}`);
  const st = m.getStatuses();
  ok(st.find((x) => x.slot === 'BILL').connected && st.find((x) => x.slot === 'KOT1').connected,
    'print ke baad bhi dono connected, koi disconnect nahi');
}

/* 3. Same printer writes serialize */
{
  const driver = fakeDriver();
  const m = await manager(driver);
  await Promise.all([
    m.printWithFallback('BILL', Buffer.from('ONE')),
    m.printWithFallback('BILL', Buffer.from('TWO')),
  ]);
  ok(driver.maxActive === 1, 'ek hi printer par writes serialize, bytes interleave nahi');
}

/* 4. Queue drain: Bill lane + KOT lane concurrent */
{
  const driver = fakeDriver();
  const m = await manager(driver);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-multi-bt-'));
  const queue = new DurableDiskQueue(dir);
  queue.enqueue({
    documentType: 'BILL', origin: 'LOCAL_LAN', sourceId: 'multi-bt-bill',
    payloadBase64: Buffer.from('BILL JOB').toString('base64'),
  });
  queue.enqueue({
    documentType: 'KOT', origin: 'LOCAL_LAN', sourceId: 'multi-bt-kot',
    kitchenName: 'Kitchen 1',
    payloadBase64: Buffer.from('KOT JOB').toString('base64'),
  });
  const worker = new CloudRelayAndQueueWorker(
    { cloudBaseUrl: 'http://127.0.0.1:9', tenantId: 't', stationId: 's', agentToken: 'x', log: () => {} },
    queue, m,
  );
  const res = await worker.drainDiskQueue();
  ok(res.printed === 2 && res.failed === 0, 'queue se dono jobs print', JSON.stringify(res));
  ok(driver.maxActive === 2, 'queue drain mein Bill+KOT ek waqt print hue', `maxActive=${driver.maxActive}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* 5. Discovery: two BT printers, outgoing vs incoming ports */
{
  const d = parsePrinterDiscovery({
    bluetooth: [
      { FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
      { FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&2' },
    ],
    ports: [
      { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&1&0&AABBCCDDEE01_C00000000', PortName: 'COM5' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&2&0&AABBCCDDEE02_C00000000', PortName: 'COM6' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM7)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&3&0&000000000000_00000000', PortName: 'COM7' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM8)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&4&0&000000000000_00000000', PortName: 'COM8' },
    ],
    comPorts: ['COM5', 'COM6', 'COM7', 'COM8'],
  });
  ok(comPortForBluetoothName(d, 'JP80M_02DC') === 'COM5', 'Bill BT naam se apna outgoing port');
  ok(comPortForBluetoothName(d, 'JP80M_A6CF') === 'COM6', 'Kitchen BT naam se apna outgoing port, alag');
  ok(d.bluetoothDevices.every((x) => x.comPort !== 'COM7' && x.comPort !== 'COM8'),
    'incoming (zero-MAC) ports kisi printer ko map nahi hue');
}

/* 6. Single printer on all slots still prints (sahulat barqarar) */
{
  const driver = fakeDriver();
  const single = [BILL_BT, { ...KOT1_BT, bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5' },
    { ...KOT2_OFF, enabled: true, bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5', kitchenName: 'Kitchen 2' }];
  const m = await manager(driver, single);
  const r = await m.printWithFallback('KOT', Buffer.from('KOT SINGLE'), { kitchenName: 'Kitchen 1' });
  ok(r.slot === 'KOT1' && !r.fallbackUsed, 'single printer teenon slots: KOT usi par print');
}

console.log(`\nMulti-Bluetooth test PASS (${checks} checks)`);
