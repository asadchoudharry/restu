// GUI design v1.4.2: FULL desktop app window (1280px, saare sections
// visible, nav) - tray sirf icon/options. Page script syntax, asal logo,
// printer cards one-click test print. 560px compact dobara nahi aana chahiye.
import assert from 'node:assert';
import { GuiServer } from '../dist/gui.js';

const status = {
  version: '1.4.2', publisher: 'Rektrs (Private) Limited', running: true,
  cloudConnected: true, heartbeatAgeSec: 2, enrolled: true,
  stationName: 'Cashier Counter PC', cloudBaseUrl: 'https://example.test',
  lanEndpointUrl: 'http://192.168.1.59:18181', autoStart: true,
  printers: [], setup: { complete: true, message: 'ok' },
  settings: { printerFallbackEnabled: true, lanHost: '192.168.1.59', slots: [] },
  edge: { available: true, localOrders: 0, openOrders: 0, pendingSync: 0, queuedPrintJobs: 0, lastSyncAt: null, lanAddress: '', deviceToken: '', localAppUrl: '', localAppQrSvg: '', error: null },
  jobs: [], logs: [],
};
const controller = {
  status: async () => status,
  reconnect: async () => ({ ok: true, message: 'ok' }),
  testPrint: async () => ({ ok: true, message: 'ok' }),
  enroll: async () => ({ ok: true, message: 'ok' }),
  saveSettings: async () => ({ ok: true, message: 'ok' }),
  agentAction: async () => ({ ok: true, message: 'ok' }),
  setAutoStart: async () => ({ ok: true, message: 'ok' }),
  listPorts: async () => [],
  listDevices: async () => ({ comPorts: [], bluetoothDevices: [], usbPrinters: [], note: '' }),
  deviceCheck: async () => ({ items: [], pairSteps: [], driverNote: '' }),
  deviceAction: async () => ({ ok: true, message: 'ok' }),
};
const gui = new GuiServer(controller, 'test-token-1234567890', 0);
const url = await gui.start().catch(() => null);
// port 0 not supported by GuiServer url builder; use fixed test port instead
await gui.stop().catch(() => undefined);
const gui2 = new GuiServer(controller, 'test-token-1234567890', 18299);
const base = await gui2.start();
try {
  const html = await (await fetch(base)).text();
  assert(html.includes('heroTitle'), 'hero status maujood');
  assert(html.includes('data:image/png;base64,'), 'asal logo embedded');
  assert(html.includes('id="printerSettings"'), 'printer settings section');
  assert(html.includes('keeps running in the system tray'), 'tray note');
  assert(!html.includes('560px'), '560px compact layout gaya');
  assert(html.includes('max-width:1240px'), 'full desktop width');
  assert(html.includes('class="topnav"'), 'desktop nav');
  assert(!html.includes('<details'), 'sections collapsed nahi, sab visible');
  for (const id of ['statusCard','edgeCard','agentCard','printerSettings','enrollCard','deviceCard','jobsCard','logsCard','factCloud'])
    assert(html.includes('id="'+id+'"'), 'section maujood: '+id);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, 'script mila');
  new Function(m[1]); // syntax check - quoting bug yahin pakra jata hai
  assert(m[1].includes("testPrint(\\'"), 'test print button quoting sahi');
  assert(m[1].includes('}[c];}); }\nfunction friendlyReason'), 'esc band, friendlyReason top-level (v1.4.0 refresh-girne wala bug)');

  // v1.4.2 audit part 3: truthful status, professional copy, no codes.
  assert(!html.includes('sarayenawab'), 'koi hardcoded tenant URL nahi');
  assert(!html.includes('server jawab'), 'Roman Urdu screen copy nahi');
  assert(html.includes('allPrintersOk'), 'green sirf saare enabled printers connected par');
  assert(html.includes('Setup Incomplete'), 'pill setup incomplete sach');
  assert(html.includes('friendlyJobState') && html.includes('Kitchen ticket'), 'jobs internal codes screen par nahi');
  assert(html.includes('maskTokenUrl'), 'edge link token screen par masked');
  assert(html.includes('Select Automatically &amp; Connect'), 'auto select button hamesha clickable');
  assert(html.includes('Recent Activity'), 'logs ki jagah professional Activity');
  assert(html.includes('your-restaurant.zillbill.com'), 'tenant URL placeholder generic');
  console.log('gui-test PASS');
} finally {
  await gui2.stop();
}
