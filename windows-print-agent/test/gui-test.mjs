// GUI design v1.4.3: full desktop application window (1280 px, all
// sections visible, with navigation); the tray is only an icon with
// options. Checks page script syntax, the actual logo and one-click
// test print on the printer cards. The 560 px compact layout must
// not return.
import assert from 'node:assert';
import { GuiServer } from '../dist/gui.js';

const status = {
  version: '1.4.3', publisher: 'Rektrs (Private) Limited', running: true,
  cloudConnected: true, heartbeatAgeSec: 2, enrolled: true,
  states: { cloud: 'CONNECTED', edge: 'RUNNING', sync: 'SYNCED',
    printers: { connected: 0, reconnecting: 0, notConnected: 0, enabled: 0 } },
  summary: { tone: 'ok', title: 'Connected',
    detail: 'Cloud connected. Edge Hub running on this computer. Printers 0/0 connected. Sync up to date.',
    states: { cloud: 'CONNECTED', edge: 'RUNNING', sync: 'SYNCED',
      printers: { connected: 0, reconnecting: 0, notConnected: 0, enabled: 0 } } },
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
  for (const id of ['statusCard','edgeCard','agentCard','printerSettings','enrollCard','deviceCard','jobsCard','logsCard','factCloud','factEdge','factPrinters','factSync'])
    assert(html.includes('id="'+id+'"'), 'section maujood: '+id);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert(m, 'script mila');
  new Function(m[1]); // Syntax check: the quoting defect is caught here.
  assert(m[1].includes("testPrint(\\'"), 'test print button quoting sahi');
  assert(m[1].includes('}[c];}); }\nfunction friendlyReason'), 'esc band, friendlyReason top-level (v1.4.0 refresh-girne wala bug)');

  // v1.4.3 regression: truthful status, professional copy, no internal codes.
  assert(!html.includes('sarayenawab'), 'koi hardcoded tenant URL nahi');
  assert(!html.includes('server jawab'), 'Roman Urdu screen copy nahi');
  assert(html.includes('allPrintersOk'), 'green sirf saare enabled printers connected par');
  assert(html.includes('Setup Incomplete'), 'pill setup incomplete sach');
  assert(html.includes('friendlyJobState') && html.includes('Kitchen ticket'), 'jobs internal codes screen par nahi');
  assert(html.includes('maskTokenUrl'), 'edge link token screen par masked');
  assert(html.includes('Select Automatically &amp; Connect'), 'auto select button hamesha clickable');
  assert(html.includes('Recent Activity'), 'logs ki jagah professional Activity');
  assert(html.includes('your-restaurant.zillbill.com'), 'tenant URL placeholder generic');
  // Separate status states with hysteresis on screen.
  assert(html.includes('Edge Hub (local)') && html.includes('Sync to cloud'),
    'cloud, Edge Hub local, printers and sync are separate tiles');
  assert(html.includes("'RECONNECTING':'Reconnecting'") && html.includes("'OFFLINE':'Offline"),
    'cloud Reconnecting and Offline are distinct screen states');
  assert(html.includes('connectionState') && html.includes("'RECONNECTING':'Reconnecting'"),
    'printer card shows Reconnecting instead of flashing Not Connected');
  assert(html.includes('window._statusFailures') && html.includes('_statusFailures>=2'),
    'one failed status read keeps the last truth; repeated failure reports Not Responding');
  assert(html.includes('sum.title') && html.includes('sum.detail'),
    'headline and detail come from the separate-state summary');
  console.log('gui-test PASS');
} finally {
  await gui2.stop();
}
