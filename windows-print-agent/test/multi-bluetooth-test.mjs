/**
 * Multi-Bluetooth tests (v1.3.1, field report 2026-12-20): two
 * Bluetooth printers could not stay connected to the desktop
 * application at the same time.
 *
 * Proves with a test driver (two distinct Bluetooth COM endpoints):
 * - both Bluetooth printers report CONNECTED at the same time
 * - Bill (BT1) and KOT (BT2) writes overlap in time (parallel), neither
 *   disconnects the other
 * - writes to the SAME printer serialize (bytes never interleave)
 * - queue drain prints Bill + KOT lanes concurrently
 * - discovery maps two paired BT printers to two distinct OUTGOING
 *   ports; incoming (zero-MAC) ports never steal the mapping
 * - single printer on all three slots still works (fallback deduplication)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PrinterTransportManager, createWindowsTransportDriver } from '../dist/transports.js';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import { DurableDiskQueue } from '../dist/disk-queue.js';
import { CloudRelayAndQueueWorker } from '../dist/cloud-poller.js';
import { parsePrinterDiscovery, comPortForBluetoothName, comPortForBluetoothAddress, bluetoothEndpointMatchesMac } from '../dist/printer-discovery.js';
import { duplicateDeviceWarnings, printerDeviceKey } from '../dist/routing-policy.js';
import { connectorHealth, planBluetoothSetup, printerIdentity, remapBluetoothPorts, testPassedFor } from '../dist/connector-health.js';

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

/** Test driver: each COM endpoint independently connected; slow writes. */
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

/* 6. Single printer on all slots still prints (convenience preserved). */
{
  const driver = fakeDriver();
  const single = [BILL_BT, { ...KOT1_BT, bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5' },
    { ...KOT2_OFF, enabled: true, bluetoothName: 'JP80M_02DC', deviceName: 'JP80M_02DC', comPort: 'COM5', kitchenName: 'Kitchen 2' }];
  const m = await manager(driver, single);
  const r = await m.printWithFallback('KOT', Buffer.from('KOT SINGLE'), { kitchenName: 'Kitchen 1' });
  ok(r.slot === 'KOT1' && !r.fallbackUsed, 'single printer teenon slots: KOT usi par print');
}


/* 7. v1.4.3 regression: overlapping probeAll calls coalesce, so the
   5 s loop, print re-probe and GUI reconnect together do not make
   the status flap. */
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

/* 8. Slot device changed: the old CONNECTED badge does not carry to
   the new printer, and a shared device (one printer on two slots)
   is not released. */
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

/* 9. Actual driver (file/FIFO on Linux): the probe returns the real
   error code and a write-stall timeout is UNKNOWN, so the lane is
   never blocked indefinitely. */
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


/* 10. MAC address is the slot identity and the name is display only:
   two printers both named "JP80M" hold separate slots, print in
   parallel, and raise no duplicate warning. */
{
  const sameNameBill = { ...BILL_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE01', comPort: 'COM5' };
  const sameNameKot = { ...KOT1_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE02', comPort: 'COM6' };
  ok(printerDeviceKey(sameNameBill) !== printerDeviceKey(sameNameKot),
    'same display name with different MAC addresses is two devices');
  ok(duplicateDeviceWarnings([sameNameBill, sameNameKot]).length === 0,
    'same-name different-MAC slots raise no duplicate warning');
  ok(duplicateDeviceWarnings([sameNameBill, { ...sameNameKot, bluetoothAddress: 'AABBCCDDEE01' }]).length === 1,
    'the same MAC address on two slots still warns as one device');
  const driver = fakeDriver();
  const m = await manager(driver, [sameNameBill, sameNameKot]);
  const [bill, kot] = await Promise.all([
    m.printWithFallback('BILL', Buffer.from('BILL SAME NAME')),
    m.printWithFallback('KOT', Buffer.from('KOT SAME NAME'), { kitchenName: 'Kitchen 1' }),
  ]);
  ok(bill.slot === 'BILL' && kot.slot === 'KOT1' && driver.maxActive === 2,
    'same-name printers print on their own slots in parallel');
  ok(m.getStatuses().every((x) => x.connected), 'same-name printers stay connected together');
}

/* 11. Legacy name-only config migrates to MAC identity, then follows
   the MAC address when Windows swaps the COM ports. */
{
  const discovery = parsePrinterDiscovery({
    bluetooth: [
      { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
      { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&2' },
    ],
    ports: [
      { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&3', PortName: 'COM6' },
    ],
    comPorts: ['COM5', 'COM6'],
  });
  const legacy = [
    { ...BILL_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', comPort: 'COM5' },
    { ...KOT1_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', comPort: 'COM6' },
  ];
  const migrated = remapBluetoothPorts(legacy, discovery);
  ok(migrated.printers[0].bluetoothAddress === 'AABBCCDDEE01'
    && migrated.printers[1].bluetoothAddress === 'AABBCCDDEE02'
    && migrated.changes.every((c) => c.migrated),
    'legacy same-name slots migrate to separate MAC identities', JSON.stringify(migrated.changes));
  ok(remapBluetoothPorts(migrated.printers, discovery).changes.length === 0,
    'MAC migration runs once and then stays stable');

  const swapped = parsePrinterDiscovery({
    bluetooth: [
      { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
      { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&2' },
    ],
    ports: [
      { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM6' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&3', PortName: 'COM5' },
    ],
    comPorts: ['COM5', 'COM6'],
  });
  const followed = remapBluetoothPorts(migrated.printers, swapped);
  ok(followed.printers[0].comPort === 'COM6' && followed.printers[1].comPort === 'COM5',
    'slots follow their MAC address when COM ports swap');
  ok(comPortForBluetoothAddress(swapped, 'AABBCCDDEE01') === 'COM6',
    'COM port resolves from the MAC address, not the shared name');

  // A test pass recorded under the legacy name identity survives
  // migration, and a rename of the same printer does not void it.
  const legacyRecords = { BILL: { identity: 'BT:JP80M', at: new Date().toISOString() } };
  ok(testPassedFor(migrated.printers[0], legacyRecords),
    'legacy name-identity test pass survives MAC migration');
  ok(printerIdentity({ ...migrated.printers[0], deviceName: 'Renamed Printer' })
    === printerIdentity(migrated.printers[0]),
    'renaming a printer does not change its slot identity');

  // Health is judged on the MAC address: the other same-name printer
  // being paired does not make this slot paired.
  const onlyBill = parsePrinterDiscovery({
    bluetooth: [{ FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' }],
    ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' }],
    comPorts: ['COM5'],
  });
  const health = connectorHealth({
    printer: migrated.printers[1], connected: false,
    disconnectReason: 'PORT_UNAVAILABLE:COM6', discovery: onlyBill,
  });
  ok(health.state === 'NOT_PAIRED',
    'a same-name printer with another MAC address does not count as paired', JSON.stringify(health));

  // One-click setup assigns same-name printers as two devices and
  // preserves an owner assignment matched by MAC address.
  const stale = ['BILL', 'KOT1', 'KOT2'].map((slot) => ({
    stableHardwareId: 'slot-' + slot.toLowerCase(), displayName: slot, transport: 'COM',
    purpose: slot === 'BILL' ? 'BILL_DOCUMENT' : 'KOT_KITCHEN_1', slot, enabled: true,
    deviceName: '', bluetoothName: '', comPort: 'COM4',
  }));
  const plan = planBluetoothSetup(stale, discovery, { BILL: false, KOT1: false, KOT2: false });
  ok(plan.slots[0].bluetoothAddress === 'AABBCCDDEE01'
    && plan.slots[1].bluetoothAddress === 'AABBCCDDEE02'
    && plan.slots[0].comPort !== plan.slots[1].comPort,
    'one-click setup gives same-name printers separate MAC slots', JSON.stringify(plan.slots));
  const ownerSet = [
    { ...BILL_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE02', comPort: 'COM6' },
    { ...KOT1_BT, bluetoothName: 'JP80M', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE01', comPort: 'COM5' },
    { ...KOT2_OFF },
  ];
  const kept = planBluetoothSetup(ownerSet, discovery, {});
  ok(kept.slots[0].bluetoothAddress === 'AABBCCDDEE02'
    && kept.slots[1].bluetoothAddress === 'AABBCCDDEE01',
    'one-click setup preserves owner slots by MAC address, never by shared name');
}


/* 12. Automatic reconnect backoff + jitter + circuit breaker: a
   failing printer is not re-opened every loop tick, a healthy one
   keeps its cadence, explicit probes bypass backoff, resume resets. */
{
  const probeCounts = { BILL: 0, KOT1: 0 };
  const driver = {
    async probe(printer) {
      probeCounts[printer.slot] += 1;
      return printer.slot === 'KOT1'
        ? { connected: true }
        : { connected: false, reason: 'ENOENT:COM5' };
    },
    async write() {},
    async release() {},
  };
  const m = new PrinterTransportManager({
    driver, fallbackEnabled: true,
    reconnectBaseMs: 40, reconnectMaxMs: 80,
    circuitFailureThreshold: 3, circuitCooldownMs: 400,
    random: () => 0.5,
  });
  m.registerPrinter({ ...BILL_BT });
  m.registerPrinter({ ...KOT1_BT });
  m.startAutoReconnectLoop(15);
  await sleep(230);
  m.stopAutoReconnectLoop();
  const bill = m.getStatuses().find((x) => x.slot === 'BILL');
  ok(probeCounts.BILL <= 4 && probeCounts.KOT1 >= 8,
    'failing printer backoff par, healthy printer apni cadence par',
    JSON.stringify(probeCounts));
  ok(bill.circuitState === 'OPEN' && Date.parse(bill.nextRetryAt) > Date.now(),
    'lagataar failures par circuit breaker OPEN + next retry waqt record');
  const before = probeCounts.BILL;
  await m.probeAll();
  ok(probeCounts.BILL === before + 1,
    'explicit probe (GUI reconnect) backoff/circuit bypass karke foran chalta hai');
  await m.notifySystemResume();
  const afterResume = m.getStatuses().find((x) => x.slot === 'BILL');
  ok(afterResume.circuitState === 'CLOSED' && afterResume.reconnectAttempts === 1,
    'system resume par backoff/circuit reset, fresh count se shuru');
}

/* 13. Generation-blind probe + close races: a probe that started
   before reassignment/stop must not mark the new state connected;
   a write queued behind another job aborts on releaseAll instead
   of reopening the printer after stop. */
{
  let releaseProbe;
  const slowProbeDriver = {
    probe: () => new Promise((resolve) => { releaseProbe = () => resolve({ connected: true }); }),
    async write() {},
    async release() {},
  };
  const m = new PrinterTransportManager({ driver: slowProbeDriver, fallbackEnabled: true });
  m.registerPrinter({ ...BILL_BT });
  const probing = m.probeAll();
  await sleep(10);
  m.registerPrinter({ ...BILL_BT, comPort: 'COM9', bluetoothAddress: 'AABBCCDDEE09' });
  releaseProbe();
  await probing;
  const bill = m.getStatuses().find((x) => x.slot === 'BILL');
  ok(!bill.connected && bill.disconnectReason === 'INITIALIZING',
    'purani assignment ka probe result naye printer ko CONNECTED nahi dikhata');

  const m2 = new PrinterTransportManager({ driver: slowProbeDriver, fallbackEnabled: true });
  m2.registerPrinter({ ...BILL_BT });
  const probing2 = m2.probeAll();
  await sleep(10);
  await m2.releaseAll();
  releaseProbe();
  await probing2;
  const bill2 = m2.getStatuses().find((x) => x.slot === 'BILL');
  ok(!bill2.connected && bill2.disconnectReason === 'AGENT_STOPPED',
    'stop ke baad late probe result CONNECTED badge wapas nahi lata');

  let releaseWrite;
  let writeCalls = 0;
  const blockingDriver = {
    async probe() { return { connected: true }; },
    write: () => { writeCalls += 1; return new Promise((resolve) => { releaseWrite = resolve; }); },
    async release() {},
  };
  const m3 = new PrinterTransportManager({ driver: blockingDriver, fallbackEnabled: true });
  m3.registerPrinter({ ...BILL_BT });
  await m3.probeAll();
  const first = m3.printWithFallback('BILL', Buffer.from('FIRST'));
  await sleep(10);
  const second = m3.printWithFallback('BILL', Buffer.from('SECOND'))
    .then(() => 'printed', (e) => e.code);
  await sleep(10);
  await m3.releaseAll();
  releaseWrite();
  const firstResult = await first;
  ok(firstResult.slot === 'BILL' && (await second) === 'AGENT_STOPPED' && writeCalls === 1,
    'stop ke waqt queue mein khara write printer dobara nahi kholta (NOT_SENT)');
  ok(!m3.getStatuses()[0].connected, 'in-flight write complete honay par bhi stopped badge wapas nahi aata');
}

/* 14. Manager write timeout is UNKNOWN and the endpoint stays
   single-flight until the real write settles (no byte overlap). */
{
  let active = 0;
  let maxActive = 0;
  let writeCalls = 0;
  const driver = {
    async probe() { return { connected: true }; },
    async write() {
      writeCalls += 1;
      active += 1; maxActive = Math.max(maxActive, active);
      await sleep(writeCalls === 1 ? 220 : 10);
      active -= 1;
    },
    async release() {},
  };
  const m = new PrinterTransportManager({ driver, fallbackEnabled: false, writeTimeoutMs: 60 });
  m.registerPrinter({ ...BILL_BT });
  await m.probeAll();
  let err = null;
  try { await m.printWithFallback('BILL', Buffer.from('SLOW JOB')); } catch (e) { err = e; }
  ok(err?.code === 'WRITE_TIMEOUT' && err.outcome === 'UNKNOWN',
    'manager write timeout UNKNOWN (aadha print ho sakta hai, dobara nahi)');
  await m.probeAll();
  const second = await m.printWithFallback('BILL', Buffer.from('NEXT JOB'));
  ok(second.slot === 'BILL' && maxActive === 1,
    'timeout ke baad bhi agla write pehle ke settle honay tak ruka, overlap nahi',
    `maxActive=${maxActive}`);
}

/* 15. Stale connected status is re-probed before printing, so
   fallback fires on fresh state and the dead owner printer is
   never attempted. */
{
  let billConnected = true;
  const writeSlots = [];
  const driver = {
    async probe(printer) {
      const on = printer.slot === 'KOT1' || billConnected;
      return on ? { connected: true } : { connected: false, reason: 'ENOENT:COM5' };
    },
    async write(printer) { writeSlots.push(printer.slot); },
    async release() {},
  };
  const m = new PrinterTransportManager({ driver, fallbackEnabled: true, statusStaleMs: 50 });
  m.registerPrinter({ ...BILL_BT });
  m.registerPrinter({ ...KOT1_BT });
  await m.probeAll();
  billConnected = false;
  await sleep(90);
  const r = await m.printWithFallback('BILL', Buffer.from('STALE STATUS JOB'));
  ok(r.slot === 'KOT1' && r.fallbackUsed && writeSlots.join(',') === 'KOT1',
    'purana CONNECTED status print se pehle re-probe, band printer attempt hi nahi hua');
}

/* 16. LAN driver: endpoint validation, single-flight per endpoint,
   payloads arrive whole on separate connections. */
{
  const connections = [];
  const server = net.createServer((socket) => {
    const chunks = [];
    connections.push(chunks);
    socket.on('data', (d) => chunks.push(d));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const lanPrinter = {
    stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'LAN_9100',
    purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true, lanHost: '127.0.0.1', lanPort: port,
  };
  const driver = createWindowsTransportDriver({ writeTimeoutMs: 2000 });
  await Promise.all([
    driver.write(lanPrinter, Buffer.alloc(1000, 65)),
    driver.write(lanPrinter, Buffer.alloc(1000, 66)),
  ]);
  await sleep(50);
  const received = connections.map((chunks) => Buffer.concat(chunks));
  ok(received.length === 2
    && received.every((buf) => buf.length === 1000 && buf.every((byte) => byte === buf[0])),
    'LAN par do jobs ek endpoint par serialize, bytes mix nahi hue',
    received.map((b) => b.length).join(','));
  let err = null;
  try { await driver.write({ ...lanPrinter, lanHost: '8.8.8.8' }, Buffer.from('X')); } catch (e) { err = e; }
  ok(err?.code === 'WAN_9100_FORBIDDEN' && err.outcome === 'NOT_SENT',
    'driver WAN 9100 dial nahi karta');
  err = null;
  try { await driver.write({ ...lanPrinter, lanPort: 70000 }, Buffer.from('X')); } catch (e) { err = e; }
  ok(err?.code === 'LAN_PORT_INVALID' && err.outcome === 'NOT_SENT',
    'driver ghalat LAN port reject karta hai');
  const probe = await driver.probe({ ...lanPrinter, lanHost: '8.8.8.8' });
  ok(!probe.connected && probe.reason === 'WAN_9100_FORBIDDEN',
    'LAN probe bhi WAN address par nahi jata');
  await new Promise((resolve) => server.close(resolve));
}

/* 17. Driver release then reopen the same port (close race): the
   second write lands, probe reports the new handle. */
if (process.platform !== 'win32') {
  const dir = `ZB-REOPEN-${process.pid}`;
  fs.mkdirSync(dir, { recursive: true });
  const filePort = path.join(dir, 'COM7');
  fs.writeFileSync(filePort, '');
  const printer = { ...BILL_BT, comPort: filePort };
  const driver = createWindowsTransportDriver({ openTimeoutMs: 2000, writeTimeoutMs: 1000 });
  await driver.write(printer, Buffer.from('FIRST\n'));
  await driver.release(printer);
  await driver.write(printer, Buffer.from('SECOND\n'));
  const probe = await driver.probe(printer);
  const content = fs.readFileSync(filePort, 'utf8');
  // A file port reopens at offset 0 (a real COM device has no
  // offset), so SECOND overwriting FIRST still proves the reopen
  // write landed on the new handle.
  ok(probe.connected && content.includes('SECOND'),
    'release ke foran baad reopen: doosra write bhi gaya, handle connected');
  await driver.release(printer);
  fs.rmSync(dir, { recursive: true, force: true });
}


/* 18. v1.5.3 field report: one Bluetooth printer connects, the second
   does not; disconnecting the first lets the second connect. Probes
   must run one printer at a time (no simultaneous Bluetooth opens),
   and one printer connecting clears the other's backoff/circuit so
   it retries immediately instead of waiting out a cooldown. */
{
  let activeProbes = 0;
  let maxActiveProbes = 0;
  let billUp = false;
  const driver = {
    async probe(printer) {
      activeProbes += 1;
      maxActiveProbes = Math.max(maxActiveProbes, activeProbes);
      await sleep(40);
      activeProbes -= 1;
      return printer.slot === 'KOT1' || !billUp
        ? { connected: false, reason: 'UNKNOWN_4094:COM7' }
        : { connected: true };
    },
    async write() {},
    async release() {},
  };
  const m = new PrinterTransportManager({
    driver, fallbackEnabled: true,
    reconnectBaseMs: 5000, reconnectMaxMs: 60000,
    circuitFailureThreshold: 2, circuitCooldownMs: 120000,
    random: () => 0.5,
  });
  m.registerPrinter({ ...BILL_BT });
  m.registerPrinter({ ...KOT1_BT });
  // Both fail twice: Kitchen circuit opens with a long cooldown.
  await m.probeAll();
  await m.probeAll();
  let kot = m.getStatuses().find((x) => x.slot === 'KOT1');
  ok(maxActiveProbes === 1, 'probes ek waqt mein ek printer, simultaneous Bluetooth open nahi',
    `maxActiveProbes=${maxActiveProbes}`);
  ok(kot.circuitState === 'OPEN' && kot.nextRetryAt !== null,
    'lagataar fail par Kitchen circuit OPEN cooldown mein');
  // Bill now connects: adapter proven, Kitchen cooldown must clear
  // in the same round so the next automatic tick retries it at once.
  billUp = true;
  await m.probeAll();
  kot = m.getStatuses().find((x) => x.slot === 'KOT1');
  ok(m.getStatuses().find((x) => x.slot === 'BILL').connected, 'Bill connected');
  ok(kot.circuitState === 'CLOSED'
    && Date.parse(kot.nextRetryAt) - Date.now() < 10000,
    'ek printer connect honay par doosre ka circuit clear, retry seconds mein (120s cooldown nahi)',
    JSON.stringify({ circuit: kot.circuitState, next: kot.nextRetryAt }));
}

/* 19. Discovery after re-pair: two SPP nodes for one MAC address, the
   present (live) COM port wins over the stale non-present leftover. */
{
  const d = parsePrinterDiscovery({
    bluetooth: [
      { FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_86677ADAA6CF\\8&2' },
    ],
    ports: [
      { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'Unknown', Present: false,
        InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&2&0&86677ADAA6CF_C00000000',
        PortName: 'COM5', BluetoothAddress: '86677ADAA6CF' },
      { FriendlyName: 'Standard Serial over Bluetooth link (COM7)', Status: 'OK', Present: true,
        InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&9&0&86677ADAA6CF_C00000000',
        PortName: 'COM7', BluetoothAddress: '86677ADAA6CF' },
    ],
    comPorts: ['COM7'],
  });
  ok(d.bluetoothDevices[0]?.comPort === 'COM7',
    're-pair ke baad live COM7 chuna, stale COM5 nahi', JSON.stringify(d.bluetoothDevices));
  ok(comPortForBluetoothAddress(d, '86677ADAA6CF') === 'COM7',
    'MAC se bhi live present port resolve hota hai');
}

/* 20. v1.5.5 bounded coordinator: a stalled first Bluetooth open is
   ended at the open deadline (the production worker process is
   terminated; this in-process fake can only be abandoned, and its
   late handle must be closed), then the second printer connects.
   Before the deadline the second physical open must not start. */
{
  const starts=[]; const closes=[]; let releaseFirst;
  const firstGate=new Promise(r=>{releaseFirst=r;});
  const handle=(path)=>({async write(){return{bytesWritten:1};},
    async close(){closes.push(path);},async stat(){return{};}});
  const driver=createWindowsTransportDriver({probeTimeoutMs:20,openTimeoutMs:250,
    bluetoothSettleMs:0,staleVerifyMs:0,
    openHandle: async(path)=>{starts.push(path); if(starts.length===1) await firstGate; return handle(path);}});
  const a={...BILL_BT,comPort:'COM81',bluetoothAddress:'AA:BB:CC:DD:EE:01'};
  const b={...KOT1_BT,comPort:'COM82',bluetoothAddress:'AA:BB:CC:DD:EE:02'};
  const pa=driver.probe(a); const pb=driver.probe(b);
  await sleep(80);
  ok(starts.length===1,'deadline se pehle dusra Bluetooth open start nahi hua',JSON.stringify(starts));
  await Promise.all([pa,pb]); // both report CONNECTING at the probe timeout
  let rb={connected:false};
  for(let i=0;i<40 && !rb.connected;i++){ await sleep(50); rb=await driver.probe(b); }
  ok(starts.length===2 && rb.connected,'stalled pehla open deadline par khatam, dusra connect hua');
  releaseFirst(); await sleep(30);
  ok(closes.length===1,'late land honay wala abandoned handle foran close hua',JSON.stringify(closes));
  await driver.release(a); await driver.release(b);
}
/* 21. Different MAC identities sharing one endpoint are rejected;
   same printer on multiple slots remains allowed. */
{
  const m=new PrinterTransportManager({driver:fakeDriver()});
  ok(m.registerPrinter({...BILL_BT,comPort:'COM83',bluetoothAddress:'AA:BB:CC:DD:EE:01'}).ok,'pehla MAC COM83 register');
  const bad=m.registerPrinter({...KOT1_BT,comPort:'COM83',bluetoothAddress:'AA:BB:CC:DD:EE:02'});
  ok(!bad.ok && bad.error==='ENDPOINT_IDENTITY_CONFLICT','dusra MAC same endpoint reject');
  ok(m.registerPrinter({...KOT1_BT,comPort:'COM83',bluetoothAddress:'AA:BB:CC:DD:EE:01'}).ok,'same printer multiple slots allowed');
}
/* 22. Stale COM belonging to another MAC is cleared, not used. */
{
  const discovery=parsePrinterDiscovery({bluetooth:[{FriendlyName:'JP80M_A6CF',Status:'OK',InstanceId:'BTHENUM\\DEV_86677ADAA6CF\\8&2'}],
    ports:[{FriendlyName:'Standard Serial over Bluetooth link (COM84)',Status:'OK',Present:true,InstanceId:'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\7&2&0&112233445566_C00000000',PortName:'COM84',BluetoothAddress:'112233445566'}],comPorts:['COM84']});
  ok(!bluetoothEndpointMatchesMac(discovery,'86677ADAA6CF','COM84'),'stale COM MAC mismatch proof');
  const out=remapBluetoothPorts([{...KOT1_BT,comPort:'COM84',bluetoothAddress:'86:67:7A:DA:A6:CF'}],discovery);
  ok(out.printers[0].comPort==='' ,'stale COM clear, wrong printer par print nahi');
}
console.log(`\nMulti-Bluetooth test PASS (${checks} checks)`);
