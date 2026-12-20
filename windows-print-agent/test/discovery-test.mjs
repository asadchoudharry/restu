/**
 * Printer discovery v1.2.5 test — owner order 2026-12-19:
 * teen slots hamesha (Bill / Kitchen 1 / Kitchen 2), system se asal
 * ports fetch, paired Bluetooth NAAM se dropdown, COM likhna nahi.
 */
import fs from 'node:fs';
import { parsePrinterDiscovery, comPortForBluetoothName } from '../dist/printer-discovery.js';
import { resolveEnrollPrinters, normalizePrinterSlots } from '../dist/index.js';

let checks = 0;
function ok(cond, label, extra = '') {
  checks += 1;
  if (!cond) { console.error(`FAIL ${checks}: ${label} ${extra}`); process.exit(1); }
  console.log(`ok ${checks} - ${label}`);
}

/* Windows jaisi raw list: 2 paired BT printers, adapter/service noise,
   1 USB serial, BT serial ports registry PortName ke sath. */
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

/* Ek BT printer, port par naam nahi: phir bhi naam select = connect. */
const one = parsePrinterDiscovery({
  bluetooth: [{ FriendlyName: 'JP80M_02DC', Status: 'OK', InstanceId: 'BTHENUM\\DEV_112233445566\\8&1' }],
  ports: [{ FriendlyName: 'Standard Serial over Bluetooth link (COM7)', Status: 'OK', InstanceId: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}\\8&9', PortName: 'COM7' }],
  comPorts: ['COM7'],
});
ok(comPortForBluetoothName(one, 'JP80M_02DC') === 'COM7', 'ek paired printer: naam se khud map');

/* Teen slots hamesha, purani 2-slot config se bhi. */
const slots = normalizePrinterSlots([
  { stableHardwareId: 'a', displayName: 'Bill', transport: 'COM', purpose: 'BILL_DOCUMENT', slot: 'BILL', enabled: true, comPort: 'COM3' },
  { stableHardwareId: 'b', displayName: 'KOT', transport: 'BLUETOOTH', purpose: 'KOT_KITCHEN_1', slot: 'KOT1', enabled: true, comPort: 'COM5' },
]);
ok(slots.map((x) => x.slot).join(',') === 'BILL,KOT1,KOT2', 'Kitchen 2 slot hamesha banta hai');

/* Enrollment: teen slots, explicit naam/COM aur auto (is machine par
   discovery khali hai to auto slots disabled, enroll nahi rukta). */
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

/* GUI source markers: naam dropdown, select-par-connect, COM typing nahi. */
const gui = fs.readFileSync(new URL('../src/gui.ts', import.meta.url), 'utf8');
ok(gui.includes('enSlot-KOT2') && gui.includes('Kitchen 2 KOT Printer'), 'GUI enrollment mein Kitchen 2 slot');
ok(gui.includes('Paired Bluetooth Printer (choose by name)'), 'GUI Bluetooth naam dropdown');
ok(gui.includes('Select Automatically'), 'GUI Select Automatically');
ok(gui.includes('slotDeviceSelected') && gui.includes("post('/api/reconnect'"), 'select par save + connect test');
ok(!gui.includes('list="comPorts"') && !gui.includes('khud likhen, misal COM3'), 'COM haath se likhne wala field khatam');
ok(!gui.includes("for(var i=1;i<=16;i++)"), 'jaali COM1..COM16 list khatam');

/* Asal GUI page ka script syntax-check (quoting bug se saare button
   dead ho jane wali ghalti dobara na ho) + devices endpoint. */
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

console.log(`\nDiscovery test PASS (${checks} checks)`);
