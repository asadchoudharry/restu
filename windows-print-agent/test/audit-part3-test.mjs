// Regression tests (v1.4.3): GUI, tray, enrollment and installer guardrails.
//   npm run build && node test/audit-part3-test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDeviceCheck, runDeviceAction, PAIR_STEPS } from '../dist/device-check.js';
import { GuiServer } from '../dist/gui.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
let checks = 0;
const ok = (cond, label) => { checks += 1; assert.ok(cond, label); console.log(`ok ${checks} - ${label}`); };

// Device check: accurate amber status on non-Windows, professional copy.
const report = await runDeviceCheck({
  configuredBluetoothNames: [], lanIp: '', cloudBaseUrl: '',
  cloudConnected: null, enrolled: false,
});
ok(report.items.filter((i) => i.ok === null).length >= 4, 'device check unknown = amber, jhoota green/red nahi');
ok(!JSON.stringify(report).includes('problem code'), 'device check internal codes nahi');
ok(PAIR_STEPS.every((x) => !x.includes('COM port')), 'pair steps mein COM typing nahi');
const action = await runDeviceAction('install-drivers');
ok(!action.message.includes('tareeqa'), 'device action professional English');
const deviceSrc = read('src/device-check.ts');
ok(!deviceSrc.includes('(Windows tareeqa)'), 'driver window title professional English');
ok(deviceSrc.includes('Microsoft Connect Test'), 'captive portal par internet green nahi');
ok(deviceSrc.includes('usbOnly'), 'virtual PDF printer USB printer nahi ginta');

// GUI server: raw internal errors never reach the screen.
const controller = {
  status: async () => { throw new Error('ECONNREFUSED C:\\\\secret\\\\path SLOT_OFF'); },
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
const gui = new GuiServer(controller, 'test-token-1234567890', 18297);
const base = await gui.start();
try {
  const res = await fetch(base.replace('/?', '/api/status?'));
  const body = await res.json();
  ok(res.status === 500 && !body.message.includes('ECONNREFUSED') && !body.message.includes('secret'),
    'GUI 500 par internal error screen par nahi');
} finally {
  await gui.stop();
}

// Enrollment: old app stays up on failure, no default tenant.
const indexSrc = read('src/index.ts');
const enrollBody = indexSrc.slice(indexSrc.indexOf('async enroll(input'), indexSrc.indexOf('async saveSettings'));
ok(enrollBody.indexOf('enrollWithValues') < enrollBody.indexOf('stopServices'),
  'enrollment pehle, purani services baad mein band');
ok(enrollBody.includes('previous enrollment is unchanged'), 'enroll fail par purani app band nahi rehti');
ok(enrollBody.includes('this.enrolling'), 'double enroll race guard');
ok(!indexSrc.includes("url = 'https://sarayenawab.zillbill.com'"), 'default tenant hardcoded nahi');
ok(indexSrc.includes('--start-maximized'), 'full desktop window maximized khulta hai');
ok(indexSrc.includes("action === 'start'"), 'unknown agent action agent start nahi karta');

// Tray: truthful colour, full window, quit confirmation, actual logo fallback.
const tray = read('installer/Tray-ZillBill-Print-Agent.ps1');
ok(tray.includes('$connected -eq $enabled'), 'tray green sirf saare enabled printers par');
ok(tray.includes('--start-maximized'), 'tray se full desktop window');
ok(tray.includes('MessageBox]::Show'), 'tray Quit par confirm, galti se printing band nahi');
ok(tray.includes('ExtractAssociatedIcon'), 'icon missing ho to exe ka asal ZillBill logo');
ok(!/(?<![\d.])\d+\.\d+\.\d+(?![\d.])/.test(tray), 'tray carries no hardcoded release version');
ok(tray.includes('states.cloud') && tray.includes('states.edge') && tray.includes('states.sync'),
  'tray reports cloud, Edge Hub and sync as separate states');

// Installer: cleanup-first, enrollment preserved, actual logo, one auto-start.
const iss = read('installer/zillbill-print-agent.iss');
ok(iss.includes('package.json') && iss.includes('StringChange(MyAppVersion, ".", "")'),
  'installer version and default exe path derive from package.json');
ok(!/package-v\d+/.test(iss) && !/#define MyAppVersion "/.test(iss),
  'installer has no stale default exe version');
ok(iss.includes('PrepareToInstall') && iss.includes('Remove-AllOldZillBillAgent'),
  'installer cleanup-first');
ok(iss.includes('RestoreEnrollmentBackup'), 'installer enrollment restore karta hai');
ok(iss.includes('SetupIconFile=assets\\zillbill.ico'), 'installer asal ZillBill logo');
ok(iss.includes('Tray-ZillBill-Print-Agent.ps1'), 'installer tray helper ship karta hai');
ok(iss.includes('zillbill-green.ico') && iss.includes('zillbill-red.ico'), 'tray status icons ship hote hain');
ok(!iss.includes('ValueData:'), 'HKCU Run auto-start nahi, sirf scheduled task');
ok(iss.includes('/SC ONLOGON'), 'scheduled task auto-start');
ok(!iss.includes('Source: "..\\dist\\*"'), 'installer adhoora dist-only package nahi');
for (const ico of ['zillbill.ico', 'zillbill-green.ico', 'zillbill-amber.ico', 'zillbill-red.ico']) {
  ok(fs.existsSync(path.join(root, 'installer/assets', ico)), `asset maujood: ${ico}`);
}
const cleanup = read('installer/Cleanup-Old-ZillBill-Agent.ps1');
ok(cleanup.includes("'edge-hub.db'"), 'cleanup local orders bhi backup karta hai');
ok(!cleanup.includes("(Join-Path $env:LOCALAPPDATA 'ZillBillPrintAgent'),"),
  'cleanup data folder (enrollment) delete nahi karta');

console.log(`audit-part3-test: ${checks} checks PASS`);
