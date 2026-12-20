/**
 * P05 connector sakhti test — pairing wajah+guide, COM naam se remap,
 * test-print gate, sync PowerShell delete.
 */
import fs from 'node:fs';
import { connectorHealth, remapBluetoothPorts, setupGate, printerIdentity } from '../dist/connector-health.js';
import { parsePrinterDiscovery } from '../dist/printer-discovery.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}

const kot1 = {
  stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer',
  transport: 'BLUETOOTH', purpose: 'KOT', slot: 'KOT1', enabled: true,
  deviceName: 'JP80M_A6CF', bluetoothName: 'JP80M_A6CF', comPort: 'COM5', kitchenName: 'Kitchen 1',
};
const paired = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM9)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM9' }],
  printers: [], comPorts: ['COM9'],
});
const unpaired = parsePrinterDiscovery({ bluetooth: [], ports: [], printers: [], comPorts: [] });
const noPort = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' }],
  ports: [], printers: [], comPorts: [],
});

// Pairing hatao -> wajah + guide button
let h = connectorHealth({ printer: kot1, connected: false, disconnectReason: 'PORT_UNAVAILABLE:COM5', discovery: unpaired });
ok(h.state === 'NOT_PAIRED' && /not paired/.test(h.guidance) && h.action === 'bluetooth-settings',
  'pairing nahi to wajah + Bluetooth Settings guide', JSON.stringify(h));
h = connectorHealth({ printer: kot1, connected: false, disconnectReason: null, discovery: noPort });
ok(h.state === 'PAIRED_NO_PORT' && /no serial port/.test(h.guidance), 'pair hai port nahi to wajah saaf');
h = connectorHealth({ printer: kot1, connected: false, disconnectReason: 'EBUSY: resource busy', discovery: paired });
ok(h.state === 'DRIVER_CLAIMED' && /holding this printer/.test(h.guidance), 'driver claim kare to wajah saaf');
h = connectorHealth({ printer: { ...kot1, enabled: false }, connected: false, disconnectReason: 'SLOT_OFF', discovery: paired });
ok(h.state === 'SLOT_OFF' && /slot is off/.test(h.guidance), 'SLOT_OFF khamosh nahi, wajah ke sath');

// COM badlo -> naam se khud pehchan
const remapped = remapBluetoothPorts([kot1], paired);
ok(remapped.printers[0].comPort === 'COM9' && remapped.changes[0].from === 'COM5',
  'COM5 se COM9 naam se khud remap', JSON.stringify(remapped.changes));
ok(remapBluetoothPorts(remapped.printers, paired).changes.length === 0, 'remap dobara nahi hota');

// Test-print gate
h = connectorHealth({ printer: remapped.printers[0], connected: true, disconnectReason: null, discovery: paired });
ok(h.state === 'TEST_PRINT_PENDING' && h.action === 'test-print', 'connected lekin test print baqi = setup adhoora');
let gate = setupGate([h]);
ok(!gate.complete && /not complete/.test(gate.message), 'gate band jab tak test pass na ho');
const records = { KOT1: { identity: printerIdentity(remapped.printers[0]), at: new Date().toISOString() } };
h = connectorHealth({ printer: remapped.printers[0], connected: true, disconnectReason: null, discovery: paired, testRecords: records });
ok(h.state === 'READY' && setupGate([h]).complete, 'apne printer par test pass = setup mukammal');
// Device badla to pass void
const changed = { ...remapped.printers[0], deviceName: 'JP80M_NEW', bluetoothName: 'JP80M_NEW' };
h = connectorHealth({ printer: changed, connected: true, disconnectReason: null, discovery: null, testRecords: records });
ok(h.state === 'TEST_PRINT_PENDING', 'printer badla to purana test pass void');
gate = setupGate([connectorHealth({ printer: { ...kot1, enabled: false }, connected: false, disconnectReason: 'SLOT_OFF', discovery: paired })]);
ok(!gate.complete && /no printer slot is on/.test(gate.message), 'koi slot ON nahi = setup mukammal nahi (SLOT_OFF masla band)');

// Sync PowerShell delete, GUI banner maujood
const indexSrc = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
ok(!/execFileSync\(|spawnSync\(/.test(indexSrc), 'sync PowerShell code delete, sab async');
const guiSrc = fs.readFileSync(new URL('../src/gui.ts', import.meta.url), 'utf8');
ok(guiSrc.includes('setupBanner') && guiSrc.includes('guidanceAction'), 'GUI setup banner + guide button maujood');
const { GuiServer } = await import('../dist/gui.js');
const ctl = { status: async () => ({}), reconnect: async () => ({ok:true,message:''}),
  testPrint: async () => ({ok:true,message:''}), enroll: async () => ({ok:true,message:''}),
  saveSettings: async () => ({ok:true,message:''}), agentAction: async () => ({ok:true,message:''}),
  setAutoStart: async () => ({ok:true,message:''}), listPorts: async () => [],
  listDevices: async () => unpaired, deviceCheck: async () => ({items:[],pairSteps:[],driverNote:''}),
  deviceAction: async () => ({ok:true,message:''}) };
const srv = new GuiServer(ctl, 'p05-test-token-123456', 18299);
const url = await srv.start();
const html = await (await fetch(url)).text();
new Function(html.split('<script>')[1].split('</script>')[0]);
ok(html.includes('setupBanner'), 'GUI page script syntax theek, banner render hota hai');
await srv.stop();

console.log(`\nConnector P05 test PASS (${checks} checks)`);
