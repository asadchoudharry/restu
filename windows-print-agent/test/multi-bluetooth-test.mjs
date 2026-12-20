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
import { PrinterTransportManager, createWindowsTransportDriver } from '../dist/transports.js';
import { execFileSync } from 'node:child_process';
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


/* 7. v1.4.2 audit: overlapping probeAll coalesce — 5s loop + print
   re-probe + GUI reconnect ek sath status flap nahi karte. */
{
  let probeCalls = 0;
  const slowDriver = {
    async probe() { probeCalls += 1; await sleep(80); return { connected: true }; },
    async write() {},
    async release() {},
  };
  const m = new PrinterTransportManager({ driver: slowDriver, fallbackEnabled: true });
  m.registerPrinter({ ...BILL_BT }); m.registerPrinter({ ...KOT1_BT });
  await Promise.all([m.probeAll(), m.probeAll(), m.probeAll()]);
  ok(probeCalls === 2, 'teen overlapping probeAll ek hi round bane', `probeCalls=${probeCalls}`);
}

/* 8. Slot device badle: purana CONNECTED badge naye printer par nahi;
   shared device (single printer do slots) release nahi hota. */
{
  const released = [];
  const driver = { ...fakeDriver(), async release(printer) { released.push(printer.comPort); } };
  const m = await manager(driver);
  ok(m.getStatuses().find((x) => x.slot === 'BILL').connected, 'device badalne se pehle Bill connected');
  m.registerPrinter({ ...BILL_BT, comPort: 'COM9', bluetoothName: 'JP80M_NEW', deviceName: 'JP80M_NEW' });
  const bill = m.getStatuses().find((x) => x.slot === 'BILL');
  ok(!bill.connected && bill.disconnectReason === 'INITIALIZING', 'naya device purana CONNECTED badge nahi leta');
  ok(released.join(',') === 'COM5', 'purana link band hua jab koi doosra slot use nahi kar raha', released.join(','));

  const released2 = [];
  const driver2 = { ...fakeDriver(), async release(printer) { released2.push(printer.comPort); } };
  const single = [BILL_BT, { ...KOT1_BT, bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5' }];
  const m2 = await manager(driver2, single);
  m2.registerPrinter({ ...BILL_BT, comPort: 'COM9' });
  ok(released2.length === 0, 'single printer doosre slot par bhi hai: shared link release nahi, flap nahi');
}

/* 9. Asal driver (Linux par file/FIFO se): probe asal error code deta
   hai, write stall timeout UNKNOWN — lane hamesha ke liye atki nahi. */
if (process.platform !== 'win32') {
  // Uppercase relative dir: driver keys ports uppercase.
  const dir = `ZB-AUDIT-${process.pid}`;
  fs.mkdirSync(dir, { recursive: true });
  const driver = createWindowsTransportDriver({ openTimeoutMs: 2000, writeTimeoutMs: 300 });
  const missing = { ...BILL_BT, comPort: path.join(dir, 'COM404') };
  const probe = await driver.probe(missing);
  ok(!probe.connected && /^ENOENT:/.test(probe.reason || ''), 'probe asal OS code deta hai (driver-claimed guidance zinda)', probe.reason);

  const filePort = path.join(dir, 'COM5');
  fs.writeFileSync(filePort, '');
  const filePrinter = { ...BILL_BT, comPort: filePort };
  await driver.write(filePrinter, Buffer.from('HELLO PRINTER\n'));
  ok(fs.readFileSync(filePort, 'utf8').includes('HELLO PRINTER'), 'asal driver write file/port par gaya');
  await driver.release(filePrinter);

  const fifoPort = path.join(dir, 'COM6');
  execFileSync('mkfifo', [fifoPort]);
  const fifoPrinter = { ...KOT1_BT, comPort: fifoPort };
  let stallErr = null;
  try { await driver.write(fifoPrinter, Buffer.alloc(300000, 65)); } catch (e) { stallErr = e; }
  ok(stallErr && stallErr.outcome === 'UNKNOWN' && stallErr.code === 'COM_WRITE_TIMEOUT',
    'write stall timeout: UNKNOWN, dobara print nahi, lane atki nahi', stallErr && stallErr.message);
  // Drain the FIFO so the stalled OS write can finish and the process
  // can exit; on Windows the released handle ends the pending write.
  const drain = fs.createReadStream(fifoPort);
  drain.resume();
  await sleep(300);
  drain.destroy();
  await driver.release(fifoPrinter);
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\nMulti-Bluetooth test PASS (${checks} checks)`);
