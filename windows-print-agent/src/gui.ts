/**
 * ZillBill Print Agent — Desktop Application Front End
 * Publisher: Rektrs (Private) Limited
 *
 * The agent serves its own application window on 127.0.0.1 only. Double-clicking
 * the exe opens this window (Edge/Chrome app mode when available); the CLI is
 * only a fallback. A per-install token in the URL protects the local API.
 * Design rule (2026-12-18): no hard lock. The owner sets every slot
 * (Bill, Kitchen 1 KOT, Kitchen 2 KOT): USB / Bluetooth / LAN and device.
 * Whatever is saved here is what runs, across refresh and restart.
 * Printer Fallback (default ON): if a
 * slot's printer is off/not found the job prints on another available
 * printer; jobs and logs show the actual printer and FALLBACK clearly.
 */

import http from 'node:http';
import type { DeviceAction, DeviceCheckReport } from './device-check.js';
import type { PrinterDiscovery } from './printer-discovery.js';
import type { SeparateStatusStates, StatusSummary } from './status-state.js';

export interface GuiStatus {
  version: string;
  publisher: string;
  running: boolean;
  cloudConnected: boolean | null;
  heartbeatAgeSec?: number | null;
  /** Each dimension is reported separately: cloud, Edge Hub local,
   *  and sync are never merged into one badge. */
  states?: SeparateStatusStates;
  summary?: StatusSummary;
  enrolled: boolean;
  stationName: string;
  cloudBaseUrl: string;
  lanEndpointUrl: string;
  autoStart: boolean | null;
  printers: Array<{
    role: string;
    title: string;
    detail: string;
    transport: string;
    device: string;
    comPort: string;
    enabled: boolean;
    connected: boolean;
    /** CONNECTED / RECONNECTING / NOT_CONNECTED / OFF, with hysteresis. */
    connectionState?: string;
    lastConnectedAt: string | null;
    disconnectReason: string | null;
    reconnectAttempts: number;
    connectorState?: string;
    guidance?: string;
    guidanceAction?: string | null;
    testPassed?: boolean;
  }>;
  setup?: { complete: boolean; message: string };
  bluetoothSetup?: { needed: boolean; devices: string[]; message: string };
  settings: {
    printerFallbackEnabled: boolean;
    lanHost: string;
    detectedLanHost?: string;
    slots: Array<{
      slot: string; title: string; enabled: boolean; transport: string;
      deviceName: string; bluetoothAddress: string; comPort: string;
      lanHost: string; lanPort: number;
      kitchenName: string;
    }>;
  };
  edge: {
    available: boolean;
    localOrders: number;
    openOrders: number;
    pendingSync: number;
    queuedPrintJobs: number;
    lastSyncAt: string | null;
    lanAddress: string;
    /** Edge device token for waiter/Till (manual-entry fallback). */
    deviceToken: string;
    /** Local app link for waiter mobile / cashier (LAN, token included). */
    localAppUrl: string;
    /** QR SVG of localAppUrl for waiter mobile scan. */
    localAppQrSvg: string;
    /** Stable local name link (survives IP change) and DHCP check. */
    localName?: string;
    localNameUrl?: string;
    httpsUrl?: string;
    dhcp?: { ip: string; macAddress: string; state: string; message: string } | null;
    error: string | null;
  };
  update?: {
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    notes: string;
    checkedAt: string | null;
    stagedVersion: string | null;
    previousVersion: string | null;
  };
  backups?: string[];
  jobs: Array<{
    id: string;
    documentType: string;
    origin: string;
    state: string;
    attempts: number;
    createdAt: string;
    updatedAt: string;
    lastError?: string;
    preferredSlot?: string;
    printedSlot?: string;
    printedPrinter?: string;
    fallbackUsed?: boolean;
  }>;
  logs: string[];
}

export interface GuiController {
  status(): Promise<GuiStatus>;
  reconnect(target: string): Promise<{ ok: boolean; message: string }>;
  testPrint(target: string): Promise<{ ok: boolean; message: string }>;
  enroll(input: Record<string, string>): Promise<{ ok: boolean; message: string }>;
  saveSettings(input: Record<string, string>): Promise<{ ok: boolean; message: string }>;
  agentAction(action: string): Promise<{ ok: boolean; message: string }>;
  setAutoStart(enabled: boolean): Promise<{ ok: boolean; message: string }>;
  listPorts(): Promise<string[]>;
  listDevices(force?: boolean): Promise<PrinterDiscovery>;
  deviceCheck(): Promise<DeviceCheckReport>;
  deviceAction(action: DeviceAction): Promise<{ ok: boolean; message: string }>;
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ZillBill Print Agent</title>
<link rel="icon" href="data:image/png;base64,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">
<style>
:root{--bg:#0B1220;--card:#ffffff;--ink:#0f172a;--mut:#64748b;--line:#e5e9f0;--grn:#059669;--red:#dc2626;--amb:#d97706;--lime:#C8F546;--soft:#f6f8fb}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',sans-serif;background:var(--soft);color:var(--ink);-webkit-font-smoothing:antialiased}
header{background:var(--bg);color:#fff;padding:18px 28px 0}
.hrow{max-width:1240px;margin:0 auto;display:flex;justify-content:space-between;align-items:center;gap:16px}
header img.logo{height:38px;width:auto;display:block}
header .sub{color:#8b98ad;font-size:12.5px;margin-top:6px;letter-spacing:.01em}
nav.topnav{max-width:1240px;margin:16px auto 0;display:flex;gap:4px;flex-wrap:wrap}
nav.topnav a{color:#aebacd;text-decoration:none;font-size:13px;font-weight:650;padding:9px 13px;border-radius:10px 10px 0 0}
nav.topnav a:hover{color:#fff;background:#16233c}
.pill{padding:8px 14px;border-radius:999px;font-weight:700;font-size:12.5px;background:#1c2942;color:#cbd5e1;border:1px solid #2b3a57;white-space:nowrap}
.pill.on{background:rgba(16,185,129,.16);color:#6ee7b7;border-color:rgba(16,185,129,.45)}
.pill.off{background:rgba(220,38,38,.16);color:#fca5a5;border-color:rgba(220,38,38,.45)}
main{max-width:1240px;margin:0 auto;padding:22px 28px 36px;display:grid;grid-template-columns:repeat(12,1fr);gap:16px;align-items:start}
.span12{grid-column:span 12}.span7{grid-column:span 7}.span6{grid-column:span 6}.span5{grid-column:span 5}
@media(max-width:1020px){.span7,.span6,.span5{grid-column:span 12}}
.hero{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px 26px;box-shadow:0 1px 3px rgba(15,23,42,.05)}
.hero .big{display:flex;align-items:center;gap:12px}
.hero .bigdot{width:18px;height:18px;border-radius:50%;background:var(--red);flex-shrink:0;box-shadow:0 0 0 5px rgba(220,38,38,.12)}
.hero .bigdot.on{background:#10b981;box-shadow:0 0 0 5px rgba(16,185,129,.14)}
.hero .bigdot.warn{background:#f59e0b;box-shadow:0 0 0 5px rgba(245,158,11,.16)}
.hero h2{font-size:27px;margin:0;letter-spacing:-.02em}
.hero .hsub{color:var(--mut);font-size:14px;margin-top:3px;line-height:1.5}
.hero .facts{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:18px}
@media(max-width:760px){.hero .facts{grid-template-columns:1fr 1fr}}
.fact{background:var(--soft);border:1px solid var(--line);border-radius:12px;padding:13px 15px}
.fact b{display:block;font-size:19px}.fact span{color:var(--mut);font-size:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:20px 22px;scroll-margin-top:18px;box-shadow:0 1px 3px rgba(15,23,42,.04)}
.card h2{font-size:16.5px;margin:0 0 4px;letter-spacing:-.01em}
.card .detail{color:var(--mut);font-size:13px;margin-bottom:12px;line-height:1.6}
.sect{font-size:11.5px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--mut);margin:6px 2px -6px}
#printers{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
@media(max-width:1020px){#printers{grid-template-columns:1fr}}
#slotEditors{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
@media(max-width:1020px){#slotEditors{grid-template-columns:1fr}}
.enrollSlots{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
@media(max-width:760px){.enrollSlots{grid-template-columns:1fr}}
.prow{display:flex;flex-direction:column;align-items:flex-start;gap:10px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;box-shadow:0 1px 3px rgba(15,23,42,.04)}
.prow .dot{width:11px;height:11px;border-radius:50%;background:var(--red);flex-shrink:0}
.prow .dot.on{background:#10b981}
.prow .pinfo{flex:1;min-width:0}
.prow .ptitle{font-weight:750;font-size:16px}
.prow .pmeta{color:var(--mut);font-size:12.5px;margin-top:2px;line-height:1.45;overflow:hidden;text-overflow:ellipsis}
.prow .pstate{font-size:13px;font-weight:800;white-space:nowrap}
.prow .pactions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto}
.prow .pstate.on{color:var(--grn)}.prow .pstate.off{color:var(--red)}
.dot{display:inline-block;width:11px;height:11px;border-radius:50%;background:var(--red);margin-right:7px;vertical-align:-1px}
.dot.on{background:#10b981}
.state{font-weight:700}.meta{color:var(--mut);font-size:12px;margin-top:6px;line-height:1.55}
button{background:#0f172a;color:#fff;border:0;border-radius:11px;padding:9px 15px;font-size:13px;font-weight:700;cursor:pointer;margin:4px 6px 0 0;font-family:inherit}
button:hover{background:#1e293b}
button.lime{background:var(--lime);color:#101820}button.lime:hover{background:#b7e83a}
button.ghost{background:#fff;color:#1e293b;border:1px solid #d7dee9}button.ghost:hover{background:#f8fafc}
button.danger{background:var(--red)}button:disabled{opacity:.55;cursor:wait}
label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin:10px 0 4px}
input,select{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:10px;font-size:14px;background:#fff;font-family:inherit}
input:focus,select:focus{outline:none;border-color:#0f172a}
table{width:100%;border-collapse:collapse;font-size:12.5px}th,td{text-align:left;padding:7px 6px;border-bottom:1px solid var(--line)}th{color:var(--mut)}
pre{background:#0b1220;color:#cbd5e1;border-radius:12px;padding:14px;font-size:12.5px;max-height:300px;overflow:auto;white-space:pre-wrap;margin:0}
#toast{position:fixed;right:18px;bottom:18px;background:var(--bg);color:#fff;padding:12px 16px;border-radius:12px;font-size:13px;display:none;max-width:420px;box-shadow:0 8px 24px rgba(0,0,0,.25);z-index:9}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.grow{flex:1}
.switch{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600}
.grid{display:grid;grid-template-columns:1fr;gap:10px}
.foot{color:var(--mut);font-size:11.5px;text-align:center;line-height:1.6;padding:2px 10px}
</style></head><body>
<header>
  <div class="hrow">
    <div>
      <img class="logo" alt="ZillBill" src="data:image/png;base64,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PFhA7vpnKMclzOwFfp4wTxrQ7GLpxHWIaSXN7mIj+fQQPv21grvMbHHZg5CgCg+li8iG1gJXlT0IeY2KpUg1XWtmD5Q9CHmNiqVI9fyZsHaPVIiKpUi1PA58XGuGV4+KpUh1PAgcaWZLyh6IbEjFUqQabgMONbPHyx6IDE3FUqRcTwAnAx9Vx6xqq8LMF5FO9AgwG7jJzJaXPBbJoNnF0ggPBbejrK238vz8WbO7K5TdFZGdVytdGa0FlgBzgV8Bc82sN/ExjPjfSQ/Z/k5G/DkQs32e7KY2RW52sVwLPEx7FswszTz6CT//+AKyndD3MPbF0pdhmwHgeWBMRO4gYe5+kZYTlratkn5Cs96XgWcIzV4WAw8BS8ysyNUlewnnV8w50Eu2c6CfcA7EvHbXkm0O/vrzK2bJjX7yre6ZW1Mrc63rUDsWSoB+M6s75TFn04+Bes0Uar/bCcQXy5VmttEXS62t3hbEny8vFbnER21ceT5NF2mwrGVNaudAnt9HlvOrm3xNQZbX6/JU1fNLRERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERERNL7P08PDfRCRitKAAAAAElFTkSuQmCC">
      <div class="sub" id="station">Print Agent · Rektrs (Private) Limited</div>
    </div>
    <div class="pill" id="agentPill">Checking...</div>
  </div>
  <nav class="topnav">
    <a href="#statusCard">Status</a><a href="#printersHead">Printers</a><a href="#edgeCard">Edge Hub</a><a href="#agentCard">Agent Control</a><a href="#printerSettings">Printer Settings</a><a href="#enrollCard">Enrollment</a><a href="#deviceCard">Device Check</a><a href="#updateCard">Update &amp; Backup</a><a href="#jobsCard">Print Jobs</a><a href="#logsCard">Activity</a>
  </nav>
</header>
<main>
  <div class="span12" id="actionMsg" style="display:none;border-radius:12px;padding:13px 16px;font-size:14px;font-weight:600;line-height:1.55"></div>
  <div class="span12" id="btSetupBanner" style="display:none;border-radius:12px;padding:13px 16px;font-size:14px;font-weight:600;line-height:1.55;background:#eff6ff;border:1px solid #93c5fd;color:#1e3a8a"></div>
  <div class="span12" id="setupBanner" style="display:none;border-radius:12px;padding:13px 16px;font-size:14px;font-weight:600;line-height:1.55"></div>
  <section class="hero span12" id="statusCard">
    <div class="big"><span class="bigdot" id="heroDot"></span><div>
      <h2 id="heroTitle">Checking...</h2>
      <div class="hsub" id="heroSub">Checking printers and Edge Hub status.</div>
    </div></div>
    <div class="facts">
      <div class="fact"><b id="factPrinters">–</b><span>Printers</span></div>
      <div class="fact"><b id="factEdge">–</b><span>Edge Hub (local)</span></div>
      <div class="fact"><b id="factCloud">–</b><span>Cloud</span></div>
      <div class="fact"><b id="factSync">–</b><span>Sync to cloud</span></div>
    </div>
  </section>
  <div class="sect span12" id="printersHead">Printers — which printer is on each slot</div>
  <section class="span12" id="printers"></section>

  <section class="card span7" id="edgeCard"><h2>Edge Hub — Offline Orders</h2>
    <div class="detail">When the internet is down, waiter and Till orders on this Wi-Fi are stored on this computer, shown in Held/Open, printed to the kitchen, and synced to the cloud when the internet returns.</div>
    <div id="edgeBody"><div class="meta">Checking...</div></div>
  </section>

  <section class="card span5" id="agentCard"><h2>Agent Control</h2>
    <div class="detail">Start, stop or restart printing services. Auto-start runs the agent when this computer signs in.</div>
    <div class="row">
      <button onclick="act('/api/agent/start',this)">Start Agent</button>
      <button class="ghost" onclick="act('/api/agent/restart',this)">Restart Agent</button>
      <button class="danger" onclick="act('/api/agent/stop',this)">Stop Agent</button>
      <span class="grow"></span>
      <label class="switch" style="margin:0"><input type="checkbox" id="autoStart" style="width:auto" onchange="setAuto(this)"> Auto-start on sign-in</label>
    </div>
    <div class="meta" id="lanInfo"></div>
  </section>

  <section class="card span12" id="printerSettings"><h2>Printer Settings</h2>
    <div class="detail">Three slots, always: Bill, Kitchen 1 KOT and Kitchen 2 KOT. For each slot choose USB, Bluetooth or LAN, then pick the device from the dropdown — paired Bluetooth devices appear <strong>by name</strong> — you never type a port number — and only devices actually present on this system are listed. Selecting a device saves the slot and runs a connect test. <strong>Select Automatically</strong> lets the system choose the right printer.</div>
    <div style="border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0">
      <label class="switch" style="margin:0"><input type="checkbox" id="printerFallback" style="width:auto" checked onchange="window._settingsDirty=true"> Printer Fallback</label>
      <div class="meta" style="margin-top:6px"><strong>ON (default):</strong> if a slot printer is off or not found, the job prints on another available printer — Bill on Bluetooth, KOT on USB included. The job and log show exactly which printer printed and whether <strong>Fallback</strong> was used. A possibly-partial print is never resent in full to another printer.<br><strong>OFF:</strong> every job prints only on its own slot printer; if that is off, the job waits in the queue.</div>
    </div>
    <div id="slotEditors"></div>
    <div id="dupWarning" style="display:none;background:#fffbeb;border:1px solid #f59e0b;color:#92400e;border-radius:10px;padding:10px 12px;font-size:13px;margin:10px 0"></div>
    <label>This PC LAN IP on the Router</label><input id="setLan">
    <button onclick="saveSettings(this)">Save Printer Settings</button>
    <button class="ghost" onclick="loadDevices(this)">Refresh Devices</button>
    <div class="meta" id="devicesNote"></div>
  </section>

  <section class="card span6" id="enrollCard"><h2>Enrollment</h2>
    <div class="detail">Generate a one-time code in the web app: Hardware &amp; Peripherals, Desktop Print Agent, Generate Enrollment Code. <strong>The code is valid for 15 minutes.</strong> Generate a new code and enter it here right away. There are three slots: Bill, Kitchen 1 KOT and Kitchen 2 KOT. Keep <strong>Select Automatically</strong> on each slot, or choose your printer by name from the dropdown. Paired Bluetooth devices appear by name, so you never type a port number. You can change printers later in Printer Settings.</div>
    <label>Restaurant Web Address</label><input id="enUrl" placeholder="https://your-restaurant.zillbill.com" autocomplete="off">
    <label>Enrollment Code</label><input id="enCode" placeholder="ZB-XXXXXXXX">
    <div class="enrollSlots">
      <div><label>Bill Printer</label><select id="enSlot-BILL"><option value="AUTO">Select Automatically</option></select></div>
      <div><label>Kitchen 1 KOT Printer</label><select id="enSlot-KOT1"><option value="AUTO">Select Automatically</option></select></div>
      <div><label>Kitchen 2 KOT Printer</label><select id="enSlot-KOT2"><option value="AUTO">Select Automatically</option></select></div>
    </div>
    <div class="meta" id="enrollDevicesNote">Finding printers on this system...</div>
    <label>This PC LAN IP on the Router (filled automatically, editable)</label><input id="enLan" placeholder="192.168.1.33">
    <button onclick="enroll(this)">Enroll This Computer</button>
    <button class="ghost" onclick="loadDevices(this)">Refresh Devices</button>
    <div id="enrollMsg" style="display:none;border-radius:10px;padding:11px 13px;font-size:13.5px;margin-top:12px;line-height:1.55"></div>
  </section>

  <section class="card span6" id="deviceCard"><h2>Device Check — Bluetooth, USB, Drivers</h2>
    <div class="detail">One button, full report: Bluetooth adapter and paired printer, USB printer, printer ports, missing drivers, local network address, internet and server connection. Green means OK, amber means it could not be checked, and red shows the problem with its reason.</div>
    <button onclick="checkDevices(this)" id="checkBtn">Check Devices</button>
    <button class="ghost" onclick="deviceAct('bluetooth-settings',this)">Open Bluetooth Settings</button>
    <button class="ghost" onclick="deviceAct('device-manager',this)">Open Device Manager</button>
    <button class="ghost" onclick="deviceAct('windows-update',this)">Open Windows Update</button>
    <button onclick="deviceAct('install-drivers',this)">Install Missing Drivers (Windows Update)</button>
    <div id="deviceReport" style="margin-top:12px"></div>
  </section>

  <section class="card span12" id="updateCard"><h2>App Update &amp; Backup</h2>
    <div class="detail" id="updateDetail">The app checks for updates automatically. Downloads are verified before anything installs, and enrollment and printer settings are preserved.</div>
    <button onclick="agentAct('check-update',this)">Check for Update</button>
    <button onclick="agentAct('download-update',this)">Download Update</button>
    <button onclick="agentAct('install-update',this)">Install Staged Update</button>
    <button class="ghost" onclick="agentAct('rollback-update',this)">Roll Back to Previous Version</button>
    <div class="meta" id="updateMeta"></div>
    <div style="border-top:1px solid var(--line);margin-top:14px;padding-top:12px">
      <div class="detail">Local order database backups run daily (last 7 kept). Back up now before any big change, or restore an earlier backup.</div>
      <button onclick="agentAct('backup-now',this)">Back Up Now</button>
      <span id="backupList"></span>
    </div>
  </section>

  <section class="card span12" id="jobsCard"><h2>Recent Print Jobs</h2>
    <div class="detail">Latest jobs handled by this computer. Printer column shows which printer actually printed; “Fallback” means the slot printer was unavailable and another printer printed it.</div>
    <table><thead><tr><th>Document</th><th>Source</th><th>Status</th><th>Printer</th><th>Attempts</th><th>Updated</th></tr></thead>
    <tbody id="jobs"><tr><td colspan="6">No jobs yet.</td></tr></tbody></table>
  </section>

  <section class="card span12" id="logsCard"><h2>Recent Activity</h2>
    <div class="detail">Latest agent activity on this computer.</div>
    <pre id="logs">Loading...</pre>
  </section>
  <div class="foot span12">Closing this window does not stop the app. It keeps running in the system tray (the ZillBill icon near the clock).<br>Auto-start can be turned on or off in Agent Control above.</div>
</main>
<div id="toast"></div>
<script>
var token = new URLSearchParams(location.search).get('t') || '';
function headers(){ return {'Content-Type':'application/json','x-zb-gui-token':token}; }
function toast(msg){ var el=document.getElementById('toast'); el.textContent=msg; el.style.display='block'; setTimeout(function(){el.style.display='none';},7000); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function friendlyReason(r){ if(!r) return ''; var s=String(r);
 if(s.indexOf('PORT_UNAVAILABLE')===0||s.indexOf('COM_PORT')===0||s.indexOf('COM_WRITE')===0) return 'Printer port unavailable';
 if(s==='CONNECTING'||s==='INITIALIZING') return 'Connecting';
 if(s==='AGENT_STOPPED') return 'Agent is stopped';
 if(s==='NOT_ENROLLED') return 'Not enrolled yet';
 if(s==='SLOT_OFF') return 'Slot is turned off';
 if(s==='WAN_9100_FORBIDDEN') return 'Network printer must use a local network address';
 if(s.indexOf('LAN_9100')===0) return 'Network printer did not answer';
 if(/^[A-Z][A-Z0-9_]+(:.*)?$/.test(s)||/ECONN|EACCES|EPERM|EBUSY|ENOENT|ETIMEDOUT/.test(s)) return 'Not connected';
 return s.replace(/\\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\\b/g,'connection problem'); }
function friendlyText(t){ return String(t==null?'':t)
 .replace(/\\bSLOT_OFF\\b/g,'slot turned off').replace(/\\bNOT_ENROLLED\\b/g,'not enrolled')
 .replace(/\\bPORT_UNAVAILABLE\\b/g,'printer port unavailable')
 .replace(/\\bLAN_9100[A-Z_]*\\b/g,'network printer problem')
 .replace(/\\bCOM_WRITE[A-Z_]*\\b/g,'printer connection problem')
 .replace(/\\bFALLBACK\\b/g,'Fallback'); }
function friendlyDevice(d){ var s=String(d||'No printer selected');
 if(/^LAN\\s/.test(s)) return 'Network printer ('+s.replace(/^LAN\\s+/,'').replace(/:9100$/,'')+')';
 if(/^USB\\s+COM[0-9]+$/i.test(s)) return 'USB printer';
 return s.replace(/\\s+COM[0-9]+$/i,''); }
function friendlyJobDoc(t){ return {'KOT':'Kitchen ticket','DOCUMENT':'Bill / document','RECEIPT':'Receipt','BILL':'Bill'}[t]||'Print job'; }
function friendlyJobOrigin(t){ return {'CLOUD':'Online system','EDGE':'Offline Edge Hub','LOCAL':'This computer'}[t]||'This computer'; }
function friendlyJobState(t){ return {'QUEUED':'Waiting to print','PRINTING':'Printing','PRINTED':'Printed','ACKED':'Printed and confirmed','FAILED':'Could not print','UNKNOWN':'Check the paper — result not confirmed','CANCELLED':'Cancelled'}[t]||'Waiting to print'; }
function friendlySlot(t){ return {'BILL':'Bill Printer','KOT1':'Kitchen 1 KOT Printer','KOT2':'Kitchen 2 KOT Printer'}[t]||'Selected printer'; }
function formatWhen(t){ var d=new Date(t); return isNaN(d.getTime())?'':d.toLocaleString(); }
function backupLabel(b){ var m=String(b).match(/(\\d{4})-(\\d{2})-(\\d{2})[T-](\\d{2})-(\\d{2})/);
 return m?('Restore '+m[3]+'/'+m[2]+'/'+m[1]+' '+m[4]+':'+m[5]):'Restore backup'; }
function friendlyLog(line){ return friendlyText(String(line||'')
 .replace(/^\\[[^\\]]+\\]\\s*/,'')
 .replace(/\\b(BILL|KOT1|KOT2)=/g,function(m,g){return friendlySlot(g)+': ';})
 .replace(/\\bslot-(bill|kot1|kot2)\\b/gi,'printer slot')
 .replace(/\\s+COM[0-9]+\\b/g,'')
 .replace(/\\(127\\.0\\.0\\.1:[0-9]+\\)/g,'on this computer')
 .replace(/https?:\\/\\/[^\\s|]+/g,'the restaurant system')); }
function maskTokenUrl(u){ return String(u||'').replace(/([?&]t=)[^&\\s]+/,'$1••••••'); }
function showMsg(msg, ok){
  var el=document.getElementById('actionMsg');
  el.style.display='block';
  el.style.background=ok===null?'#eff6ff':(ok?'#f0fdf4':'#fef2f2');
  el.style.border='1px solid '+(ok===null?'#93c5fd':(ok?'#86efac':'#fca5a5'));
  el.style.color=ok===null?'#1e3a8a':(ok?'#14532d':'#7f1d1d');
  el.textContent=msg;
  el.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function busy(btn, on){
  if(!btn) return;
  if(on){ btn.dataset.label=btn.textContent; btn.disabled=true; btn.textContent='Working...'; }
  else { btn.disabled=false; if(btn.dataset.label) btn.textContent=btn.dataset.label; }
}
async function fetchTimeout(path, opts, ms){
  var ctl=new AbortController(); var t=setTimeout(function(){ctl.abort();}, ms||60000);
  try { opts.signal=ctl.signal; return await fetch(path,opts); }
  finally { clearTimeout(t); }
}
async function post(path, body, btn, timeoutMs){
  busy(btn,true);
  showMsg('Working, please wait...', null);
  try{
    var r = await fetchTimeout(path,{method:'POST',headers:headers(),body:JSON.stringify(body||{})}, timeoutMs||90000);
    var d = await r.json().catch(function(){return {};});
    if(typeof d.ok==='undefined') d.ok=r.ok;
    var msg=friendlyText(d.message) || (r.ok?'Done.':'That did not work. Please check the status above and try again.');
    showMsg(msg, !!d.ok); toast(msg);
    await refresh();
    return d;
  }catch(e){
    var msg2=(e && e.name==='AbortError')
      ? 'That is taking longer than expected and may still be finishing. Check the status above before pressing the button again, so the same job is not sent twice.'
      : 'Could not reach the agent on this computer. Reopen the app from the desktop shortcut, then try again.';
    showMsg(msg2,false); toast(msg2);
    return {ok:false,message:msg2};
  }finally{ busy(btn,false); }
}
function act(path,btn){ return post(path,{},btn); }
function agentAct(action,btn){ return post('/api/agent/action',{action:action},btn); }
function copyLocalLink(btn){
  var e=(window._edge||{});
  if(!e.localAppUrl) return;
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(e.localAppUrl).then(function(){ toast('Local link copied.'); },function(){ toast('Copy failed. Use the QR code, or open the desktop shortcut.'); }); }
  else toast('Copy is not available in this window. Use the QR code, or open the desktop shortcut.');
}
function copyEdgeToken(btn){
  var el=document.getElementById('edgeDeviceToken');
  var tokenValue=(window._edge||{}).deviceToken||'';
  if(!tokenValue) return;
  var done=function(){ toast('Edge token copied.'); showMsg('Edge token copied. Paste it into the Edge Token field under Hardware / Router-LAN settings in the web app, then save.', true); };
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(tokenValue).then(done,function(){ toast('Copy failed. Select the token and copy it manually.'); }); }
  else toast('Copy is not available in this window. The waiter phone normally receives this automatically from the QR code.');
}
async function setAuto(el){
  var want=el.checked;
  var d=await post('/api/autostart',{enabled:want});
  if(!d.ok) el.checked=!want;
}
function reconnect(target,btn){ return post('/api/reconnect',{target:target},btn); }
function setupBluetoothPrinters(btn){ return post('/api/agent/action',{action:'setup-bluetooth-printers'},btn); }
function testPrint(target,btn){ return post('/api/test-print',{target:target},btn); }
function discovery(){ return window._discovery || {comPorts:[],bluetoothDevices:[],usbPrinters:[],note:''}; }
// A Bluetooth option carries the printer MAC address as its identity;
// the name in the label is display only, because two paired printers
// can share one name. The COM port rides along as the current endpoint.
function deviceOptionValue(transport, comPort, deviceName, bluetoothAddress){
  return transport+'|'+(comPort||'')+'|'+encodeURIComponent(deviceName||'')+'|'+(bluetoothAddress||'');
}
function parseDeviceOption(v){
  var parts=String(v||'').split('|');
  return {transport:parts[0]||'', comPort:parts[1]||'', deviceName:decodeURIComponent(parts[2]||''), bluetoothAddress:parts[3]||''};
}
function bluetoothLabel(b, devices){
  var shared=(devices||[]).filter(function(x){return x.name.toUpperCase()===b.name.toUpperCase();}).length>1;
  return b.name+(shared&&b.mac?' ('+String(b.mac).slice(-4)+')':'');
}
function enrollDeviceOptions(){
  var d=discovery(); var opts=[{value:'AUTO',label:'Select Automatically'},{value:'NONE',label:'Not now — set up later'}];
  (d.bluetoothDevices||[]).forEach(function(b){ opts.push({value:deviceOptionValue('BLUETOOTH',b.comPort,b.name,b.mac),label:'Bluetooth: '+bluetoothLabel(b,d.bluetoothDevices)}); });
  (d.comPorts||[]).filter(function(x){return x.kind!=='BLUETOOTH';}).forEach(function(x){
    opts.push({value:deviceOptionValue('USB',x.port,''),label:'USB: '+(x.friendlyName||x.port)});
  });
  return opts;
}
function fillEnrollDevices(){
  ['BILL','KOT1','KOT2'].forEach(function(slot){
    var el=document.getElementById('enSlot-'+slot); if(!el) return;
    var cur=el.value||'AUTO';
    el.innerHTML=enrollDeviceOptions().map(function(o){return '<option value="'+esc(o.value)+'">'+esc(o.label)+'</option>';}).join('');
    el.value=[].some.call(el.options,function(o){return o.value===cur;})?cur:'AUTO';
  });
  var d=discovery();
  var note=(d.bluetoothDevices||[]).length+' paired Bluetooth device(s) found.'
    +((d.bluetoothDevices||[]).length?' Bluetooth devices are in the dropdown by name.':' No paired Bluetooth found — pair the printer in Windows Bluetooth settings first, then press Refresh Devices.')
    +(d.note?' '+d.note:'');
  var n1=document.getElementById('enrollDevicesNote'); if(n1) n1.textContent=note;
  var n2=document.getElementById('devicesNote'); if(n2) n2.textContent=note;
}
async function enroll(btn){
  var box=document.getElementById('enrollMsg');
  box.style.display='block'; box.style.background='#eff6ff'; box.style.border='1px solid #93c5fd'; box.style.color='#1e3a8a';
  box.textContent='Enrolling, please wait...';
  var slots=['BILL','KOT1','KOT2'].map(function(slot){
    var v=document.getElementById('enSlot-'+slot).value;
    if(v==='AUTO') return {slot:slot,auto:true};
    if(v==='NONE') return {slot:slot,enabled:false};
    var d=parseDeviceOption(v);
    return {slot:slot,enabled:true,transport:d.transport,comPort:d.comPort,deviceName:d.deviceName,bluetoothAddress:d.bluetoothAddress};
  });
  var d=await post('/api/enroll',{url:val('enUrl'),code:val('enCode'),slots:JSON.stringify(slots),lanHost:val('enLan')},btn,180000);
  if(d.ok) document.getElementById('enCode').value='';
  box.style.display='block';
  box.style.background=d.ok?'#f0fdf4':'#fef2f2'; box.style.border='1px solid '+(d.ok?'#86efac':'#fca5a5'); box.style.color=d.ok?'#14532d':'#7f1d1d';
  box.textContent=friendlyText(d.message)||(d.ok?'Enrolled.':'Enrollment did not complete.');
}
async function saveSettings(btn){
  var d=await post('/api/settings',{slots:JSON.stringify(readSlots()),lanHost:val('setLan'),printerFallbackEnabled:String(document.getElementById('printerFallback').checked)},btn);
  if(d && d.ok) window._settingsDirty=false;
  return d;
}
function autoSelect(slot,kind){
  var el=slotField(slot,kind==='BLUETOOTH'?'btDevice':'usbDevice');
  if(el){ el.value='AUTO'; slotDeviceSelected(slot,kind,el); }
}
function slotField(slot,field){ return document.getElementById('slot-'+slot+'-'+field); }
var SLOT_DEFAULTS=[
  {slot:'BILL',title:'Bill Printer',enabled:false,transport:'USB',deviceName:'',bluetoothAddress:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:''},
  {slot:'KOT1',title:'Kitchen 1 KOT Printer',enabled:false,transport:'BLUETOOTH',deviceName:'',bluetoothAddress:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:'Kitchen 1'},
  {slot:'KOT2',title:'Kitchen 2 KOT Printer',enabled:false,transport:'BLUETOOTH',deviceName:'',bluetoothAddress:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:'Kitchen 2'}
];
function normalizeSlots(slots){
  return SLOT_DEFAULTS.map(function(def){
    var found=(slots||[]).filter(function(x){return x.slot===def.slot;})[0]||{};
    var out={}; for(var k in def) out[k]=(found[k]===undefined||found[k]===null||found[k]==='')?def[k]:found[k];
    out.enabled=!!found.enabled;
    if(found.transport) out.transport=found.transport==='COM'?'USB':found.transport;
    // A slot carrying a Bluetooth address is a Bluetooth assignment;
    // the editor must never present (or save) it as USB.
    if(found.bluetoothAddress && out.transport==='USB') out.transport='BLUETOOTH';
    return out;
  });
}
function readSlots(){
  return ['BILL','KOT1','KOT2'].map(function(slot){
    return { slot:slot,
      enabled: slotField(slot,'enabled').checked,
      transport: slotField(slot,'transport').value,
      deviceName: slotField(slot,'deviceName').value.trim(),
      bluetoothAddress: slotField(slot,'bluetoothAddress').value.trim(),
      comPort: slotField(slot,'comPort').value.trim(),
      lanHost: slotField(slot,'lanHost').value.trim(),
      lanPort: slotField(slot,'lanPort').value.trim(),
      kitchenName: slot==='BILL'?'':slotField(slot,'kitchenName').value.trim() };
  });
}
function dupCheck(){
  var slots=readSlots().filter(function(x){return x.enabled;});
  var warn='';
  for(var i=0;i<slots.length;i++)for(var j=i+1;j<slots.length;j++){
    var a=slots[i],b=slots[j];
    var ka=a.transport==='LAN_9100'?('LAN:'+a.lanHost+':'+(a.lanPort||9100)):(a.bluetoothAddress?('BT:'+a.bluetoothAddress.toUpperCase()):('COM:'+a.comPort));
    var kb=b.transport==='LAN_9100'?('LAN:'+b.lanHost+':'+(b.lanPort||9100)):(b.bluetoothAddress?('BT:'+b.bluetoothAddress.toUpperCase()):('COM:'+b.comPort));
    if(ka===kb && ka!=='COM:' && ka!=='LAN::9100') warn='Warning: the same device is set on two printer slots. Both will print on that one printer.';
    // Same display name with different MAC addresses is two printers.
    if(!a.bluetoothAddress && !b.bluetoothAddress && a.deviceName && b.deviceName && a.deviceName.toUpperCase()===b.deviceName.toUpperCase()) warn='Warning: the same device name is set on two printer slots.';
  }
  var el=document.getElementById('dupWarning'); el.textContent=warn; el.style.display=warn?'block':'none';
}
function slotTransportChanged(slot){
  var t=slotField(slot,'transport').value;
  slotField(slot,'btWrap').style.display=t==='BLUETOOTH'?'block':'none';
  slotField(slot,'comWrap').style.display=t==='USB'?'block':'none';
  slotField(slot,'lanWrap').style.display=t==='LAN_9100'?'block':'none';
  dupCheck();
}
function bluetoothOptions(x){
  var d=discovery(); var opts=[{value:'AUTO',label:'Select Automatically'}];
  (d.bluetoothDevices||[]).forEach(function(b){
    opts.push({value:deviceOptionValue('BLUETOOTH',b.comPort,b.name,b.mac),label:bluetoothLabel(b,d.bluetoothDevices)+(b.comPort?'':' (paired, no port yet)')});
  });
  var savedPresent=(d.bluetoothDevices||[]).some(function(b){
    return x.bluetoothAddress ? String(b.mac||'').toUpperCase()===x.bluetoothAddress.toUpperCase()
      : b.name.toUpperCase()===(x.deviceName||'').toUpperCase();
  });
  if((x.deviceName||x.bluetoothAddress) && !savedPresent){
    opts.push({value:deviceOptionValue('BLUETOOTH',x.comPort,x.deviceName,x.bluetoothAddress),label:(x.deviceName||'Bluetooth printer')+' (saved)'});
  }
  if(!(d.bluetoothDevices||[]).length && !x.deviceName) opts.push({value:'',label:'No paired Bluetooth found — pair in Windows, then Refresh Devices'});
  return opts;
}
function usbOptions(x){
  var d=discovery(); var opts=[{value:'AUTO',label:'Select Automatically'}];
  (d.comPorts||[]).filter(function(p){return p.kind!=='BLUETOOTH';}).forEach(function(p){
    opts.push({value:deviceOptionValue('USB',p.port,''),label:(p.friendlyName||p.port)});
  });
  if(x.comPort && !(d.comPorts||[]).some(function(p){return p.port===x.comPort;})){
    opts.push({value:deviceOptionValue('USB',x.comPort,''),label:x.comPort+' (saved)'});
  }
  if(!(d.comPorts||[]).filter(function(p){return p.kind!=='BLUETOOTH';}).length && !x.comPort) opts.push({value:'',label:'No USB port found on this system — connect the printer, then Refresh Devices'});
  return opts;
}
function optionsHtml(opts,current){
  return opts.map(function(o){return '<option value="'+esc(o.value)+'"'+(o.value===current?' selected':'')+'>'+esc(o.label)+'</option>';}).join('');
}
async function slotDeviceSelected(slot,kind,el){
  var v=el.value;
  if(v==='AUTO'){
    var d=discovery();
    var others=readSlots().filter(function(x){return x.slot!==slot;});
    var used=others.map(function(x){return x.comPort;});
    var usedMac=others.map(function(x){return (x.bluetoothAddress||'').toUpperCase();});
    if(kind==='BLUETOOTH'){
      var b=(d.bluetoothDevices||[]).filter(function(x){return x.comPort && used.indexOf(x.comPort)<0 && usedMac.indexOf(String(x.mac||'').toUpperCase())<0;})[0]
        || (d.bluetoothDevices||[]).filter(function(x){return x.comPort;})[0];
      if(!b){ showMsg('Select Automatically: no paired Bluetooth printer with a serial port was found. Pair the printer in Windows Bluetooth settings, then press Refresh Devices.',false); return; }
      slotField(slot,'deviceName').value=b.name; slotField(slot,'bluetoothAddress').value=b.mac||''; slotField(slot,'comPort').value=b.comPort;
      el.value=deviceOptionValue('BLUETOOTH',b.comPort,b.name,b.mac);
    } else {
      var p=(d.comPorts||[]).filter(function(x){return x.kind!=='BLUETOOTH' && used.indexOf(x.port)<0;})[0]
        || (d.comPorts||[]).filter(function(x){return x.kind!=='BLUETOOTH';})[0];
      if(!p){ showMsg('Select Automatically: no USB printer port was found on this computer. Connect the printer, then press Refresh Devices.',false); return; }
      slotField(slot,'deviceName').value=''; slotField(slot,'bluetoothAddress').value=''; slotField(slot,'comPort').value=p.port;
      el.value=deviceOptionValue('USB',p.port,'');
    }
  } else if(!v){
    return;
  } else {
    var parsed=parseDeviceOption(v);
    slotField(slot,'deviceName').value=parsed.deviceName;
    slotField(slot,'bluetoothAddress').value=parsed.bluetoothAddress||'';
    slotField(slot,'comPort').value=parsed.comPort;
  }
  slotField(slot,'enabled').checked=true;
  window._settingsDirty=true; dupCheck();
  showMsg('Device selected. Saving and testing the connection...',null);
  var saved=await saveSettings(null);
  if(saved && saved.ok){
    var r=await post('/api/reconnect',{target:slot},null);
    if(r && r.ok) showMsg('Connected: '+r.message,true);
  }
}
function renderSlotEditors(slotsIn){
  var slots=normalizeSlots(slotsIn);
  document.getElementById('slotEditors').innerHTML=slots.map(function(x){
    var btDevice=(discovery().bluetoothDevices||[]).filter(function(b){
      return x.bluetoothAddress ? String(b.mac||'').toUpperCase()===x.bluetoothAddress.toUpperCase()
        : b.name.toUpperCase()===(x.deviceName||'').toUpperCase();
    })[0];
    var btCurrent=btDevice?deviceOptionValue('BLUETOOTH',btDevice.comPort,btDevice.name,btDevice.mac)
      :((x.deviceName||x.bluetoothAddress)?deviceOptionValue('BLUETOOTH',x.comPort,x.deviceName,x.bluetoothAddress):'AUTO');
    var usbCurrent=(x.transport==='USB'&&x.comPort)?deviceOptionValue('USB',x.comPort,''):'AUTO';
    return '<div style="border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0">'
      +'<div class="row"><strong class="grow">'+esc(x.title)+'</strong>'
      +'<label class="switch" style="margin:0"><input type="checkbox" id="slot-'+x.slot+'-enabled" style="width:auto" '+(x.enabled?'checked':'')+' onchange="window._settingsDirty=true;dupCheck()"> On</label></div>'
      +'<input type="hidden" id="slot-'+x.slot+'-deviceName" value="'+esc(x.deviceName)+'">'
      +'<input type="hidden" id="slot-'+x.slot+'-bluetoothAddress" value="'+esc(x.bluetoothAddress||'')+'">'
      +'<input type="hidden" id="slot-'+x.slot+'-comPort" value="'+esc(x.comPort)+'">'
      +'<div class="grid"><div><label>Connection</label><select id="slot-'+x.slot+'-transport" onchange="window._settingsDirty=true;slotTransportChanged(\\''+x.slot+'\\')">'
      +'<option value="USB"'+(x.transport==='USB'?' selected':'')+'>USB</option>'
      +'<option value="BLUETOOTH"'+(x.transport==='BLUETOOTH'?' selected':'')+'>Bluetooth</option>'
      +'<option value="LAN_9100"'+(x.transport==='LAN_9100'?' selected':'')+'>LAN (network printer)</option></select></div>'
      +'<div id="slot-'+x.slot+'-btWrap"><label>Paired Bluetooth Printer (choose by name)</label><select id="slot-'+x.slot+'-btDevice" onchange="slotDeviceSelected(\\''+x.slot+'\\',\\'BLUETOOTH\\',this)">'+optionsHtml(bluetoothOptions(x),btCurrent)+'</select></div>'
      +'<div id="slot-'+x.slot+'-comWrap"><label>USB Printer (detected on this computer)</label><select id="slot-'+x.slot+'-usbDevice" onchange="slotDeviceSelected(\\''+x.slot+'\\',\\'USB\\',this)">'+optionsHtml(usbOptions(x),usbCurrent)+'</select></div>'
      +'<div><button type="button" class="ghost" onclick="autoSelect(\\''+x.slot+'\\',document.getElementById(\\'slot-'+x.slot+'-transport\\').value===\\'BLUETOOTH\\'?\\'BLUETOOTH\\':\\'USB\\')">Select Automatically &amp; Connect</button></div>'
      +'<div id="slot-'+x.slot+'-lanWrap"><label>Printer LAN IP</label><input id="slot-'+x.slot+'-lanHost" value="'+esc(x.lanHost)+'" placeholder="192.168.1.60" oninput="window._settingsDirty=true;dupCheck()">'
      +'<label>Printer Port</label><input id="slot-'+x.slot+'-lanPort" value="'+esc(x.lanPort||9100)+'" oninput="window._settingsDirty=true;dupCheck()"></div>'
      +(x.slot==='BILL'?'':'<div><label>Kitchen Name (as in web app)</label><input id="slot-'+x.slot+'-kitchenName" value="'+esc(x.kitchenName)+'" placeholder="Kitchen 1" oninput="window._settingsDirty=true"></div>')
      +'</div></div>';
  }).join('');
  slots.forEach(function(x){ slotTransportChanged(x.slot); });
}
function val(id){ return document.getElementById(id).value.trim(); }
async function loadDevices(btn){
  busy(btn,true);
  if(btn) showMsg('Searching for Bluetooth and USB devices on this computer...', null);
  try{
    var r=await fetchTimeout('/api/devices'+(btn?'?force=1':''),{headers:headers()},45000); var d=await r.json();
    if(!r.ok) throw new Error('The agent could not search for devices.');
    window._discovery=d;
    window._ports=(d.comPorts||[]).map(function(p){return p.port;});
    fillEnrollDevices();
    var current=null;
    try{ if(document.getElementById('slot-BILL-enabled')) current=readSlots(); }catch(e){}
    if(current && window._settingsDirty){
      renderSlotEditors(current);
    } else if(window._lastSlots){
      window._slotsSig='';
      renderSlotEditors(window._lastSlots);
    }
    if(btn) showMsg('Devices found: '+((d.bluetoothDevices||[]).map(function(b){return b.name;}).join(', ')||'no paired Bluetooth devices')
      +'. Select a device by name on each slot and it will connect automatically.', true);
  }catch(e){
    if(btn) showMsg('Devices could not be searched. Press Refresh Devices to try again.', false);
  }finally{ busy(btn,false); }
}
async function refresh(){
  if(window._refreshing) return;
  window._refreshing=true;
  try{
    var r=await fetchTimeout('/api/status',{headers:headers()},20000);
    if(!r.ok) throw new Error('status read failed');
    var s=await r.json();
    window._statusFailures=0;
    var pill=document.getElementById('agentPill');
    var connCount=s.printers.filter(function(p){return p.enabled&&p.connected;}).length;
    var enabledCount=s.printers.filter(function(p){return p.enabled;}).length;
    var allPrintersOk=enabledCount>0&&connCount===enabledCount;
    // Separate states: cloud, Edge Hub local, printers and sync each
    // tell their own truth; the headline only names the problem area.
    var st8=s.states||{};
    var sum=s.summary||{};
    var cloudState=st8.cloud||(s.cloudConnected===true?'CONNECTED':(s.cloudConnected===false?'OFFLINE':'CHECKING'));
    var edgeState=st8.edge||((s.edge&&s.edge.available)?'RUNNING':(s.enrolled?'NOT_RUNNING':'NOT_SET_UP'));
    var syncState=st8.sync||(((s.edge&&s.edge.pendingSync)||0)>0?'WAITING_FOR_CLOUD':'SYNCED');
    if(!s.enrolled){ pill.textContent='Setup Incomplete'; pill.className='pill'; }
    else if(sum.tone==='ok'){ pill.textContent='Connected'; pill.className='pill on'; }
    else if(s.running){ pill.textContent=sum.title||'Check status'; pill.className='pill'; }
    else { pill.textContent='Agent Stopped'; pill.className='pill off'; }
    var heroDot=document.getElementById('heroDot'), heroTitle=document.getElementById('heroTitle'), heroSub=document.getElementById('heroSub');
    heroDot.className='bigdot'+(sum.tone==='ok'?' on':(sum.tone==='bad'?'':' warn'));
    heroTitle.textContent=sum.title||'Checking...';
    heroSub.textContent=sum.detail||'Checking cloud, Edge Hub, printers and sync.';
    if(!s.enrolled){ var ec=document.getElementById('enrollCard'); if(ec && !window._enrollScrolled){ window._enrollScrolled=true; ec.scrollIntoView({behavior:'smooth'}); } }
    document.getElementById('factPrinters').textContent=connCount+' / '+enabledCount+' connected';
    document.getElementById('factEdge').textContent={'RUNNING':'Running','NOT_RUNNING':'Not running','NOT_SET_UP':'Not set up'}[edgeState]||edgeState;
    document.getElementById('factCloud').textContent=!s.enrolled?'Not enrolled':(!s.running?'Agent stopped':({'CONNECTED':'Connected','RECONNECTING':'Reconnecting','OFFLINE':'Offline — local mode','CHECKING':'Checking'}[cloudState]||cloudState));
    document.getElementById('factSync').textContent={'SYNCED':'Up to date','SYNCING':(((s.edge&&s.edge.pendingSync)||0)+' syncing'),'WAITING_FOR_CLOUD':(((s.edge&&s.edge.pendingSync)||0)+' waiting'),'EDGE_OFF':'Edge Hub off'}[syncState]||syncState;
    document.getElementById('station').textContent=(s.stationName||'Not enrolled yet')+'  |  v'+s.version+'  |  '+s.publisher;
    var sb=document.getElementById('setupBanner');
    if(s.setup){ sb.style.display='block'; sb.textContent=(s.setup.complete?'\u2713 ':'\u26a0 ')+friendlyText(s.setup.message);
      sb.style.background=s.setup.complete?'#f0fdf4':'#fffbeb';
      sb.style.border='1px solid '+(s.setup.complete?'#86efac':'#f59e0b');
      sb.style.color=s.setup.complete?'#14532d':'#92400e';
    } else sb.style.display='none';
    var bb=document.getElementById('btSetupBanner');
    if(s.bluetoothSetup&&s.bluetoothSetup.needed){ bb.style.display='block';
      bb.innerHTML=esc(friendlyText(s.bluetoothSetup.message))+' <button class="lime" style="margin-left:10px" onclick="setupBluetoothPrinters(this)">Set Up Bluetooth Printers</button>';
    } else bb.style.display='none';
    document.getElementById('lanInfo').textContent=s.enrolled?('Restaurant system: '+s.cloudBaseUrl):'This computer is not enrolled yet. Complete Enrollment below.';
    if(s.enrolled&&s.cloudBaseUrl&&!document.getElementById('enUrl').value) document.getElementById('enUrl').value=s.cloudBaseUrl;
    if(s.autoStart!==null) document.getElementById('autoStart').checked=!!s.autoStart;
    if(!document.querySelector('button:disabled')) document.getElementById('printers').innerHTML=s.printers.map(function(p){
      var st=!p.enabled?'Off':({'CONNECTED':'Connected','RECONNECTING':'Reconnecting','NOT_CONNECTED':'Not Connected','OFF':'Off'}[p.connectionState]||(p.connected?'Connected':'Not Connected'));
      return '<div class="prow">'
        +'<div class="pinfo"><div class="ptitle"><span class="dot'+(p.connected?' on':'')+'"></span>'+esc(p.title)+'</div>'
        +'<div class="pmeta">'+esc(friendlyDevice(p.device))+(p.disconnectReason&&!p.connected&&p.enabled?' · '+esc(friendlyReason(p.disconnectReason)):'')+'</div>'
        +(p.guidance&&p.connectorState!=='READY'?'<div class="pmeta" style="font-weight:600;color:var(--amb)">'+esc(friendlyText(p.guidance))+'</div>':'')
        +'</div>'
        +'<div class="pactions"><span class="pstate '+(p.connected?'on':'off')+'"'+(p.connectionState==='RECONNECTING'?' style="align-self:center;margin-right:4px;color:var(--amb)"':' style="align-self:center;margin-right:4px"')+'>'+st+'</span>'
        +'<button class="lime" onclick="testPrint(\\''+p.role+'\\',this)">Test Print'+(p.testPassed&&p.connectorState!=='SLOT_OFF'?' \u2713':'')+'</button>'
        +'<button class="ghost" onclick="reconnect(\\''+p.role+'\\',this)">Reconnect</button></div></div>';
    }).join('');
    window._lastSlots=s.settings.slots;
    if(!window._settingsDirty) document.getElementById('printerFallback').checked=s.settings.printerFallbackEnabled!==false;
    var sig=JSON.stringify(s.settings.slots)+'|fb:'+(s.settings.printerFallbackEnabled!==false);
    var focusInside=document.getElementById('slotEditors').contains(document.activeElement);
    if(!window._settingsDirty && !focusInside && sig!==window._slotsSig){
      window._slotsSig=sig;
      if(document.activeElement.id!=='setLan') document.getElementById('setLan').value=s.settings.lanHost||'';
      renderSlotEditors(s.settings.slots);
    }
    var detected=s.settings.detectedLanHost||s.settings.lanHost||'';
    if(detected && !document.getElementById('enLan').value) document.getElementById('enLan').value=detected;
    if(detected && !document.getElementById('setLan').value && document.activeElement.id!=='setLan') document.getElementById('setLan').value=detected;
    var e=s.edge||{available:false,localOrders:0,openOrders:0,pendingSync:0,queuedPrintJobs:0,lastSyncAt:null,lanAddress:'',error:null};
    window._edge=e;
    document.getElementById('edgeBody').innerHTML = e.available
      ? '<div><span class="dot on"></span><span class="state">Edge Hub running</span></div>'
        +'<div class="meta">Local orders on this PC: <strong>'+e.localOrders+'</strong> (open checks: '+e.openOrders+')'
        +'<br>Waiting to sync to cloud: <strong>'+e.pendingSync+'</strong>'
        +'<br>Kitchen print jobs waiting: '+e.queuedPrintJobs
        +'<br>Last cloud sync: '+esc(e.lastSyncAt?new Date(e.lastSyncAt).toLocaleString():'Not yet')
        +'<br>Local address for waiter phones and Till: '+esc(e.lanAddress||'Not started')
        +(e.localName ? '<br><strong>Stable local name (keeps working if the IP changes):</strong> <code style="word-break:break-all">'+esc(maskTokenUrl(e.localNameUrl||e.localName))+'</code>' : '')
        +(e.httpsUrl ? '<br><strong>Local HTTPS:</strong> <code style="word-break:break-all">'+esc(maskTokenUrl(e.httpsUrl))+'</code>' : '')
        +(e.dhcp ? '<br><strong>Router reservation check:</strong> '+esc(friendlyText(e.dhcp.message)) : '')
        +'<br>Waiter phones must be on the same Wi-Fi as this PC — not guest Wi-Fi. Keep router isolation OFF for these devices. Never port-forward 18181 or 9100 to the internet.'
        +(e.localAppUrl
          ? '<br><strong>Local link (waiter phone and cashier):</strong> <code style="word-break:break-all">'+esc(maskTokenUrl(e.localAppUrl))+'</code>'
            +'<br>Scan the QR code with the waiter phone, then choose <strong>Add to Home screen</strong> in Chrome. The shortcut opens the local link, and orders reach this PC with or without internet.'
            +(e.localAppQrSvg ? '<div style="width:190px;height:190px;margin:10px 0">'+e.localAppQrSvg+'</div>' : '')
            +'<button class="ghost" onclick="copyLocalLink(this)">Copy Local Link</button>'
            +'<button class="ghost" onclick="act(\\'/api/agent/local-shortcut\\',this)">Create Desktop Shortcut</button>'
          : '')
        +(e.deviceToken
          ? '<br>Edge passcode (waiter phones and Till normally receive it automatically; only copy it if the web app Hardware settings ask for it):'
            +'<br><code id="edgeDeviceToken" style="word-break:break-all">••••••••••••</code>'
            +'<br><button class="ghost" onclick="copyEdgeToken(this)">Copy Edge Token</button>'
          : '')
        +'</div>'
      : '<div><span class="dot"></span><span class="state">Edge Hub not running</span></div>'
        +'<div class="meta">'+esc(friendlyText(e.error)||'Enroll this computer and start the agent; Edge Hub starts with it.')+'</div>';
    document.getElementById('jobs').innerHTML=s.jobs.length?s.jobs.map(function(j){
      var printer=j.printedPrinter?esc(friendlyDevice(j.printedPrinter)):(j.preferredSlot?esc(friendlySlot(j.preferredSlot)):'—');
      var fb=j.fallbackUsed?' <span style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:999px;padding:1px 8px;font-weight:700;font-size:11px">Fallback</span>':'';
      var err=j.lastError?'<div class="meta">'+esc(friendlyReason(j.lastError))+'</div>':'';
      return '<tr><td>'+esc(friendlyJobDoc(j.documentType))+'</td><td>'+esc(friendlyJobOrigin(j.origin))+'</td><td>'+esc(friendlyJobState(j.state))+err+'</td><td>'+printer+fb+'</td><td>'+j.attempts+'</td><td>'+esc(formatWhen(j.updatedAt))+'</td></tr>';
    }).join(''):'<tr><td colspan="6">No jobs yet.</td></tr>';
    var up=s.update||{};
    var um=document.getElementById('updateMeta');
    if(um) um.textContent='Running v'+(up.currentVersion||s.version)
      +(up.latestVersion?' · Latest v'+up.latestVersion:'')
      +(up.updateAvailable?' · Update available':'')
      +(up.stagedVersion?' · v'+up.stagedVersion+' downloaded and verified, ready to install':'')
      +(up.previousVersion?' · Rollback saved: v'+up.previousVersion:'')
      +(up.checkedAt?' · Last checked '+new Date(up.checkedAt).toLocaleString():'')
      +(up.notes?' · '+friendlyText(up.notes):'');
    var bl=document.getElementById('backupList');
    if(bl) bl.innerHTML=(s.backups||[]).slice(0,3).map(function(b){
      return '<button class="ghost" data-backup="'+esc(b)+'" onclick="restoreBackup(this)">'+esc(backupLabel(b))+'</button>';
    }).join('');
    document.getElementById('logs').textContent=s.logs.length?s.logs.map(friendlyLog).join('\\n'):'No activity yet.';
  }catch(e){
    // Hysteresis: one slow or failed status read keeps the last
    // truth on screen; only repeated failure reports Not Responding.
    window._statusFailures=(window._statusFailures||0)+1;
    if(window._statusFailures>=2){
      var p1=document.getElementById('agentPill'); p1.textContent='Agent Not Responding'; p1.className='pill off';
    }
  }finally{ window._refreshing=false; }
}

function restoreBackup(btn){
  var b=btn.getAttribute('data-backup')||'';
  if(confirm('Restore this backup? A safety backup of the current local orders is saved first.')) agentAct('restore-backup:'+b,btn);
}
async function checkDevices(btn){
  btn=btn||document.getElementById('checkBtn');
  busy(btn,true); btn.textContent='Checking...';
  showMsg('Checking devices. This can take a few seconds...', null);
  var box=document.getElementById('deviceReport');
  box.innerHTML='<div class="meta">Checking devices. This can take a few seconds...</div>';
  try{
    var r=await fetchTimeout('/api/device-check',{headers:headers()},120000); var d=await r.json();
    if(!r.ok){ box.innerHTML='<div style="color:var(--red);font-weight:600">Device check could not finish.</div>'; showMsg('Device check could not finish. Press Check Devices to try again.', false); return; }
    showMsg('Device check complete. Green is OK, amber could not be checked, and red needs attention.', true);
    box.innerHTML=d.items.map(function(it){
      var col=it.ok===null?'var(--amb)':(it.ok?'var(--grn)':'var(--red)');
      var mark=it.ok===null?'?':(it.ok?'\u2713':'\u2717');
      return '<div style="border:1px solid var(--line);border-left:6px solid '+col+';border-radius:10px;padding:10px 12px;margin:8px 0">'
        +'<strong style="color:'+col+'">'+mark+' '+esc(it.title)+'</strong>'
        +'<div class="meta" style="margin-top:3px">'+esc(friendlyText(it.detail))+'</div></div>';
    }).join('')
    +'<div class="meta" style="margin-top:10px"><strong>How to pair a Bluetooth printer:</strong><br>'
    +d.pairSteps.map(function(x,i){return (i+1)+'. '+esc(x);}).join('<br>')
    +'<br><br>'+esc(friendlyText(d.driverNote))+'</div>';
  }catch(e){
    var m=(e&&e.name==='AbortError')?'Device check took too long. Press Check Devices to try again.':'Device check could not finish. Reopen the app from the desktop shortcut and try again.';
    box.innerHTML='<div style="color:var(--red);font-weight:600">'+esc(m)+'</div>';
    showMsg(m,false);
  }
  finally{ busy(btn,false); btn.textContent='Check Devices'; }
}
function deviceAct(action,btn){ return post('/api/device-action',{action:action},btn); }

if(location.hash==='#settings'){ var ps=document.getElementById('printerSettings'); if(ps){ setTimeout(function(){ps.scrollIntoView({behavior:'smooth'});},300);} }
refresh(); loadDevices().then(refresh);
setInterval(refresh,3000);
</script></body></html>`;

export class GuiServer {
  private server: http.Server | null = null;

  constructor(
    private readonly controller: GuiController,
    private readonly token: string,
    private readonly port = 18182
  ) {}

  private authorized(req: http.IncomingMessage, url: URL): boolean {
    const header = req.headers['x-zb-gui-token'];
    return header === this.token || url.searchParams.get('t') === this.token;
  }

  async start(): Promise<string> {
    if (this.server) return `http://127.0.0.1:${this.port}/?t=${this.token}`;
    this.server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        this.server!.once('error', reject);
        this.server!.listen(this.port, '127.0.0.1', () => resolve());
      });
    } catch (err) {
      this.server = null;
      throw err;
    }
    return `http://127.0.0.1:${this.port}/?t=${this.token}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(text);
  }

  private async readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      total += (chunk as Buffer).length;
      if (total > 65536) return {};
      chunks.push(chunk as Buffer);
    }
    if (!chunks.length) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (!this.authorized(req, url)) {
      this.sendJson(res, 401, { ok: false, message: 'Open the agent from its desktop shortcut.' });
      return;
    }
    try {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(PAGE);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/status') {
        this.sendJson(res, 200, await this.controller.status());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/device-check') {
        this.sendJson(res, 200, await this.controller.deviceCheck());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/ports') {
        this.sendJson(res, 200, { ports: await this.controller.listPorts() });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/devices') {
        this.sendJson(res, 200, await this.controller.listDevices(url.searchParams.get('force') === '1'));
        return;
      }
      if (req.method === 'POST') {
        const body = await this.readJson(req);
        const str = (v: unknown) => String(v ?? '');
        let result: { ok: boolean; message: string };
        switch (url.pathname) {
          case '/api/reconnect':
            result = await this.controller.reconnect(str(body.target));
            break;
          case '/api/test-print':
            result = await this.controller.testPrint(str(body.target));
            break;
          case '/api/enroll':
            result = await this.controller.enroll({
              url: str(body.url), code: str(body.code), usbCom: str(body.usbCom),
              kotCom: str(body.kotCom), kot2Com: str(body.kot2Com),
              slots: str(body.slots), lanHost: str(body.lanHost),
            });
            break;
          case '/api/settings':
            result = await this.controller.saveSettings({
              slots: str(body.slots), lanHost: str(body.lanHost),
              printerFallbackEnabled: str(body.printerFallbackEnabled),
            });
            break;
          case '/api/agent/local-shortcut':
            result = await this.controller.agentAction('local-shortcut');
            break;
          case '/api/agent/start':
            result = await this.controller.agentAction('start');
            break;
          case '/api/agent/stop':
            result = await this.controller.agentAction('stop');
            break;
          case '/api/agent/restart':
            result = await this.controller.agentAction('restart');
            break;
          case '/api/agent/action':
            result = await this.controller.agentAction(str(body.action));
            break;
          case '/api/device-action':
            result = await this.controller.deviceAction(str(body.action) as DeviceAction);
            break;
          case '/api/autostart':
            result = await this.controller.setAutoStart(body.enabled === true);
            break;
          default:
            this.sendJson(res, 404, { ok: false, message: 'That action is not available in this version. Refresh the window and try again.' });
            return;
        }
        this.sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      this.sendJson(res, 404, { ok: false, message: 'That page is not available. Reopen the app from the desktop shortcut.' });
    } catch {
      this.sendJson(res, 500, { ok: false, message: 'Something went wrong in the agent. Check the status above, then try again. If it keeps happening, restart the agent from Agent Control.' });
    }
  }
}
