/**
 * Printer discovery tests (v1.2.5, requirement dated 2026-12-19):
 * three slots are always present (Bill / Kitchen 1 / Kitchen 2),
 * actual ports are fetched from the system, paired Bluetooth
 * printers appear in the dropdown by name, and no COM port is typed.
 */
import fs from 'node:fs';
import { parsePrinterDiscovery, comPortForBluetoothName, comPortForBluetoothAddress, resolveBluetoothDevice } from '../dist/printer-discovery.js';
import { resolveEnrollPrinters, normalizePrinterSlots } from '../dist/index.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}

/* Raw Windows-style list: two paired Bluetooth printers, adapter and
   service entries, one USB serial port, and Bluetooth serial ports
   with registry PortName values. */
const d = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'Intel(R) Wireless Bluetooth(R)', Status: 'OK', InstanceId: 'USB\\VID_8087&PID_0AAA\\1' },
    { FriendlyName: 'Bluetooth Device (RFCOMM Protocol TDI)', Status: 'OK', InstanceId: 'BTH\\MS_RFCOMM\\1' },
    { FriendlyName: 'JP80M_A6CF', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
    { FriendlyName: 'JP80M_K2', Status: 'Unknown', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&2' },
  ],
  ports: [
    { FriendlyName: 'USB Serial Port (COM3)', Status: 'OK', InstanceId: 'USB\\VID_1A86&PID_7523\\1', PortName: 'COM3' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&4', PortName: 'COM6' },
  ],
  printers: [{ FriendlyName: 'XP-80C', Status: 'OK', InstanceId: 'USBPRINT\\XP-80C\\1' }],
  comPorts: ['COM3', 'COM5', 'COM6'],
});
ok(d.bluetoothDevices.map((x) => x.name).join(',') === 'JP80M_A6CF,JP80M_K2',
  'paired Bluetooth naam se, adapter/service noise bahar', JSON.stringify(d.bluetoothDevices));
ok(comPortForBluetoothName(d, 'JP80M_A6CF') === 'COM5', 'Kitchen 1 naam se port map khud');
ok(comPortForBluetoothName(d, 'JP80M_K2') === 'COM6', 'Kitchen 2 naam se port map khud');
ok(d.comPorts.map((x) => x.port).join(',') === 'COM3,COM5,COM6',
  'sirf asal system ports, COM1..COM16 jaali list nahi');
ok(d.comPorts.find((x) => x.port === 'COM3').kind === 'USB', 'USB port alag pehchana');
ok(d.comPorts.find((x) => x.port === 'COM5').bluetoothName === 'JP80M_A6CF', 'BT port par printer naam');

/* One Bluetooth printer with no name on the port: selecting the name
   still connects. */
const one = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_112233445566\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM7)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}\\8&9', PortName: 'COM7' }],
  comPorts: ['COM7'],
});
ok(comPortForBluetoothName(one, 'JP80M_02DC') === 'COM7', 'ek paired printer: naam se khud map');

/* Three slots are always present, including from an old two-slot
   configuration. */
const slots = normalizePrinterSlots([
  { stableHardwareId: 'a', displayName: 'Bill', transport: 'COM', purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true, comPort: 'COM3' },
  { stableHardwareId: 'b', displayName: 'KOT', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true, comPort: 'COM5' },
]);
ok(slots.map((x) => x.slot).join(',') === 'BILL,KOT1,KOT2', 'Kitchen 2 slot hamesha banta hai');

/* Enrollment: three slots, explicit name/COM and automatic selection
   (on this machine discovery is empty, so automatic slots are
   disabled and enrollment is not blocked). */
const explicit = await resolveEnrollPrinters({
  slots: JSON.stringify([
    { slot: 'BILL', enabled: true, transport: 'USB', comPort: 'COM3' },
    { slot: 'KOT1', enabled: true, transport: 'BLUETOOTH', comPort: 'COM5', deviceName: 'JP80M_A6CF' },
    { slot: 'KOT2', enabled: true, transport: 'BLUETOOTH', comPort: 'COM6', deviceName: 'JP80M_K2' },
  ]),
});
ok(explicit.length === 3 && explicit[2].slot === 'KOT2' && explicit[2].enabled && explicit[2].bluetoothName === 'JP80M_K2',
  'enrollment teen slots Kitchen 2 samet');
const auto = await resolveEnrollPrinters({
  slots: JSON.stringify([{ slot: 'BILL', auto: true }, { slot: 'KOT1', auto: true }, { slot: 'KOT2', auto: true }]),
});
ok(auto.length === 3, 'Select Automatically par bhi teen slots');
const legacy = await resolveEnrollPrinters({ usbCom: 'COM3', kotCom: 'COM5', kot2Com: 'COM6' });
ok(legacy.length === 3 && legacy[2].comPort === 'COM6', 'purana rasta bhi Kitchen 2 samet');

/* GUI source markers: name dropdown, select-to-connect, no COM typing. */
const gui = fs.readFileSync(new URL('../src/gui.ts', import.meta.url), 'utf8');
ok(gui.includes('enSlot-KOT2') && gui.includes('Kitchen 2 KOT Printer'), 'GUI enrollment mein Kitchen 2 slot');
ok(gui.includes('Paired Bluetooth Printer (choose by name)'), 'GUI Bluetooth naam dropdown');
ok(gui.includes('Select Automatically'), 'GUI Select Automatically');
ok(gui.includes('slotDeviceSelected') && gui.includes("post('/api/reconnect'"), 'select par save + connect test');
ok(!gui.includes('list="comPorts"') && !gui.includes('khud likhen, misal COM3'), 'COM haath se likhne wala field khatam');
ok(!gui.includes("for(var i=1;i<=16;i++)"), 'jaali COM1..COM16 list khatam');

/* Syntax-check the actual GUI page script (so the quoting defect that
   disabled every button cannot recur) and check the devices endpoint. */
const { GuiServer } = await import('../dist/gui.js');
const ctl = {
  status: async () => ({}), reconnect: async () => ({ ok: true, message: '' }),
  testPrint: async () => ({ ok: true, message: '' }), enroll: async () => ({ ok: true, message: '' }),
  saveSettings: async () => ({ ok: true, message: '' }), agentAction: async () => ({ ok: true, message: '' }),
  setAutoStart: async () => ({ ok: true, message: '' }), listPorts: async () => ['COM3', 'COM5', 'COM6'],
  listDevices: async () => d, deviceCheck: async () => ({ items: [], pairSteps: [], driverNote: '' }),
  deviceAction: async () => ({ ok: true, message: '' }),
};
const guiServer = new GuiServer(ctl, 'discovery-test-token-1234', 18298);
const pageUrl = await guiServer.start();
const html = await (await fetch(pageUrl)).text();
new Function(html.split('<script>')[1].split('</script>')[0]);
ok(true, 'GUI page script syntax theek, button dead nahi honge');
const dev = await (await fetch('http://127.0.0.1:18298/api/devices', {
  headers: { 'x-zb-gui-token': 'discovery-test-token-1234' },
})).json();
ok(dev.bluetoothDevices.length === 2 && dev.comPorts.length === 3, 'devices endpoint paired naam + asal ports deta hai');
await guiServer.stop();

/* Field case (2026-12-21): PnP returns only "Generic Access Profile"
   nodes (three devices); the actual JP80M names are in the registry
   BTHPORT key and the SPP ports carry service-GUID InstanceIds. The
   dropdown must show the JP80M names, never GAP entries, and ports
   are mapped by name. */
const gap = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'Generic Access Profile', Status: 'OK', InstanceId: 'BTHENUM\\{00001800-0000-1000-8000-00805F9B34FB}_VID&0001000F_PID&1200\\7&1&0&AABBCCDDEE01_C00000000' },
    { FriendlyName: 'Generic Access Profile', Status: 'OK', InstanceId: 'BTHENUM\\{00001800-0000-1000-8000-00805F9B34FB}_VID&0001000F_PID&1200\\7&1&0&AABBCCDDEE02_C00000000' },
    { FriendlyName: 'Generic Access Profile', Status: 'OK', InstanceId: 'BTHENUM\\{00001800-0000-1000-8000-00805F9B34FB}_VID&0001000F_PID&1200\\7&1&0&AABBCCDDEE03_C00000000' },
    { FriendlyName: 'Serial Port Profile', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&AABBCCDDEE01_C00000000' },
  ],
  btRegistry: [
    { Mac: 'aabbccddee01', Name: 'JP80M_02DC\0' },
    { Mac: 'aabbccddee02', Name: 'JP80M_A6CF\0' },
    { Mac: 'aabbccddee03', Name: 'micro-printer\0' },
  ],
  ports: [
    { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&AABBCCDDEE01_C00000000', PortName: 'COM5' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&AABBCCDDEE02_C00000000', PortName: 'COM6' },
  ],
  comPorts: ['COM5', 'COM6'],
});
ok(!gap.bluetoothDevices.some((x) => /generic access/i.test(x.name)), 'Generic Access Profile dropdown mein kabhi nahi', JSON.stringify(gap.bluetoothDevices));
ok(gap.bluetoothDevices.map((x) => x.name).join(',') === 'JP80M_02DC,JP80M_A6CF,micro-printer',
  'asal JP80M naam registry se dropdown mein', JSON.stringify(gap.bluetoothDevices));
ok(comPortForBluetoothName(gap, 'JP80M_02DC') === 'COM5' && comPortForBluetoothName(gap, 'JP80M_A6CF') === 'COM6',
  'JP80M naam se sahi COM port map, dono alag');


/* v1.4.3 regression: two printers share the name "JP80M"; ports are
   separated by MAC address and both must not receive the first port. */
const sameName = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' },
    { FriendlyName: 'JP80M', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE02\\8&2' },
  ],
  ports: [
    { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&AABBCCDDEE01_C00000000', PortName: 'COM5' },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&AABBCCDDEE02_C00000000', PortName: 'COM6' },
  ],
  comPorts: ['COM5', 'COM6'],
});
ok(sameName.bluetoothDevices.length === 2
  && sameName.bluetoothDevices.map((x) => x.comPort).sort().join(',') === 'COM5,COM6',
  'ek naam ke do JP80M: MAC se alag alag port, ek port dono ko nahi', JSON.stringify(sameName.bluetoothDevices));

/* A leftover port from an old pairing (a different MAC address) must
   not be mapped to the new device, or the PAIRED_NO_PORT guidance
   would be hidden. */
const stalePort = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM8)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\\7&1&0&999999999999_C00000000', PortName: 'COM8' }],
  comPorts: ['COM8'],
});
ok(stalePort.bluetoothDevices[0].comPort === '', 'doosre MAC wala purana port map nahi hua, paired-no-port sach raha');

/* A PnP name-only node plus a registry MAC entry produce one
   dropdown entry. */
const dup = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\SOMETHING\\8&1' }],
  btRegistry: [{ Mac: 'aabbccddee01', Name: 'JP80M_02DC\0' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE01\\8&3', PortName: 'COM5' }],
  comPorts: ['COM5'],
});
ok(dup.bluetoothDevices.length === 1 && dup.bluetoothDevices[0].comPort === 'COM5',
  'ek printer dropdown mein ek hi dafa, port ke sath', JSON.stringify(dup.bluetoothDevices));

const usbDup = parsePrinterDiscovery({
  printers: [
    { FriendlyName: 'XP-80C', Status: 'OK', InstanceId: 'USBPRINT\\XP-80C\\1' },
    { FriendlyName: 'XP-80C', Status: 'OK', InstanceId: 'USBPRINT\\XP-80C\\2' },
  ],
  bluetooth: [{ FriendlyName: 'Shahid Printer', Status: 'OK', InstanceId: 'BTHENUM\\DEV_AABBCCDDEE09\\8&1' }],
});
ok(usbDup.usbPrinters.join(',') === 'XP-80C', 'USB printer duplicate dropdown entry nahi');
ok(usbDup.bluetoothDevices.some((x) => x.name === 'Shahid Printer'), 'naam mein hid substring wala printer noise nahi');


/* MAC address is the primary identity: the shared name resolves to
   nothing on its own, each address resolves to its own port, and a
   legacy name-only slot migrates only when it is unambiguous. */
ok(comPortForBluetoothAddress(sameName, 'AA:BB:CC:DD:EE:01') === 'COM5'
  && comPortForBluetoothAddress(sameName, 'aabbccddee02') === 'COM6',
  'each MAC address resolves to its own COM port');
ok(comPortForBluetoothName(sameName, 'JP80M') === '',
  'a shared display name never guesses between two printers');
ok(resolveBluetoothDevice(sameName, { bluetoothAddress: 'AABBCCDDEE02', deviceName: 'JP80M', comPort: 'COM5' })?.comPort === 'COM6',
  'MAC identity outranks a stale saved port and the shared name');
ok(resolveBluetoothDevice(sameName, { deviceName: 'JP80M' }) === undefined,
  'ambiguous legacy name-only slot does not migrate by guessing');
ok(resolveBluetoothDevice(sameName, { deviceName: 'JP80M', comPort: 'COM6' })?.mac === 'AABBCCDDEE02',
  'legacy same-name slot migrates through its saved port to that MAC address');
ok(resolveBluetoothDevice(d, { deviceName: 'JP80M_A6CF', comPort: 'COM6' })?.mac === 'AABBCCDDEE01',
  'unique legacy name migrates to its MAC address even on a stale port');

/* Enrollment keeps two same-name printers on separate slots by MAC. */
const sameNameSlots = await resolveEnrollPrinters({
  slots: JSON.stringify([
    { slot: 'BILL', enabled: true, transport: 'BLUETOOTH', comPort: 'COM5', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE01' },
    { slot: 'KOT1', enabled: true, transport: 'BLUETOOTH', comPort: 'COM6', deviceName: 'JP80M', bluetoothAddress: 'AABBCCDDEE02' },
    { slot: 'KOT2', enabled: false, transport: 'BLUETOOTH', comPort: '', deviceName: '' },
  ]),
});
ok(sameNameSlots[0].bluetoothAddress === 'AABBCCDDEE01' && sameNameSlots[1].bluetoothAddress === 'AABBCCDDEE02'
  && sameNameSlots[0].comPort !== sameNameSlots[1].comPort,
  'same-name printers enrol on separate slots with separate MAC identities');
ok(gui.includes('bluetoothAddress') && gui.includes('bluetoothLabel'),
  'GUI slot options carry the MAC identity and disambiguate shared names');

/* Field case (2026-12-21, v1.5.0): Windows Bluetooth settings showed
   COM5 outgoing for JP80M_A6CF and COM6 outgoing for JP80M_02DC, but
   both printers were disconnected, so their SPP port nodes were
   installed yet not present. A present-only query hid both ports and
   the app reported "paired but no serial port". The SPP node
   InstanceId carries the service GUID, not the MAC address; the
   address arrives as a device property. Both ports must map by MAC
   address, while stale non-present leftovers stay hidden. */
const fieldPorts = parsePrinterDiscovery({
  bluetooth: [
    { FriendlyName: 'JP80M_02DC', Status: 'Unknown', InstanceId: 'BTHENUM\\DEV_86677AB302DC\\8&1' },
    { FriendlyName: 'JP80M_A6CF', Status: 'Unknown', InstanceId: 'BTHENUM\\DEV_86677ADAA6CF\\8&2' },
  ],
  ports: [
    { FriendlyName: 'Standard Serial over Bluetooth link (COM5)', Status: 'Unknown', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\8&3', PortName: 'COM5', BluetoothAddress: '86677ADAA6CF', Present: false },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'Unknown', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\8&4', PortName: 'COM6', BluetoothAddress: '86677AB302DC', Present: false },
    { FriendlyName: 'Standard Serial over Bluetooth link (COM9)', Status: 'Unknown', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\8&5', PortName: 'COM9', BluetoothAddress: '999999999999', Present: false },
    { FriendlyName: 'USB Serial Port (COM10)', Status: 'Unknown', InstanceId: 'USB\\VID_1A86&PID_7523\\1', PortName: 'COM10', Present: false },
  ],
  comPorts: ['COM5', 'COM6'],
});
ok(comPortForBluetoothName(fieldPorts, 'JP80M_A6CF') === 'COM5',
  'disconnected Kitchen printer maps to its outgoing COM5 by MAC address');
ok(comPortForBluetoothName(fieldPorts, 'JP80M_02DC') === 'COM6',
  'disconnected Bill printer maps to its outgoing COM6 by MAC address');
ok(!fieldPorts.comPorts.some((p) => p.port === 'COM9' || p.port === 'COM10'),
  'stale non-present leftovers with no paired owner stay hidden',
  JSON.stringify(fieldPorts.comPorts));
ok(fieldPorts.comPorts.find((p) => p.port === 'COM5').kind === 'BLUETOOTH'
  && fieldPorts.comPorts.find((p) => p.port === 'COM5').bluetoothName === 'JP80M_A6CF',
  'non-present SPP port keeps Bluetooth kind and printer name');

/* The parent device node also carries the MAC identity when the
   address property is unavailable. */
const parentMapped = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'Unknown', InstanceId: 'BTHENUM\\DEV_86677AB302DC\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM6)', Status: 'Unknown', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\8&4', PortName: 'COM6', Parent: 'BTHENUM\\DEV_86677AB302DC\\8&1', Present: false }],
  comPorts: ['COM6'],
});
ok(comPortForBluetoothName(parentMapped, 'JP80M_02DC') === 'COM6',
  'parent DEV node identifies the disconnected SPP port');

console.log(`\nDiscovery test PASS (${checks} checks)`);
