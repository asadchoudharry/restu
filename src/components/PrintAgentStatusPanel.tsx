import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  KeyRound,
  Lock,
  Download,
  Monitor,
  Printer,
  RefreshCw,
  ShieldAlert,
  Upload,
  Usb,
  WifiOff,
} from 'lucide-react';

interface LiveDeviceStatus {
  deviceId: string;
  stableHardwareId: string;
  displayName: string;
  transport: string;
  purpose: string;
  status: 'CONNECTED' | 'NOT_CONNECTED';
  lastConnectedAt: string | null;
  lastHeartbeatAt: string | null;
  reason: string | null;
}

interface PrintDeviceRow {
  id: string;
  displayName: string;
  transport: string;
  purpose: string;
  bluetoothName?: string;
  comPort?: string;
  lanHost?: string;
  lanPort?: number;
  liveStatus: LiveDeviceStatus;
}

interface AgentStationRow {
  id: string;
  stationName: string;
  status: 'ENROLLED' | 'REVOKED';
  liveStatus: 'CONNECTED' | 'NOT_CONNECTED';
  lanEndpointUrl: string | null;
  agentVersion: string;
  osPlatform: string;
  lastHeartbeatAt: string | null;
  devices: LiveDeviceStatus[];
}

interface DurableJobRow {
  id: string;
  documentType: string;
  sourceId: string;
  kitchenName?: string;
  printedOnPrinterName?: string;
  printedOnTransport?: string;
  usedFallback?: boolean;
  state: 'QUEUED' | 'CLAIMED' | 'SENDING' | 'ACKED' | 'FAILED' | 'UNKNOWN' | 'CANCELLED';
  attempts: number;
  lastError?: string;
  updatedAt: string;
}

interface DesktopAppReleaseRow {
  id: string;
  version: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  uploadedBy: string;
  uploadedAt: string;
  downloadUrl: string;
}

interface PrintAgentStatusPanelProps {
  userRole?: string;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never connected';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const PrintAgentStatusPanel: React.FC<PrintAgentStatusPanelProps> = ({ userRole = '' }) => {
  const isAdmin = ['OWNER', 'MANAGER', 'PLATFORM_ADMIN'].includes(userRole.toUpperCase());
  const [devices, setDevices] = useState<PrintDeviceRow[]>([]);
  const [stations, setStations] = useState<AgentStationRow[]>([]);
  const [jobs, setJobs] = useState<DurableJobRow[]>([]);
  const [counts, setCounts] = useState({ queued: 0, claimed: 0, sending: 0, acked: 0, failed: 0, unknown: 0 });
  const [loading, setLoading] = useState(false);
  const [stationNameInput, setStationNameInput] = useState('Cashier Counter PC');
  const [enrollmentCode, setEnrollmentCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [printerFallbackOn, setPrinterFallbackOn] = useState<boolean>(true);
  const [releases, setReleases] = useState<DesktopAppReleaseRow[]>([]);
  const [uploadVersion, setUploadVersion] = useState('');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const isMasterAdmin = userRole.toUpperCase() === 'PLATFORM_ADMIN';

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [devRes, stnRes, jobRes, relRes] = await Promise.all([
        fetch('/api/v1/print/devices'),
        fetch('/api/v1/agents/stations'),
        fetch('/api/v1/print/jobs'),
        fetch('/api/v1/agents/desktop-app/releases'),
      ]);
      if (relRes.ok) {
        const r = await relRes.json();
        setReleases(Array.isArray(r.releases) ? r.releases : []);
      }
      if (devRes.ok) {
        const d = await devRes.json();
        setDevices(Array.isArray(d.devices) ? d.devices : []);
        if (typeof d.routingPolicy?.printerFallbackEnabled === 'boolean') {
          setPrinterFallbackOn(d.routingPolicy.printerFallbackEnabled);
        }
      }
      if (stnRes.ok) {
        const s = await stnRes.json();
        setStations(Array.isArray(s.stations) ? s.stations : []);
      }
      if (jobRes.ok) {
        const j = await jobRes.json();
        setJobs(Array.isArray(j.jobs) ? j.jobs : []);
        if (j.counts) setCounts(j.counts);
      }
    } catch {
      // Keep previous live status visible without fabricating connected state
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 10000);
    return () => window.clearInterval(timer);
  }, [loadStatus]);

  const handleGenerateCode = async () => {
    setMessage(null);
    try {
      const res = await fetch('/api/v1/agents/enrollment-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stationName: stationNameInput.trim() || 'Cashier Counter PC' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.message || 'Could not create enrollment code.');
        return;
      }
      setEnrollmentCode({ code: data.enrollmentCode, expiresAt: data.expiresAt });
    } catch {
      setMessage('Could not reach server to generate enrollment code.');
    }
  };

  const handleRevokeStation = async (stationId: string) => {
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/agents/${encodeURIComponent(stationId)}/revoke`, { method: 'POST' });
      if (res.ok) {
        setMessage('Print agent revoked. Its printers are now marked Not connected.');
        void loadStatus();
      }
    } catch {
      setMessage('Could not revoke print agent.');
    }
  };

  const handleResolveUnknown = async (jobId: string, action: 'MARK_PRINTED' | 'CREATE_CONTROLLED_REPRINT') => {
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/print/jobs/${encodeURIComponent(jobId)}/resolve-unknown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          note: action === 'MARK_PRINTED' ? 'Operator confirmed paper printed' : 'Operator requested controlled reprint',
        }),
      });
      if (res.ok) {
        setMessage(
          action === 'MARK_PRINTED'
            ? 'Job marked as printed after operator check.'
            : 'Controlled reprint queued — primary printer pehle, fallback setting ke mutabiq doosra printer bhi chal sakta hai.'
        );
        void loadStatus();
      }
    } catch {
      setMessage('Could not update print job status.');
    }
  };

  const handleUploadRelease = async () => {
    if (!uploadFile || !uploadVersion.trim()) {
      setMessage('Version likhein aur installer zip select karein.');
      return;
    }
    setUploading(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append('version', uploadVersion.trim());
      form.append('notes', uploadNotes.trim());
      form.append('installer', uploadFile);
      const res = await fetch('/api/v1/agents/desktop-app/releases', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.message || 'Desktop app update upload nahi ho saka.');
        return;
      }
      setMessage(`Desktop app v${data.release?.version} upload ho gaya. Ab yahi se download karke install karein.`);
      setUploadFile(null);
      setUploadVersion('');
      setUploadNotes('');
      void loadStatus();
    } catch {
      setMessage('Server tak upload nahi pohanch saka.');
    } finally {
      setUploading(false);
    }
  };

  const unknownJobs = jobs.filter((j) => j.state === 'UNKNOWN');

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Monitor className="w-5 h-5 text-slate-700" />
            Desktop Print Agent & Live Printer Status
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Live connection status mirrored from the Windows Print Agent. Offline jobs stay safely queued until the printer reconnects.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {/* Routing policy: owner-set primary pehle, fallback setting Hardware se (read-only yahan) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center gap-3">
          <Usb className="w-4 h-4 text-slate-700 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              Bills, Pre-Bills & Z-Reports
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-semibold">
                {printerFallbackOn ? 'Fallback ON' : <><Lock className="w-2.5 h-2.5" /> Fallback OFF</>}
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              {printerFallbackOn
                ? 'Owner-set receipt printer pehle (aam tor par USB). Wo band/na mile to bill/Z doosre available printer (Bluetooth/LAN) par print hoga — kis printer par gaya, job mein saaf likha ayega. Browser print dialog kabhi nahi khulta.'
                : 'Attached USB / COM receipt printer only. Printer fallback OFF hai (Hardware settings), is liye Bluetooth/LAN par nahi jayega.'}
            </div>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center gap-3">
          <Bluetooth className="w-4 h-4 text-blue-700 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              Kitchen Order Tickets (KOT)
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-semibold">
                {printerFallbackOn ? 'Fallback ON' : <><Lock className="w-2.5 h-2.5" /> Kitchen Bluetooth Only</>}
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              {printerFallbackOn
                ? 'KOT pehle us kitchen ke admin-saved printer par jata hai. Wo band/na mile to doosre available printer (USB/LAN) par print hoga — kis printer par gaya, job mein saaf likha ayega.'
                : 'KOT sirf us kitchen ke admin-saved Bluetooth printer par jata hai. Printer fallback OFF hai (Hardware settings).'}
            </div>
          </div>
        </div>
      </div>

      {message && (
        <div className="rounded-lg bg-slate-900 text-white px-3.5 py-2 text-xs font-medium">
          {message}
        </div>
      )}

      {/* Queue Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="rounded-lg border border-slate-200 p-2.5">
          <div className="text-[11px] text-slate-500 font-medium">Queued (Waiting)</div>
          <div className="text-lg font-bold text-slate-900 font-mono-tabular">{counts.queued}</div>
        </div>
        <div className="rounded-lg border border-slate-200 p-2.5">
          <div className="text-[11px] text-slate-500 font-medium">Sending / Claimed</div>
          <div className="text-lg font-bold text-blue-700 font-mono-tabular">{counts.claimed + counts.sending}</div>
        </div>
        <div className="rounded-lg border border-slate-200 p-2.5">
          <div className="text-[11px] text-slate-500 font-medium">Printed</div>
          <div className="text-lg font-bold text-emerald-700 font-mono-tabular">{counts.acked}</div>
        </div>
        <div className={`rounded-lg border p-2.5 ${counts.unknown > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
          <div className="text-[11px] text-slate-600 font-medium">Needs Review</div>
          <div className={`text-lg font-bold font-mono-tabular ${counts.unknown > 0 ? 'text-amber-800' : 'text-slate-900'}`}>
            {counts.unknown}
          </div>
        </div>
      </div>

      {/* Mirrored Devices */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wide">
          Registered Printers ({devices.length})
        </div>
        {devices.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500">
            No printers reported by a Windows Print Agent yet. Pair the Cashier Counter PC below to mirror live USB and Bluetooth status here.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {devices.map((dev) => {
              const isConnected = dev.liveStatus.status === 'CONNECTED';
              return (
                <div
                  key={dev.id}
                  className={`rounded-lg border p-3 flex items-start justify-between gap-3 ${
                    isConnected ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      <span className="truncate">{dev.displayName}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {dev.transport}
                      {dev.bluetoothName ? ` • ${dev.bluetoothName}` : ''}
                      {dev.comPort ? ` • ${dev.comPort}` : ''}
                      {dev.lanHost ? ` • ${dev.lanHost}:${dev.lanPort || 9100}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Last connected: {formatTimestamp(dev.liveStatus.lastConnectedAt)}
                    </div>
                    {!isConnected && dev.liveStatus.reason && (
                      <div className="text-[11px] text-amber-700 font-medium">
                        Status detail: {dev.liveStatus.reason}
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold ${
                      isConnected
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isConnected ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" /> Connected
                      </>
                    ) : (
                      <>
                        <WifiOff className="w-3 h-3" /> Not connected
                      </>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* UNKNOWN Jobs Requiring Operator Check */}
      {unknownJobs.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 space-y-2.5">
          <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            Print Outcome Uncertain — Operator Check Required ({unknownJobs.length})
          </div>
          <p className="text-[11px] text-amber-800">
            These jobs were sent to the printer right before a disconnect. Check the paper tray before choosing to confirm printed or queue a controlled reprint.
          </p>
          <div className="space-y-2">
            {unknownJobs.map((job) => (
              <div
                key={job.id}
                className="bg-white rounded-md border border-amber-200 p-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <span className="font-bold text-slate-900">{job.documentType}</span>
                  <span className="text-slate-600"> • Ref {job.sourceId}</span>
                  {job.kitchenName && <span className="text-slate-500"> • {job.kitchenName}</span>}
                  {job.printedOnPrinterName && (
                    <span className="text-slate-500"> • {job.usedFallback ? 'Fallback printer: ' : 'Printer: '}{job.printedOnPrinterName}{job.printedOnTransport ? ` (${job.printedOnTransport})` : ''}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleResolveUnknown(job.id, 'MARK_PRINTED')}
                    className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold"
                  >
                    Confirm Printed
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolveUnknown(job.id, 'CREATE_CONTROLLED_REPRINT')}
                    className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold"
                  >
                    Controlled Reprint
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Desktop App Download / Update — jo bhi update ho yahi milega */}
      <div className="border-t border-slate-100 pt-4 space-y-3">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
          <Download className="w-3.5 h-3.5" /> Desktop App Download / Update
        </div>
        {releases.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 p-4 text-xs text-slate-500">
            Abhi koi desktop app update upload nahi hua.
          </div>
        ) : (
          <div className="space-y-2">
            {releases.map((rel, idx) => (
              <div key={rel.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">
                    ZillBill Print Agent v{rel.version}
                    {idx === 0 && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">Latest</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {(rel.sizeBytes / (1024 * 1024)).toFixed(1)} MB • {formatTimestamp(rel.uploadedAt)} • {rel.uploadedBy}
                    {rel.notes ? ` • ${rel.notes}` : ''}
                  </div>
                </div>
                <a
                  href={rel.downloadUrl}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> Download Installer
                </a>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-slate-500">
          Cashier PC par zip download karke Install.bat chalayein. Purana version khud delete ho jata hai, settings mehfooz rehti hain.
        </p>
        {isMasterAdmin && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-slate-600" /> Naya Update Upload Karein (Master Admin)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={uploadVersion}
                onChange={(e) => setUploadVersion(e.target.value)}
                placeholder="Version e.g. 1.2.7"
                className="w-32 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
              />
              <input
                type="text"
                value={uploadNotes}
                onChange={(e) => setUploadNotes(e.target.value)}
                placeholder="Note (optional)"
                className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
              />
              <input
                type="file"
                accept=".zip"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                className="text-xs text-slate-700"
              />
              <button
                type="button"
                onClick={() => void handleUploadRelease()}
                disabled={uploading}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {uploading ? 'Upload ho raha hai…' : 'Upload Update'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Paired Windows Print Agent Stations & Enrollment */}
      <div className="border-t border-slate-100 pt-4 space-y-3">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wide">
          Paired Windows Print Agents ({stations.length})
        </div>

        {stations.length > 0 && (
          <div className="space-y-2">
            {stations.map((stn) => (
              <div
                key={stn.id}
                className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {stn.stationName}
                    <span className="ml-2 text-[11px] font-normal text-slate-500">
                      v{stn.agentVersion} ({stn.osPlatform})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Last heartbeat: {formatTimestamp(stn.lastHeartbeatAt)}
                    {stn.lanEndpointUrl ? ` • Local Wi-Fi intake: ${stn.lanEndpointUrl}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      stn.liveStatus === 'CONNECTED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {stn.liveStatus === 'CONNECTED' ? 'Connected' : 'Not connected'}
                  </span>
                  {isAdmin && stn.status === 'ENROLLED' && (
                    <button
                      type="button"
                      onClick={() => void handleRevokeStation(stn.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold"
                    >
                      <ShieldAlert className="w-3 h-3" /> Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {isAdmin && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-slate-600" />
              Pair a Windows Print Agent
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={stationNameInput}
                onChange={(e) => setStationNameInput(e.target.value)}
                placeholder="Station name (e.g. Cashier Counter PC)"
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
              />
              <button
                type="button"
                onClick={() => void handleGenerateCode()}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Generate Enrollment Code
              </button>
            </div>
            {enrollmentCode && (
              <div className="rounded-md bg-white border border-emerald-300 p-2.5 text-xs">
                <div className="font-semibold text-emerald-900">
                  One-time code:{' '}
                  <span className="font-mono text-sm tracking-wider bg-emerald-50 px-2 py-0.5 rounded">
                    {enrollmentCode.code}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 mt-1">
                  Enter this code in the Windows Print Agent before {formatTimestamp(enrollmentCode.expiresAt)}.
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
