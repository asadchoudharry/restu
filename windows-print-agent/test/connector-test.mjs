/**
 * Connector strictness tests: pairing reason and guidance, COM
 * remapping by Bluetooth name, the test-print gate, and removal of
 * synchronous PowerShell calls.
 */
import fs from 'node:fs';
import { connectorHealth, remapBluetoothPorts, restoreBluetoothIdentity, setupGate, printerIdentity, planBluetoothSetup, humanDisconnectReason, testPassedFor } from '../dist/connector-health.js';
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

// Pairing removed: reason and guidance button are shown.
let h = connectorHealth({ printer: kot1, connected: false, disconnectReason: 'PORT_UNAVAILABLE:COM5', discovery: unpaired });
ok(h.state === 'NOT_PAIRED' && /not paired/.test(h.guidance) && h.action === 'bluetooth-settings',
  'pairing nahi to wajah + Bluetooth Settings guide', JSON.stringify(h));
h = connectorHealth({ printer: kot1, connected: false, disconnectReason: null, discovery: noPort });
ok(h.state === 'PAIRED_NO_PORT' && /no serial port/.test(h.guidance), 'pair hai port nahi to wajah saaf');
h = connectorHealth({ printer: kot1, connected: false, disconnectReason: 'EBUSY: resource busy', discovery: paired });
ok(h.state === 'DRIVER_CLAIMED' && /holding this printer/.test(h.guidance), 'driver claim kare to wajah saaf');
h = connectorHealth({ printer: { ...kot1, enabled: false }, connected: false, disconnectReason: 'SLOT_OFF', discovery: paired });
ok(h.state === 'SLOT_OFF' && /slot is off/.test(h.guidance), 'SLOT_OFF khamosh nahi, wajah ke sath');

// COM port changed: the printer is re-identified by name.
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
// The MAC address is the identity and the name is display only:
// renaming the same printer keeps the pass, another printer voids it.
const renamed = { ...remapped.printers[0], deviceName: 'JP80M_NEW', bluetoothName: 'JP80M_NEW' };
h = connectorHealth({ printer: renamed, connected: true, disconnectReason: null, discovery: null, testRecords: records });
ok(h.state === 'READY', 'renaming the same MAC printer keeps the test pass');
const changed = { ...remapped.printers[0], bluetoothAddress: 'AABBCCDDEE99' };
h = connectorHealth({ printer: changed, connected: true, disconnectReason: null, discovery: null, testRecords: records });
ok(h.state === 'TEST_PRINT_PENDING', 'a different MAC printer voids the old test pass');
gate = setupGate([connectorHealth({ printer: { ...kot1, enabled: false }, connected: false, disconnectReason: 'SLOT_OFF', discovery: paired })]);
ok(!gate.complete && /no printer slot is on/.test(gate.message), 'koi slot ON nahi = setup mukammal nahi (SLOT_OFF masla band)');

// Synchronous PowerShell calls removed; GUI banner present.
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


// Field case (2026-12-21): all three slots on the old USB COM4, both
// JP80M printers paired and connected, plus a third micro-printer.
// The plan assigns Bill=02DC and Kitchen=A6CF, with Kitchen 2 off.
const stale = ['BILL','KOT1','KOT2'].map((slot) => ({
  stableHardwareId: 'slot-'+slot.toLowerCase(), displayName: slot, transport: 'COM',
  purpose: slot === 'BILL' ? 'BILL' : 'KOT', slot, enabled: true, deviceName: '', bluetoothName: '', comPort: 'COM4',
}));
const twoBt = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'micro-printer', Status: 'OK', InstanceId: 'BTHENUM\\DEV_111111111111\\8&1' },
    { FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&1' },
    { FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
  ],
  ports: [
    { FriendlyName: 'Standard Serial over Bluetooth link (COM7)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_111111111111\\8&3', PortName: 'COM7' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&3', PortName: 'COM6' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' },
  ],
  printers: [], comPorts: ['COM5','COM6','COM7'],
});
let plan = planBluetoothSetup(stale, twoBt, { BILL: false, KOT1: false, KOT2: false });
ok(plan.needed && plan.slots[0].deviceName === 'JP80M_02DC' && plan.slots[1].deviceName === 'JP80M_A6CF'
  && plan.slots[2].enabled === false, 'stale COM4 slots: Bill 02DC Kitchen A6CF naam se, micro-printer slot nahi leta', JSON.stringify(plan));
ok(!/COM4|PORT_UNAVAILABLE/.test(plan.message) && /Set Up Bluetooth Printers/.test(plan.message),
  'setup banner professional English, internal code nahi');
plan = planBluetoothSetup(stale.map((x,i)=> i<2 ? {...x, transport:'BLUETOOTH', deviceName:['JP80M_02DC','JP80M_A6CF'][i]} : {...x, enabled:false}), twoBt, { BILL: true, KOT1: true });
ok(!plan.needed, 'slots pehle se Bluetooth naam par hon to auto-repair nahi chalta');
ok(humanDisconnectReason('PORT_UNAVAILABLE:COM4') === 'the saved printer port is not available on this computer'
  && !/PORT_|COM4/.test(humanDisconnectReason('PORT_UNAVAILABLE:COM4')), 'internal code screen par nahi, professional English wajah');
ok(guiSrc.includes('btSetupBanner') && guiSrc.includes('Set Up Bluetooth Printers'), 'GUI one-click Bluetooth setup banner maujood');
ok(indexSrc.includes('setup-bluetooth-printers') && indexSrc.includes('Stale printer slots repaired automatically'),
  'auto-repair + one-click action dono maujood');


/* v1.4.3 regression: if any slot is connected, auto-repair must not
   run; the owner's USB/LAN assignment must not be overwritten with
   Bluetooth assignments. */
plan = planBluetoothSetup(stale, twoBt, { BILL: true, KOT1: false, KOT2: false });
ok(!plan.needed, 'Bill connected, Kitchen band: auto-repair nahi chalta, owner assignment mehfooz');

/* If the owner set Bill=A6CF and Kitchen=02DC, the one-click plan
   must not swap them, and kitchen names are preserved. */
const ownerSet = [
  { stableHardwareId: 'slot-bill', displayName: 'Bill', transport: 'BLUETOOTH', purpose: 'BILL', slot: 'BILL', enabled: true, deviceName: 'JP80M_A6CF', bluetoothName: 'JP80M_A6CF', comPort: 'COM6', kitchenName: '' },
  { stableHardwareId: 'slot-kot1', displayName: 'K1', transport: 'BLUETOOTH', purpose: 'KOT', slot: 'KOT1', enabled: true, deviceName: 'JP80M_02DC', bluetoothName: 'JP80M_02DC', comPort: 'COM5', kitchenName: 'Tandoor' },
  { stableHardwareId: 'slot-kot2', displayName: 'K2', transport: 'BLUETOOTH', purpose: 'KOT', slot: 'KOT2', enabled: false, deviceName: '', bluetoothName: '', comPort: '', kitchenName: 'Kitchen 2' },
];
plan = planBluetoothSetup(ownerSet, twoBt, {});
ok(plan.slots[0].deviceName === 'JP80M_A6CF' && plan.slots[1].deviceName === 'JP80M_02DC'
  && plan.slots[1].kitchenName === 'Tandoor' && plan.slots[2].enabled === false,
  'one-click plan owner assignment swap nahi karta, kitchen naam preserve', JSON.stringify(plan.slots));

/* Single Bluetooth printer: all three slots use it (convenience). */
const oneBt = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' }],
  printers: [], comPorts: ['COM5'],
});
plan = planBluetoothSetup(stale, oneBt, { BILL: false, KOT1: false, KOT2: false });
ok(plan.needed && plan.slots.every((x) => x.enabled && x.deviceName === 'JP80M_02DC'),
  'single printer teeno slots map sahulat barqarar');

/* With three actual JP printers, Kitchen 2 receives the third. */
const threeBt = parsePrinterDiscovery({
  bluetooth: ['JP80M_02DC', 'JP80M_A6CF', 'JP80M_K2'].map((n, i) => ({ FriendlyName: n, Status: 'OK', InstanceId: `BTHENUM\\DEV_AABBCCDDEE0${i + 1}\\8&1` })),
  ports: [5, 6, 7].map((c, i) => ({ FriendlyName: `Standard Serial over Bluetooth link (COM${c})`, Status: 'OK', InstanceId: `BTHENUM\\DEV_AABBCCDDEE0${i + 1}\\8&3`, PortName: `COM${c}` })),
  printers: [], comPorts: ['COM5', 'COM6', 'COM7'],
});
plan = planBluetoothSetup(stale, threeBt, { BILL: false, KOT1: false, KOT2: false });
ok(plan.slots[2].enabled && plan.slots[2].deviceName === 'JP80M_K2', 'teesra asal printer Kitchen 2 ko mila');

/* Single printer on all three slots: one test print covers every slot. */
const singleRec = { BILL: { identity: printerIdentity({ ...kot1, slot: 'BILL' }), at: new Date().toISOString() } };
ok(testPassedFor(kot1, singleRec), 'ek hi printer par test pass doosre slot par bhi mana gaya');

/* A slot stuck on an old COM port reports that reason clearly, with
   no misleading power or range advice. */
h = connectorHealth({ printer: kot1, connected: false, disconnectReason: 'PORT_UNAVAILABLE:COM5', discovery: paired });
ok(h.state === 'NOT_CONNECTED' && /old connection/.test(h.guidance), 'stale COM slot: wajah saaf, Refresh se naam par reconnect', JSON.stringify(h));

ok(!/ECONNREFUSED|192\.168|COM4/.test(humanDisconnectReason('connect ECONNREFUSED 192.168.1.60:9100 COM4')),
  'raw OS message ke code/IP screen par nahi');

/* Field screenshot 2026-12-21: Kitchen A6CF Connected yet carried the
   "paired but no serial port" warning, Kitchen 2 Off showed a
   test-print check, and the setup count said 2 slots. A live
   connection is the truth and an off slot never shows a pass. */
const kitchenReady = connectorHealth({ printer: remapped.printers[0], connected: true, disconnectReason: null, discovery: noPort, testRecords: records });
ok(kitchenReady.state === 'READY' && !/no serial port/.test(kitchenReady.guidance),
  'connected printer par no-serial-port warning nahi', JSON.stringify(kitchenReady));
const offSlot = connectorHealth({ printer: { ...remapped.printers[0], slot: 'KOT2', enabled: false }, connected: false, disconnectReason: 'SLOT_OFF', discovery: noPort, testRecords: records });
ok(offSlot.state === 'SLOT_OFF' && offSlot.testPassed === false, 'off slot par test print check nahi');
const billDown = connectorHealth({ printer: { ...kot1, slot: 'BILL', deviceName: 'JP80M_02DC', bluetoothName: 'JP80M_02DC' }, connected: false, disconnectReason: null, discovery: noPort });
gate = setupGate([billDown, kitchenReady, offSlot]);
ok(!gate.complete && /1 printer slot still/.test(gate.message), 'setup count sirf asal pending slot ginay', gate.message);

/* Field screenshot 2026-12-21 18:23 v1.5.0: teeno slots "USB printer"
   Not connected, 0/3, halanke assignment Bluetooth thi (Bill
   JP80M_02DC no serial port, Kitchen JP80M_A6CF, Kitchen 2 off).
   USB par flip hue slots apni Bluetooth identity par wapas ayen,
   enabled/kitchen preserve ho, asal USB slot na chhue. */
const flippedDiscovery = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&1' },
    { FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
  ],
  ports: [
    { FriendlyName: 'Standard Serial over Bluetooth link (COM9)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM9' },
    { FriendlyName: 'USB Serial Port (COM4)', Status: 'OK', InstanceId: 'USB\\VID_1234&PID_5678\\1', PortName: 'COM4' },
  ],
  printers: [], comPorts: ['COM4', 'COM9'],
});
const flipped = [
  { stableHardwareId: 'slot-bill', displayName: 'Bill Printer', transport: 'COM', purpose: 'BILL', slot: 'BILL', enabled: true, deviceName: 'JP80M_02DC', bluetoothName: '', bluetoothAddress: '', comPort: '', kitchenName: '' },
  { stableHardwareId: 'slot-kot1', displayName: 'Kitchen 1 KOT Printer', transport: 'COM', purpose: 'KOT', slot: 'KOT1', enabled: true, deviceName: '', bluetoothName: '', bluetoothAddress: '', comPort: 'COM9', kitchenName: 'Kitchen 1' },
  { stableHardwareId: 'slot-kot2', displayName: 'Kitchen 2 KOT Printer', transport: 'COM', purpose: 'KOT', slot: 'KOT2', enabled: false, deviceName: '', bluetoothName: '', bluetoothAddress: '', comPort: 'COM4', kitchenName: 'Kitchen 2' },
];
const restoredSlots = restoreBluetoothIdentity(flipped, flippedDiscovery);
ok(restoredSlots.printers[0].transport === 'BLUETOOTH' && restoredSlots.printers[0].deviceName === 'JP80M_02DC' && restoredSlots.printers[0].enabled === true,
  'Bill USB flip se Bluetooth JP80M_02DC wapas, enabled preserve', JSON.stringify(restoredSlots.printers[0]));
ok(restoredSlots.printers[1].transport === 'BLUETOOTH' && restoredSlots.printers[1].deviceName === 'JP80M_A6CF' && restoredSlots.printers[1].kitchenName === 'Kitchen 1',
  'Kitchen Bluetooth port se JP80M_A6CF identity wapas', JSON.stringify(restoredSlots.printers[1]));
ok(restoredSlots.printers[2].transport === 'COM' && restoredSlots.printers[2].enabled === false,
  'asal USB off slot nahi chhua, off preserve', JSON.stringify(restoredSlots.printers[2]));
const billRestoredHealth = connectorHealth({ printer: restoredSlots.printers[0], connected: false, disconnectReason: 'EBUSY', discovery: flippedDiscovery });
ok(billRestoredHealth.state === 'PAIRED_NO_PORT' && /JP80M_02DC/.test(billRestoredHealth.guidance),
  'restored Bill par sach guidance: paired, no serial port', JSON.stringify(billRestoredHealth));

console.log(`\nConnector P05 test PASS (${checks} checks)`);
