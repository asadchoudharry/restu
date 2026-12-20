/**
 * ZillBill Print Agent — Desktop Application Front End
 * Publisher: Rektrs (Private) Limited
 *
 * The agent serves its own application window on 127.0.0.1 only. Double-clicking
 * the exe opens this window (Edge/Chrome app mode when available); the CLI is
 * only a fallback. A per-install token in the URL protects the local API.
 * Owner ruling 2026-12-18: no hard lock. The owner sets every slot
 * (Bill, Kitchen 1 KOT, Kitchen 2 KOT): USB / Bluetooth / LAN and device.
 * Whatever is saved here is what runs, across refresh and restart.
 * Printer Fallback (owner order 2026-12-18 18:46 PKT, default ON): if a
 * slot's printer is off/not found the job prints on another available
 * printer; jobs and logs show the actual printer and FALLBACK clearly.
 */

import http from 'node:http';
import type { DeviceAction, DeviceCheckReport } from './device-check.js';
import type { PrinterDiscovery } from './printer-discovery.js';

export interface GuiStatus {
  version: string;
  publisher: string;
  running: boolean;
  cloudConnected: boolean | null;
  heartbeatAgeSec?: number | null;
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
    lastConnectedAt: string | null;
    disconnectReason: string | null;
    reconnectAttempts: number;
    connectorState?: string;
    guidance?: string;
    guidanceAction?: string | null;
    testPassed?: boolean;
  }>;
  setup?: { complete: boolean; message: string };
  settings: {
    printerFallbackEnabled: boolean;
    lanHost: string;
    detectedLanHost?: string;
    slots: Array<{
      slot: string; title: string; enabled: boolean; transport: string;
      deviceName: string; comPort: string; lanHost: string; lanPort: number;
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
    /** P06 stable local name link (survives IP change) + DHCP check. */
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
<title>Zill Bill Print Agent</title>
<style>
/* Main-system design tokens (owner order 2026-12-19): midnight ink,
   electric lime, soft ivory, slate-950 command bar, emerald actions,
   Manrope / Plus Jakarta Sans — same as the live Zill Bill app. */
:root{--bg:#020617;--card:#ffffff;--ink:#101820;--mut:#64748b;--line:#e2e8f0;--grn:#059669;--red:#dc2626;--amb:#d97706;--brand:#059669;--lime:#C8F546}
*{box-sizing:border-box}body{margin:0;font-family:'Plus Jakarta Sans','Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#F1F5F9;color:var(--ink);-webkit-font-smoothing:antialiased}
h1,h2,h3{font-family:'Manrope','Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:-.025em}
header{background:var(--bg);border-bottom:1px solid #1e293b;color:#fff;padding:12px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;box-shadow:0 4px 14px rgba(2,6,23,.25)}
.brand{display:flex;align-items:center;gap:12px;min-width:0}
.brand-icon{height:40px;width:40px;border-radius:12px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#10b981,#047857);box-shadow:0 4px 10px rgba(0,0,0,.3),inset 0 0 0 1px rgba(52,211,153,.35)}
header h1{font-size:16px;font-weight:800;margin:0}header .sub{color:#94a3b8;font-size:11px;margin-top:2px}
.pill{padding:8px 14px;border-radius:12px;font-weight:800;font-size:12px;background:#1e293b;color:#e2e8f0;border:1px solid #334155}
.pill.on{background:rgba(16,185,129,.15);color:#6ee7b7;border-color:rgba(16,185,129,.4)}.pill.off{background:rgba(220,38,38,.15);color:#fca5a5;border-color:rgba(220,38,38,.4)}
main{max-width:1060px;margin:0 auto;padding:18px;display:grid;gap:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.card h2{font-size:15px;margin:0 0 4px}.card .detail{color:var(--mut);font-size:13px;margin-bottom:12px}
.dot{display:inline-block;width:11px;height:11px;border-radius:50%;background:var(--red);margin-right:7px;vertical-align:-1px}
.dot.on{background:#10b981}
.state{font-weight:700}.meta{color:var(--mut);font-size:12px;margin-top:6px;line-height:1.55}
button{background:var(--brand);color:#fff;border:0;border-radius:12px;padding:9px 14px;font-size:13px;font-weight:700;cursor:pointer;margin:4px 6px 0 0;font-family:inherit}
button:hover{background:#047857}button.ghost{background:#fff;color:#1e293b;border:1px solid #cbd5e1}button.ghost:hover{background:#f8fafc}button.danger{background:var(--red)}button:disabled{opacity:.55;cursor:wait}
label{display:block;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--mut);margin:10px 0 4px}
input,select{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px;background:#fff;font-family:inherit}
input:focus,select:focus{outline:none;border-color:#0f172a}
table{width:100%;border-collapse:collapse;font-size:12.5px}th,td{text-align:left;padding:7px 6px;border-bottom:1px solid var(--line)}th{color:var(--mut)}
pre{background:#0b1220;color:#cbd5e1;border-radius:10px;padding:12px;font-size:12px;max-height:220px;overflow:auto;white-space:pre-wrap;margin:0}
#toast{position:fixed;right:18px;bottom:18px;background:var(--bg);color:#fff;padding:12px 16px;border-radius:10px;font-size:13px;display:none;max-width:420px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.grow{flex:1}
.switch{display:flex;align-items:center;gap:9px;font-size:13px;font-weight:600}
</style></head><body>
<header>
  <div class="brand">
    <div class="brand-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg></div>
    <div><h1>Zill Bill Print Agent</h1><div class="sub" id="station">Rektrs (Private) Limited</div></div>
  </div>
  <div class="pill" id="agentPill">Checking...</div>
</header>
<main>
  <div id="actionMsg" style="display:none;border-radius:12px;padding:13px 16px;font-size:14px;font-weight:600;line-height:1.55"></div>
  <div id="setupBanner" style="display:none;border-radius:12px;padding:13px 16px;font-size:14px;font-weight:600;line-height:1.55"></div>
  <section class="grid" id="printers"></section>

  <section class="card" id="edgeCard">
    <h2>Edge Hub — Offline Orders on This PC</h2>
    <div class="detail">When the internet is down, waiter and Till orders on this Wi-Fi are stored on this computer, shown in Held/Open, printed to the kitchen, and synced to the cloud when the internet returns.</div>
    <div id="edgeBody"><div class="meta">Checking...</div></div>
  </section>

  <section class="card">
    <h2>Agent Control</h2>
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

  <section class="card" id="enrollCard">
    <h2>Enrollment</h2>
    <div class="detail">Generate a one-time code in the web app: Hardware &amp; Peripherals, Desktop Print Agent, Generate Enrollment Code. <strong>Code sirf 15 minute chalta hai</strong> — naya code bana kar foran yahan dalen. Teen slots hain: Bill, Kitchen 1 KOT, Kitchen 2 KOT. Har slot par <strong>Select Automatically</strong> rehne dein ya dropdown se apna printer naam se chunen — paired Bluetooth devices naam se aate hain, COM likhna nahi parta. Printer baad mein Printer Settings se bhi badal sakte hain.</div>
    <label>Tenant URL</label><input id="enUrl" value="https://sarayenawab.zillbill.com">
    <label>Enrollment Code</label><input id="enCode" placeholder="ZB-XXXXXXXX">
    <div class="grid">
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

  <section class="card">
    <h2>Printer Settings</h2>
    <div class="detail">Three slots, always: Bill, Kitchen 1 KOT and Kitchen 2 KOT. For each slot choose USB, Bluetooth or LAN, then pick the device from the dropdown — paired Bluetooth devices appear <strong>by name</strong>, no COM port typing, and only devices actually present on this system are listed. Selecting a device saves the slot and runs a connect test. <strong>Select Automatically</strong> lets the system choose the right printer.</div>
    <div style="border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0">
      <label class="switch" style="margin:0"><input type="checkbox" id="printerFallback" style="width:auto" checked onchange="window._settingsDirty=true"> Printer Fallback</label>
      <div class="meta" style="margin-top:6px"><strong>ON (default):</strong> if a slot printer is off or not found, the job prints on another available printer — Bill on Bluetooth, KOT on USB included. The job and log show exactly which printer printed and whether <strong>FALLBACK</strong> was used. A possibly-partial print is never resent in full to another printer.<br><strong>OFF:</strong> every job prints only on its own slot printer; if that is off, the job waits in the queue.</div>
    </div>
    <div id="slotEditors"></div>
    <div id="dupWarning" style="display:none;background:#fffbeb;border:1px solid #f59e0b;color:#92400e;border-radius:10px;padding:10px 12px;font-size:13px;margin:10px 0"></div>
    <label>This PC LAN IP on the Router</label><input id="setLan">
    <button onclick="saveSettings(this)">Save Printer Settings</button>
    <button class="ghost" onclick="loadDevices(this)">Refresh Devices</button>
    <div class="meta" id="devicesNote"></div>
  </section>

  <section class="card">
    <h2>Device Check — Bluetooth, USB Printer, Drivers</h2>
    <div class="detail">One button, full report: Bluetooth adapter and paired printer, USB printer, COM ports, missing drivers, LAN IP, internet and server connection. Green means OK; red shows the problem with its reason.</div>
    <button onclick="checkDevices(this)" id="checkBtn">Check Devices</button>
    <button class="ghost" onclick="deviceAct('bluetooth-settings',this)">Open Bluetooth Settings</button>
    <button class="ghost" onclick="deviceAct('device-manager',this)">Open Device Manager</button>
    <button class="ghost" onclick="deviceAct('windows-update',this)">Open Windows Update</button>
    <button onclick="deviceAct('install-drivers',this)">Install Missing Drivers (Windows Update)</button>
    <div id="deviceReport" style="margin-top:12px"></div>
  </section>

  <section class="card">
    <h2>App Update &amp; Backup</h2>
    <div class="detail" id="updateDetail">The app checks for updates automatically. Downloads are verified before anything installs, and enrollment and printer settings are preserved.</div>
    <button onclick="agentAct('check-update',this)">Check for Update</button>
    <button onclick="agentAct('download-update',this)">Download &amp; Verify Update</button>
    <button onclick="agentAct('install-update',this)">Install Staged Update</button>
    <button class="ghost" onclick="agentAct('rollback-update',this)">Roll Back to Previous Version</button>
    <div class="meta" id="updateMeta"></div>
    <div style="border-top:1px solid var(--line);margin-top:14px;padding-top:12px">
      <div class="detail">Local order database backups run daily (last 7 kept). Back up now before any big change, or restore an earlier backup.</div>
      <button onclick="agentAct('backup-now',this)">Back Up Now</button>
      <span id="backupList"></span>
    </div>
  </section>

  <section class="card">
    <h2>Recent Print Jobs</h2>
    <div class="detail">Latest jobs handled by this computer. Printer column shows which printer actually printed; FALLBACK means the owner-slot printer was unavailable and another printer printed it.</div>
    <table><thead><tr><th>Document</th><th>Source</th><th>Status</th><th>Printer</th><th>Attempts</th><th>Updated</th></tr></thead>
    <tbody id="jobs"><tr><td colspan="6">No jobs yet.</td></tr></tbody></table>
  </section>

  <section class="card">
    <h2>Logs</h2>
    <div class="detail">Latest agent activity on this computer.</div>
    <pre id="logs">Loading...</pre>
  </section>
</main>
<div id="toast"></div>
<script>
var token = new URLSearchParams(location.search).get('t') || '';
function headers(){ return {'Content-Type':'application/json','x-zb-gui-token':token}; }
function toast(msg){ var el=document.getElementById('toast'); el.textContent=msg; el.style.display='block'; setTimeout(function(){el.style.display='none';},7000); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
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
async function post(path, body, btn){
  busy(btn,true);
  showMsg('Working, please wait...', null);
  try{
    var r = await fetchTimeout(path,{method:'POST',headers:headers(),body:JSON.stringify(body||{})}, 90000);
    var d = await r.json().catch(function(){return {};});
    if(typeof d.ok==='undefined') d.ok=r.ok;
    var msg=d.message || (r.ok?'Done.':'It did not work (server reply '+r.status+'). Try again.');
    showMsg(msg, !!d.ok); toast(msg);
    await refresh();
    return d;
  }catch(e){
    var msg2=(e && e.name==='AbortError')
      ? 'That took too long and no reply came back. Check the status above, then press the button again.'
      : 'Could not reach the agent. Reopen the app from the desktop shortcut, then press the button again. ('+(e&&e.message?e.message:e)+')';
    showMsg(msg2,false); toast(msg2);
    return {ok:false,message:msg2};
  }finally{ busy(btn,false); }
}
function act(path,btn){ return post(path,{},btn); }
function agentAct(action,btn){ return post('/api/agent/action',{action:action},btn); }
function copyLocalLink(btn){
  var e=(window._edge||{});
  if(!e.localAppUrl) return;
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(e.localAppUrl).then(function(){ toast('Local link copy ho gaya.'); },function(){ toast('Copy nahi hua — link select karke khud copy karen.'); }); }
}
function copyEdgeToken(btn){
  var el=document.getElementById('edgeDeviceToken');
  if(!el) return;
  var done=function(){ toast('Edge token copy ho gaya.'); showMsg('Edge token copy ho gaya — web app mein Hardware / Router-LAN settings ke Edge Token field mein paste karke Save karen.', true); };
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(el.textContent).then(done,function(){ toast('Copy nahi hua — token select karke khud copy karen.'); }); }
  else { var r=document.createRange(); r.selectNodeContents(el); var sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Token select ho gaya — Ctrl+C dabayen.'); }
}
async function setAuto(el){
  var want=el.checked;
  var d=await post('/api/autostart',{enabled:want});
  if(!d.ok) el.checked=!want;
}
function reconnect(target,btn){ return post('/api/reconnect',{target:target},btn); }
function testPrint(target,btn){ return post('/api/test-print',{target:target},btn); }
function discovery(){ return window._discovery || {comPorts:[],bluetoothDevices:[],usbPrinters:[],note:''}; }
function deviceOptionValue(transport, comPort, deviceName){
  return transport+'|'+(comPort||'')+'|'+encodeURIComponent(deviceName||'');
}
function parseDeviceOption(v){
  var parts=String(v||'').split('|');
  return {transport:parts[0]||'', comPort:parts[1]||'', deviceName:decodeURIComponent(parts.slice(2).join('|')||'')};
}
function enrollDeviceOptions(){
  var d=discovery(); var opts=[{value:'AUTO',label:'Select Automatically'},{value:'NONE',label:'Not now — set up later'}];
  (d.bluetoothDevices||[]).forEach(function(b){ opts.push({value:deviceOptionValue('BLUETOOTH',b.comPort,b.name),label:'Bluetooth: '+b.name}); });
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
  var note=(d.bluetoothDevices||[]).length+' paired Bluetooth, '+(d.comPorts||[]).length+' system ports found.'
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
    return {slot:slot,enabled:true,transport:d.transport,comPort:d.comPort,deviceName:d.deviceName};
  });
  var d=await post('/api/enroll',{url:val('enUrl'),code:val('enCode'),slots:JSON.stringify(slots),lanHost:val('enLan')},btn);
  box.style.display='block';
  box.style.background=d.ok?'#f0fdf4':'#fef2f2'; box.style.border='1px solid '+(d.ok?'#86efac':'#fca5a5'); box.style.color=d.ok?'#14532d':'#7f1d1d';
  box.textContent=d.message||(d.ok?'Enrolled.':'Enrollment did not complete.');
}
function saveSettings(btn){ window._settingsDirty=false; return post('/api/settings',{slots:JSON.stringify(readSlots()),lanHost:val('setLan'),printerFallbackEnabled:String(document.getElementById('printerFallback').checked)},btn); }
function slotField(slot,field){ return document.getElementById('slot-'+slot+'-'+field); }
var SLOT_DEFAULTS=[
  {slot:'BILL',title:'Bill Printer',enabled:false,transport:'USB',deviceName:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:''},
  {slot:'KOT1',title:'Kitchen 1 KOT Printer',enabled:false,transport:'BLUETOOTH',deviceName:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:'Kitchen 1'},
  {slot:'KOT2',title:'Kitchen 2 KOT Printer',enabled:false,transport:'BLUETOOTH',deviceName:'',comPort:'',lanHost:'',lanPort:9100,kitchenName:'Kitchen 2'}
];
function normalizeSlots(slots){
  return SLOT_DEFAULTS.map(function(def){
    var found=(slots||[]).filter(function(x){return x.slot===def.slot;})[0]||{};
    var out={}; for(var k in def) out[k]=(found[k]===undefined||found[k]===null||found[k]==='')?def[k]:found[k];
    out.enabled=!!found.enabled;
    if(found.transport) out.transport=found.transport==='COM'?'USB':found.transport;
    return out;
  });
}
function readSlots(){
  return ['BILL','KOT1','KOT2'].map(function(slot){
    return { slot:slot,
      enabled: slotField(slot,'enabled').checked,
      transport: slotField(slot,'transport').value,
      deviceName: slotField(slot,'deviceName').value.trim(),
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
    var ka=a.transport==='LAN_9100'?('LAN:'+a.lanHost+':'+(a.lanPort||9100)):('COM:'+a.comPort);
    var kb=b.transport==='LAN_9100'?('LAN:'+b.lanHost+':'+(b.lanPort||9100)):('COM:'+b.comPort);
    if(ka===kb && ka!=='COM:' && ka!=='LAN::9100') warn='Warning: the same device is set on two printer slots. Both will print on that one printer.';
    if(a.deviceName && b.deviceName && a.deviceName.toUpperCase()===b.deviceName.toUpperCase()) warn='Warning: the same device name is set on two printer slots.';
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
    opts.push({value:deviceOptionValue('BLUETOOTH',b.comPort,b.name),label:b.name+(b.comPort?'':' (paired, no port yet)')});
  });
  if(x.deviceName && !(d.bluetoothDevices||[]).some(function(b){return b.name.toUpperCase()===x.deviceName.toUpperCase();})){
    opts.push({value:deviceOptionValue('BLUETOOTH',x.comPort,x.deviceName),label:x.deviceName+' (saved)'});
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
    var used=readSlots().filter(function(x){return x.slot!==slot;}).map(function(x){return x.comPort;});
    if(kind==='BLUETOOTH'){
      var b=(d.bluetoothDevices||[]).filter(function(x){return x.comPort && used.indexOf(x.comPort)<0;})[0]
        || (d.bluetoothDevices||[]).filter(function(x){return x.comPort;})[0];
      if(!b){ showMsg('Select Automatically: koi paired Bluetooth printer port ke sath nahi mila. Windows Bluetooth Settings se printer pair karen, phir Refresh Devices dabayen.',false); return; }
      slotField(slot,'deviceName').value=b.name; slotField(slot,'comPort').value=b.comPort;
      el.value=deviceOptionValue('BLUETOOTH',b.comPort,b.name);
    } else {
      var p=(d.comPorts||[]).filter(function(x){return x.kind!=='BLUETOOTH' && used.indexOf(x.port)<0;})[0]
        || (d.comPorts||[]).filter(function(x){return x.kind!=='BLUETOOTH';})[0];
      if(!p){ showMsg('Select Automatically: system mein koi USB printer port nahi mila. Printer lagakar Refresh Devices dabayen.',false); return; }
      slotField(slot,'deviceName').value=''; slotField(slot,'comPort').value=p.port;
      el.value=deviceOptionValue('USB',p.port,'');
    }
  } else if(!v){
    return;
  } else {
    var parsed=parseDeviceOption(v);
    slotField(slot,'deviceName').value=parsed.deviceName;
    slotField(slot,'comPort').value=parsed.comPort;
  }
  slotField(slot,'enabled').checked=true;
  window._settingsDirty=true; dupCheck();
  showMsg('Device select ho gaya, save karke connect test ho raha hai...',null);
  var saved=await saveSettings(null);
  if(saved && saved.ok){
    var r=await post('/api/reconnect',{target:slot},null);
    if(r && r.ok) showMsg('Connect ho gaya: '+r.message,true);
  }
}
function renderSlotEditors(slotsIn){
  var slots=normalizeSlots(slotsIn);
  document.getElementById('slotEditors').innerHTML=slots.map(function(x){
    var btCurrent=x.deviceName?deviceOptionValue('BLUETOOTH',x.comPort,x.deviceName):'AUTO';
    var usbCurrent=(x.transport==='USB'&&x.comPort)?deviceOptionValue('USB',x.comPort,''):'AUTO';
    return '<div style="border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0">'
      +'<div class="row"><strong class="grow">'+esc(x.title)+'</strong>'
      +'<label class="switch" style="margin:0"><input type="checkbox" id="slot-'+x.slot+'-enabled" style="width:auto" '+(x.enabled?'checked':'')+' onchange="window._settingsDirty=true;dupCheck()"> On</label></div>'
      +'<input type="hidden" id="slot-'+x.slot+'-deviceName" value="'+esc(x.deviceName)+'">'
      +'<input type="hidden" id="slot-'+x.slot+'-comPort" value="'+esc(x.comPort)+'">'
      +'<div class="grid"><div><label>Connection</label><select id="slot-'+x.slot+'-transport" onchange="window._settingsDirty=true;slotTransportChanged(\\''+x.slot+'\\')">'
      +'<option value="USB"'+(x.transport==='USB'?' selected':'')+'>USB</option>'
      +'<option value="BLUETOOTH"'+(x.transport==='BLUETOOTH'?' selected':'')+'>Bluetooth</option>'
      +'<option value="LAN_9100"'+(x.transport==='LAN_9100'?' selected':'')+'>LAN (network printer)</option></select></div>'
      +'<div id="slot-'+x.slot+'-btWrap"><label>Paired Bluetooth Printer (naam se chunen)</label><select id="slot-'+x.slot+'-btDevice" onchange="slotDeviceSelected(\\''+x.slot+'\\',\\'BLUETOOTH\\',this)">'+optionsHtml(bluetoothOptions(x),btCurrent)+'</select></div>'
      +'<div id="slot-'+x.slot+'-comWrap"><label>USB Printer (system se mila hua)</label><select id="slot-'+x.slot+'-usbDevice" onchange="slotDeviceSelected(\\''+x.slot+'\\',\\'USB\\',this)">'+optionsHtml(usbOptions(x),usbCurrent)+'</select></div>'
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
  if(btn) showMsg('System se Bluetooth aur USB devices dhoond rahe hain, ruken...', null);
  try{
    var r=await fetchTimeout('/api/devices'+(btn?'?force=1':''),{headers:headers()},45000); var d=await r.json();
    if(!r.ok) throw new Error(d.message||('server jawab '+r.status));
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
    if(btn) showMsg('Devices mil gaye: '+((d.bluetoothDevices||[]).map(function(b){return b.name;}).join(', ')||'koi paired Bluetooth nahi')
      +' | System ports: '+((d.comPorts||[]).map(function(p){return p.port;}).join(', ')||'koi nahi')
      +'. Har slot par naam se select karen, khud connect ho jayega.', true);
  }catch(e){
    if(btn) showMsg('Devices nahi mile: '+(e&&e.message?e.message:e)+'. Dobara Refresh Devices dabayen.', false);
  }finally{ busy(btn,false); }
}
async function refresh(){
  try{
    var r=await fetchTimeout('/api/status',{headers:headers()},20000);
    if(!r.ok){ var p0=document.getElementById('agentPill'); p0.textContent='Agent se rabta nahi'; p0.className='pill off'; return; }
    var s=await r.json();
    var pill=document.getElementById('agentPill');
    var age=(s.heartbeatAgeSec===null||s.heartbeatAgeSec===undefined)?null:s.heartbeatAgeSec; var ageTxt=age===null?'never':(age<60?age+'s ago':Math.floor(age/60)+'m ago'); pill.textContent=!s.running?'Agent Offline':(s.cloudConnected===true?'Agent Connected - heartbeat '+ageTxt:(age!==null&&age<=40?'Agent Stale - last heartbeat '+ageTxt:'Agent Running - Cloud Offline - last heartbeat '+ageTxt));
    pill.className='pill '+(!s.running?'off':(s.cloudConnected===true?'on':''));
    document.getElementById('station').textContent=(s.stationName||'Not enrolled yet')+'  |  v'+s.version+'  |  '+s.publisher;
    var sb=document.getElementById('setupBanner');
    if(s.setup){ sb.style.display='block'; sb.textContent=(s.setup.complete?'\u2713 ':'\u26a0 ')+s.setup.message;
      sb.style.background=s.setup.complete?'#f0fdf4':'#fffbeb';
      sb.style.border='1px solid '+(s.setup.complete?'#86efac':'#f59e0b');
      sb.style.color=s.setup.complete?'#14532d':'#92400e';
    } else sb.style.display='none';
    document.getElementById('lanInfo').textContent=s.enrolled?('Cloud: '+s.cloudBaseUrl+'   |   Local Wi-Fi intake: '+s.lanEndpointUrl):'This computer is not enrolled yet. Complete Enrollment below.';
    if(s.autoStart!==null) document.getElementById('autoStart').checked=!!s.autoStart;
    document.getElementById('printers').innerHTML=s.printers.map(function(p){
      return '<div class="card"><h2>'+esc(p.title)+'</h2><div class="detail">'+esc(p.detail)+'</div>'
        +'<div><span class="dot'+(p.connected?' on':'')+'"></span><span class="state">'+(p.connected?'Connected':'Not Connected')+'</span></div>'
        +'<div class="meta">Device: '+esc(p.device||'Not set')+'<br>Last connected: '+esc(p.lastConnectedAt||'Never')
        +(p.disconnectReason?'<br>Reason: '+esc(p.disconnectReason):'')
        +'<br>Reconnect attempts: '+p.reconnectAttempts+'</div>'
        +(p.guidance?'<div class="meta" style="margin-top:8px;font-weight:600;color:'+(p.connectorState==='READY'?'var(--grn)':'var(--amb)')+'">'+esc(p.guidance)+'</div>':'')
        +'<button onclick="reconnect(\\''+p.role+'\\',this)">Connect / Reconnect</button>'
        +'<button class="ghost" onclick="testPrint(\\''+p.role+'\\',this)">Test Print'+(p.testPassed?' \u2713':'')+'</button>'
        +(p.guidanceAction==='bluetooth-settings'?'<button class="ghost" onclick="deviceAct(\\'bluetooth-settings\\',this)">Open Bluetooth Settings</button>':'')
        +(p.guidanceAction==='refresh-devices'?'<button class="ghost" onclick="loadDevices(this)">Refresh Devices</button>':'')
        +'</div>';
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
        +'<div class="meta">Local orders on this PC: <strong>'+e.localOrders+'</strong> (open Held/Fired: '+e.openOrders+')'
        +'<br>Waiting to sync to cloud: <strong>'+e.pendingSync+'</strong>'
        +'<br>Kitchen print jobs waiting: '+e.queuedPrintJobs
        +'<br>Last cloud sync: '+esc(e.lastSyncAt?new Date(e.lastSyncAt).toLocaleString():'Not yet')
        +'<br>LAN address for waiter/Till: '+esc(e.lanAddress||'Not started')
        +(e.localName ? '<br><strong>Stable local name (IP badle to bhi yahi chalega):</strong> <code style="word-break:break-all">'+esc(e.localNameUrl||e.localName)+'</code>' : '')
        +(e.httpsUrl ? '<br><strong>Local HTTPS:</strong> <code style="word-break:break-all">'+esc(e.httpsUrl)+'</code>' : '')
        +(e.dhcp ? '<br><strong>Router reservation check:</strong> '+esc(e.dhcp.message) : '')
        +'<br>Waiter phones must be on the same Wi-Fi as this PC — not guest Wi-Fi. Keep AP/client isolation OFF in the router. Never port-forward 18181 or 9100 to the internet.'
        +(e.localAppUrl
          ? '<br><strong>Local link (waiter mobile + cashier):</strong> <code style="word-break:break-all">'+esc(e.localAppUrl)+'</code>'
            +'<br>Waiter mobile se QR scan karein, phir Chrome menu se <strong>Add to Home screen</strong> — wahi local link shortcut se khulega, internet ho ya na ho order isi PC ko jayega.'
            +(e.localAppQrSvg ? '<div style="width:190px;height:190px;margin:10px 0">'+e.localAppQrSvg+'</div>' : '')
            +'<button class="ghost" onclick="copyLocalLink(this)">Copy Local Link</button>'
            +'<button class="ghost" onclick="act(\\'/api/agent/local-shortcut\\',this)">Create Desktop Shortcut</button>'
          : '')
        +(e.deviceToken
          ? '<br>Edge device token (waiter/Till khud cloud se le lete hain; manual zaroorat par ye copy karke web app Hardware settings mein Edge Token field mein dalen):'
            +'<br><code id="edgeDeviceToken" style="word-break:break-all">'+esc(e.deviceToken)+'</code>'
            +'<br><button class="ghost" onclick="copyEdgeToken(this)">Copy Edge Token</button>'
          : '')
        +'</div>'
      : '<div><span class="dot"></span><span class="state">Edge Hub not running</span></div>'
        +'<div class="meta">'+esc(e.error||'Enroll this computer and start the agent; Edge Hub starts with it.')+'</div>';
    document.getElementById('jobs').innerHTML=s.jobs.length?s.jobs.map(function(j){
      var printer=j.printedPrinter?esc(j.printedPrinter):(j.preferredSlot?('Owner slot: '+esc(j.preferredSlot)):'—');
      var fb=j.fallbackUsed?' <span style="background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:999px;padding:1px 8px;font-weight:700;font-size:11px">FALLBACK</span>':'';
      var err=j.lastError?'<div class="meta">'+esc(j.lastError)+'</div>':'';
      return '<tr><td>'+esc(j.documentType)+'</td><td>'+esc(j.origin)+'</td><td>'+esc(j.state)+err+'</td><td>'+printer+fb+'</td><td>'+j.attempts+'</td><td>'+esc(j.updatedAt)+'</td></tr>';
    }).join(''):'<tr><td colspan="6">No jobs yet.</td></tr>';
    var up=s.update||{};
    var um=document.getElementById('updateMeta');
    if(um) um.textContent='Running v'+(up.currentVersion||s.version)
      +(up.latestVersion?' · Latest v'+up.latestVersion:'')
      +(up.updateAvailable?' · UPDATE AVAILABLE':'')
      +(up.stagedVersion?' · v'+up.stagedVersion+' downloaded and verified, ready to install':'')
      +(up.previousVersion?' · Rollback saved: v'+up.previousVersion:'')
      +(up.checkedAt?' · Last checked '+new Date(up.checkedAt).toLocaleString():'')
      +(up.notes?' · '+up.notes:'');
    var bl=document.getElementById('backupList');
    if(bl) bl.innerHTML=(s.backups||[]).slice(0,3).map(function(b){
      return '<button class="ghost" onclick="if(confirm(\\\'Restore backup '+esc(b)+'? Current database is backed up first.\\\'))agentAct(\\\'restore-backup:'+esc(b)+'\\\',this)">Restore '+esc(b.replace('edge-hub-','').replace('.db',''))+'</button>';
    }).join('');
    document.getElementById('logs').textContent=s.logs.length?s.logs.join('\\n'):'No log entries yet.';
  }catch(e){
    var p1=document.getElementById('agentPill'); p1.textContent='Agent se rabta nahi'; p1.className='pill off';
  }
}

async function checkDevices(btn){
  btn=btn||document.getElementById('checkBtn');
  busy(btn,true); btn.textContent='Check ho raha hai...';
  showMsg('Devices check ho rahe hain, kuch second ruken...', null);
  var box=document.getElementById('deviceReport');
  box.innerHTML='<div class="meta">Devices check ho rahe hain, kuch second ruken...</div>';
  try{
    var r=await fetchTimeout('/api/device-check',{headers:headers()},120000); var d=await r.json();
    if(!r.ok){ box.innerHTML='<div style="color:var(--red);font-weight:600">'+esc(d.message||'Check nahi hua.')+'</div>'; showMsg(d.message||'Device check nahi hua. Dobara Check Devices dabayen.', false); return; }
    showMsg('Device check complete. The Device Check card below shows each item in green or red.', true);
    box.innerHTML=d.items.map(function(it){
      var col=it.ok===null?'var(--amb)':(it.ok?'var(--grn)':'var(--red)');
      var mark=it.ok===null?'?':(it.ok?'\u2713':'\u2717');
      return '<div style="border:1px solid var(--line);border-left:6px solid '+col+';border-radius:10px;padding:10px 12px;margin:8px 0">'
        +'<strong style="color:'+col+'">'+mark+' '+esc(it.title)+'</strong>'
        +'<div class="meta" style="margin-top:3px">'+esc(it.detail)+'</div></div>';
    }).join('')
    +'<div class="meta" style="margin-top:10px"><strong>Bluetooth printer pair karne ke steps:</strong><br>'
    +d.pairSteps.map(function(x,i){return (i+1)+'. '+esc(x);}).join('<br>')
    +'<br><br>'+esc(d.driverNote)+'</div>';
  }catch(e){
    var m=(e&&e.name==='AbortError')?'Device check mein bohat dair lag gayi. Dobara Check Devices dabayen.':'Device check nahi hua: '+(e&&e.message?e.message:e)+'. Desktop shortcut se app dobara khol kar try karen.';
    box.innerHTML='<div style="color:var(--red);font-weight:600">'+esc(m)+'</div>';
    showMsg(m,false);
  }
  finally{ busy(btn,false); btn.textContent='Check Devices'; }
}
function deviceAct(action,btn){ return post('/api/device-action',{action:action},btn); }

loadDevices().then(refresh);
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
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(this.port, '127.0.0.1', () => resolve());
    });
    return `http://127.0.0.1:${this.port}/?t=${this.token}`;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(text);
  }

  private async readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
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
            this.sendJson(res, 404, { ok: false, message: 'Unknown action.' });
            return;
        }
        this.sendJson(res, result.ok ? 200 : 400, result);
        return;
      }
      this.sendJson(res, 404, { ok: false, message: 'Not found.' });
    } catch (err) {
      this.sendJson(res, 500, { ok: false, message: (err as Error)?.message || 'Agent error.' });
    }
  }
}
