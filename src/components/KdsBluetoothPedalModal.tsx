import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Cpu,
  Footprints,
  RotateCcw,
  Sliders,
  Unplug,
  Volume2,
  X,
} from 'lucide-react';
import { playKdsBumpBeep, playKdsRecallBeep } from '../utils/sound.ts';

export type PedalActionKey = 'bumpOldest' | 'recallLast' | 'fireHeld' | 'cycleStation';

export interface PairedPedalDevice {
  id: string;
  name: string;
  transport: 'BLE_HID' | 'WEB_HID' | 'OS_BLUETOOTH_HID';
  batteryPct?: number | null;
  connectedAt: string;
}

export interface KdsPedalConfig {
  enabled: boolean;
  bindings: Record<PedalActionKey, string>;
  debounceMs: 150 | 300 | 500;
  rushBypassBagModal: boolean;
  pairedDevice: PairedPedalDevice | null;
}

const STORAGE_KEY = 'rektrs_kds_pedal_cfg_v1';

export const DEFAULT_PEDAL_CONFIG: KdsPedalConfig = {
  enabled: true,
  bindings: {
    bumpOldest: 'F8',
    recallLast: 'KeyU',
    fireHeld: 'F9',
    cycleStation: 'F10',
  },
  debounceMs: 300,
  rushBypassBagModal: false,
  pairedDevice: null,
};

export function loadPedalConfig(): KdsPedalConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PEDAL_CONFIG;
    const parsed = JSON.parse(raw) as Partial<KdsPedalConfig>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_PEDAL_CONFIG.enabled,
      bindings: {
        ...DEFAULT_PEDAL_CONFIG.bindings,
        ...(parsed.bindings || {}),
      },
      debounceMs:
        parsed.debounceMs === 150 || parsed.debounceMs === 300 || parsed.debounceMs === 500
          ? parsed.debounceMs
          : DEFAULT_PEDAL_CONFIG.debounceMs,
      rushBypassBagModal: Boolean(parsed.rushBypassBagModal),
      pairedDevice: parsed.pairedDevice || null,
    };
  } catch {
    return DEFAULT_PEDAL_CONFIG;
  }
}

export function savePedalConfig(cfg: KdsPedalConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage quota errors
  }
}

export function formatKeyCodeLabel(code: string): string {
  if (!code) return 'Unbound';
  if (code === 'Space') return 'Space';
  if (code === 'PageDown') return 'PgDn';
  if (code === 'PageUp') return 'PgUp';
  if (code === 'ArrowRight') return 'Right';
  if (code === 'ArrowLeft') return 'Left';
  if (code === 'ArrowUp') return 'Up';
  if (code === 'ArrowDown') return 'Down';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

export interface WebHidInputReportEvent {
  reportId: number;
  data: DataView;
}

export interface WebHidDeviceLike {
  productName?: string;
  vendorId?: number;
  productId?: number;
  opened: boolean;
  open: () => Promise<void>;
  close: () => Promise<void>;
  addEventListener: (type: string, listener: (ev: WebHidInputReportEvent) => void) => void;
  removeEventListener: (type: string, listener: (ev: WebHidInputReportEvent) => void) => void;
}

interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryService: (service: number | string) => Promise<{
        getCharacteristic: (char: number | string) => Promise<{
          readValue: () => Promise<DataView>;
        }>;
      }>;
    }>;
    disconnect: () => void;
  };
  addEventListener?: (type: string, cb: () => void) => void;
}

interface NavigatorWithHardware {
  bluetooth?: {
    requestDevice: (options: Record<string, unknown>) => Promise<WebBluetoothDeviceLike>;
  };
  hid?: {
    requestDevice: (options: { filters: unknown[] }) => Promise<WebHidDeviceLike[]>;
  };
}

const PEDAL_PRESETS: Array<{
  id: string;
  name: string;
  detail: string;
  bindings: Record<PedalActionKey, string>;
}> = [
  {
    id: 'standard-3',
    name: 'Standard 3-Pedal',
    detail: 'F8 / U / F9 / F10',
    bindings: { bumpOldest: 'F8', recallLast: 'KeyU', fireHeld: 'F9', cycleStation: 'F10' },
  },
  {
    id: 'airturn',
    name: 'AirTurn / PageFlip',
    detail: 'PgDn / PgUp / Right / Left',
    bindings: { bumpOldest: 'PageDown', recallLast: 'PageUp', fireHeld: 'ArrowRight', cycleStation: 'ArrowLeft' },
  },
  {
    id: 'irig',
    name: 'iRig BlueTurn',
    detail: 'Down / Up / Enter / Tab',
    bindings: { bumpOldest: 'ArrowDown', recallLast: 'ArrowUp', fireHeld: 'Enter', cycleStation: 'Tab' },
  },
];

const ACTION_ROWS: Array<{
  key: PedalActionKey;
  title: string;
  subtitle: string;
  slotLabel: string;
}> = [
  {
    key: 'bumpOldest',
    title: 'Bump Oldest Active Ticket',
    subtitle: 'Completes the lead unblocked order on the KDS rail with flash + beep',
    slotLabel: 'Pedal 1 (Primary)',
  },
  {
    key: 'recallLast',
    title: 'Recall Last Bumped Ticket',
    subtitle: 'Undoes the most recent bump within the 5-second safety window',
    slotLabel: 'Pedal 2 (Undo)',
  },
  {
    key: 'fireHeld',
    title: 'Fire Held Course / Rider Order',
    subtitle: 'Releases the next Course Hold or Hold-for-Rider ticket to active stations',
    slotLabel: 'Pedal 3 (Fire)',
  },
  {
    key: 'cycleStation',
    title: 'Cycle Station View',
    subtitle: 'Switches between All Expo, Grill, Karahi, Tandoor, Fryer, and Drinks',
    slotLabel: 'Pedal 4 (Optional)',
  },
];

interface KdsBluetoothPedalModalProps {
  config: KdsPedalConfig;
  onChange: (next: KdsPedalConfig) => void;
  liveHidDevice: WebHidDeviceLike | null;
  onConnectHidDevice: (device: WebHidDeviceLike | null) => void;
  soundEnabled: boolean;
  onClose: () => void;
}

export const KdsBluetoothPedalModal: React.FC<KdsBluetoothPedalModalProps> = ({
  config,
  onChange,
  liveHidDevice,
  onConnectHidDevice,
  soundEnabled,
  onClose,
}) => {
  const [capturingAction, setCapturingAction] = useState<PedalActionKey | null>(null);
  const [pairingBusy, setPairingBusy] = useState<'BLE' | 'HID' | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [lastSignal, setLastSignal] = useState<{
    code: string;
    matchedAction: string | null;
    at: string;
  } | null>(null);

  const navHw =
    typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithHardware) : {};
  const hasWebBluetooth = Boolean(navHw.bluetooth?.requestDevice);
  const hasWebHid = Boolean(navHw.hid?.requestDevice);

  // Listen for live pedal presses inside the modal (for either Binding Capture or Live Testing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && capturingAction) {
        e.preventDefault();
        setCapturingAction(null);
        return;
      }

      if (capturingAction) {
        e.preventDefault();
        e.stopPropagation();
        const code = e.code || e.key;
        if (!code) return;

        // Avoid duplicate bindings by clearing if another action already uses the same pedal key
        const nextBindings: Record<PedalActionKey, string> = { ...config.bindings };
        (Object.keys(nextBindings) as PedalActionKey[]).forEach((k) => {
          if (k !== capturingAction && nextBindings[k] === code) {
            nextBindings[k] = '';
          }
        });
        nextBindings[capturingAction] = code;

        onChange({
          ...config,
          bindings: nextBindings,
          pairedDevice:
            config.pairedDevice || {
              id: 'os-bt-hid-keyboard',
              name: 'OS Bluetooth HID Foot Pedal',
              transport: 'OS_BLUETOOTH_HID',
              batteryPct: null,
              connectedAt: new Date().toISOString(),
            },
        });

        if (soundEnabled) {
          if (capturingAction === 'recallLast') playKdsRecallBeep();
          else playKdsBumpBeep();
        }

        const row = ACTION_ROWS.find((r) => r.key === capturingAction);
        setStatusNotice({
          kind: 'ok',
          text: `Bound pedal key "${formatKeyCodeLabel(code)}" to ${row?.title || capturingAction}.`,
        });
        setLastSignal({
          code,
          matchedAction: row?.title || capturingAction,
          at: new Date().toLocaleTimeString(),
        });
        setCapturingAction(null);
        return;
      }

      // Live signal tester when modal is open and not capturing
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const code = e.code || e.key;
      const matchedKey = (Object.keys(config.bindings) as PedalActionKey[]).find(
        (k) => config.bindings[k] === code
      );
      if (matchedKey) {
        e.preventDefault();
        const row = ACTION_ROWS.find((r) => r.key === matchedKey);
        if (soundEnabled) {
          if (matchedKey === 'recallLast') playKdsRecallBeep();
          else playKdsBumpBeep();
        }
        setLastSignal({
          code,
          matchedAction: row?.title || matchedKey,
          at: new Date().toLocaleTimeString(),
        });
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingAction, config, onChange, soundEnabled]);

  const handlePairBluetooth = async () => {
    setStatusNotice(null);
    if (!navHw.bluetooth?.requestDevice) {
      setStatusNotice({
        kind: 'warn',
        text: 'Web Bluetooth API is unavailable in this browser. Pair your foot pedal in OS Bluetooth settings and click "Bind Pedal" below — HID keyboard pedals work automatically.',
      });
      return;
    }

    setPairingBusy('BLE');
    try {
      const device = await navHw.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [0x1812, 0x180f, 'battery_service', 'human_interface_device'],
      });

      let batteryPct: number | null = null;
      try {
        if (device.gatt) {
          const server = await device.gatt.connect();
          const battSvc = await server.getPrimaryService('battery_service');
          const battChar = await battSvc.getCharacteristic('battery_level');
          const val = await battChar.readValue();
          batteryPct = val.getUint8(0);
        }
      } catch {
        // Many BLE HID pedals expose HID via OS without exposing GATT battery service
      }

      onChange({
        ...config,
        enabled: true,
        pairedDevice: {
          id: device.id,
          name: device.name || 'Bluetooth HID Foot Pedal',
          transport: 'BLE_HID',
          batteryPct,
          connectedAt: new Date().toISOString(),
        },
      });
      if (soundEnabled) playKdsBumpBeep();
      setStatusNotice({
        kind: 'ok',
        text: `Paired "${device.name || 'Bluetooth HID Foot Pedal'}"${batteryPct !== null ? ` (${batteryPct}% battery)` : ''}. Press any pedal to verify or customize bindings below.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('cancel')) {
        setStatusNotice({ kind: 'warn', text: 'Bluetooth device picker closed.' });
      } else {
        setStatusNotice({
          kind: 'warn',
          text: 'Direct Web Bluetooth scanning is blocked by browser or iframe policy. Pair your pedal via OS Bluetooth Settings and use "Bind Pedal" below.',
        });
      }
    } finally {
      setPairingBusy(null);
    }
  };

  const handleConnectWebHid = async () => {
    setStatusNotice(null);
    if (!navHw.hid?.requestDevice) {
      setStatusNotice({
        kind: 'warn',
        text: 'WebHID API is unavailable in this browser. Pair via OS Bluetooth/USB HID and use "Bind Pedal" below.',
      });
      return;
    }

    setPairingBusy('HID');
    try {
      const devices = await navHw.hid.requestDevice({ filters: [] });
      const dev = devices[0];
      if (!dev) {
        setStatusNotice({ kind: 'warn', text: 'No HID foot pedal selected.' });
        return;
      }
      if (!dev.opened) {
        await dev.open();
      }
      onConnectHidDevice(dev);
      onChange({
        ...config,
        enabled: true,
        pairedDevice: {
          id: `hid-${dev.vendorId ?? 0}-${dev.productId ?? 0}`,
          name: dev.productName || 'HID Kitchen Foot Pedal',
          transport: 'WEB_HID',
          batteryPct: null,
          connectedAt: new Date().toISOString(),
        },
      });
      if (soundEnabled) playKdsBumpBeep();
      setStatusNotice({
        kind: 'ok',
        text: `Connected WebHID device "${dev.productName || 'HID Kitchen Foot Pedal'}". Raw pedal reports now trigger hands-free order bumping.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('cancel')) {
        setStatusNotice({ kind: 'warn', text: 'HID device picker closed.' });
      } else {
        setStatusNotice({
          kind: 'warn',
          text: 'Direct WebHID access is restricted in this preview frame. Pair your pedal in OS Bluetooth settings and bind keys below.',
        });
      }
    } finally {
      setPairingBusy(null);
    }
  };

  const handleDisconnect = async () => {
    if (liveHidDevice) {
      try {
        await liveHidDevice.close();
      } catch {
        // ignore close errors
      }
      onConnectHidDevice(null);
    }
    onChange({ ...config, pairedDevice: null });
    setStatusNotice({ kind: 'ok', text: 'Disconnected paired foot pedal profile.' });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[92vh] bg-[#111827] border border-slate-700 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Bluetooth className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">
                Bluetooth HID Foot-Pedal Configuration
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Pair hands-free kitchen foot pedals and bind rush-hour KDS bump actions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pedal settings"
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {statusNotice && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                statusNotice.kind === 'ok'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
              }`}
            >
              {statusNotice.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              )}
              <span>{statusNotice.text}</span>
            </div>
          )}

          {/* Pairing & Connection Panel */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-white flex items-center gap-2">
                  <Footprints className="w-4 h-4 text-emerald-400" />
                  <span>
                    {config.pairedDevice ? config.pairedDevice.name : 'No Bluetooth Pedal Paired Yet'}
                  </span>
                </p>
                <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                  {config.pairedDevice
                    ? `${config.pairedDevice.transport.replace(/_/g, ' ')}${
                        typeof config.pairedDevice.batteryPct === 'number'
                          ? ` · Battery ${config.pairedDevice.batteryPct}%`
                          : ''
                      } · Active`
                    : 'Supports BLE HID (AirTurn, iRig BlueTurn, PageFlip) & USB HID foot switches'}
                </p>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => onChange({ ...config, enabled: e.target.checked })}
                  className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                />
                <span>Pedal Input Enabled</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={pairingBusy !== null}
                onClick={() => void handlePairBluetooth()}
                className="min-h-[40px] px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                <span>
                  {pairingBusy === 'BLE'
                    ? 'Scanning BLE...'
                    : hasWebBluetooth
                    ? 'Pair Bluetooth HID Pedal'
                    : 'Pair via OS Bluetooth'}
                </span>
              </button>

              <button
                type="button"
                disabled={pairingBusy !== null}
                onClick={() => void handleConnectWebHid()}
                className="min-h-[40px] px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                <span>
                  {pairingBusy === 'HID'
                    ? 'Connecting HID...'
                    : hasWebHid
                    ? 'Connect Raw WebHID'
                    : 'WebHID Fallback'}
                </span>
              </button>

              {config.pairedDevice && (
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="min-h-[40px] px-3 rounded-lg bg-slate-800 hover:bg-red-950/60 border border-slate-700 hover:border-red-500/50 text-slate-300 hover:text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Unpair</span>
                </button>
              )}
            </div>
          </div>

          {/* Hardware Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-300">Quick Pedal Hardware Presets</p>
              <span className="text-[11px] text-slate-500">Applies instant keymap</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {PEDAL_PRESETS.map((preset) => {
                const isSelected =
                  config.bindings.bumpOldest === preset.bindings.bumpOldest &&
                  config.bindings.recallLast === preset.bindings.recallLast;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onChange({ ...config, bindings: { ...preset.bindings } });
                      setStatusNotice({ kind: 'ok', text: `Loaded ${preset.name} pedal keymap.` });
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-500/15 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <p className="text-xs font-bold">{preset.name}</p>
                    <p className="text-[11px] font-mono-tabular text-slate-400 mt-0.5">{preset.detail}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive Pedal Switch Bindings */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-300">Foot-Switch Action Bindings</p>
              <span className="text-[11px] text-slate-500">
                Click &ldquo;Bind Pedal&rdquo; then step on your foot switch (Esc cancels)
              </span>
            </div>
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden bg-slate-900">
              {ACTION_ROWS.map((row) => {
                const isListening = capturingAction === row.key;
                const boundCode = config.bindings[row.key];
                return (
                  <div
                    key={row.key}
                    className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
                      isListening ? 'bg-blue-950/50' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">
                        {row.title}{' '}
                        <span className="text-[11px] font-normal text-slate-400">· {row.slotLabel}</span>
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5">{row.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded-md font-mono-tabular text-xs font-bold text-emerald-300 min-w-[68px] text-center">
                        {isListening ? 'STEP...' : formatKeyCodeLabel(boundCode)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCapturingAction(isListening ? null : row.key)}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                          isListening
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                        }`}
                      >
                        {isListening ? 'Cancel' : 'Bind Pedal'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Rush-Hour Safety & Debounce Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
                <Sliders className="w-3.5 h-3.5 text-emerald-400" />
                <span>Anti-Double-Bump Debounce</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Prevents accidental back-to-back bumps from bouncy foot switches during rush hour.
              </p>
              <div className="flex items-center gap-1.5 pt-1">
                {([150, 300, 500] as const).map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    onClick={() => onChange({ ...config, debounceMs: ms })}
                    className={`flex-1 py-1.5 rounded-md text-xs font-mono-tabular font-semibold border cursor-pointer ${
                      config.debounceMs === ms
                        ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                        : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    {ms}ms
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3.5 bg-slate-900 border border-slate-800 rounded-xl flex flex-col justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-200">Hands-Free Rush Bump</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Auto-confirm bagging checklist when bumping Delivery/Takeaway via foot pedal so hands stay off the screen.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={config.rushBypassBagModal}
                  onChange={(e) => onChange({ ...config, rushBypassBagModal: e.target.checked })}
                  className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                />
                <span>Allow direct pedal bump (bypass bag popup)</span>
              </label>
            </div>
          </div>

          {/* Live Pedal Signal Monitor */}
          <div className="px-4 py-3 bg-slate-950 border border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-mono-tabular">
              <span className="text-slate-500">Live Pedal Test: </span>
              {lastSignal ? (
                <span className="text-emerald-300 font-semibold">
                  {formatKeyCodeLabel(lastSignal.code)} → {lastSignal.matchedAction} ({lastSignal.at})
                </span>
              ) : (
                <span className="text-slate-400">
                  Step on any bound pedal right now to verify input &amp; bump beep
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (soundEnabled) playKdsBumpBeep();
                setLastSignal({
                  code: config.bindings.bumpOldest || 'F8',
                  matchedAction: 'Test Bump Signal',
                  at: new Date().toLocaleTimeString(),
                });
              }}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Test Signal</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onChange({
                ...DEFAULT_PEDAL_CONFIG,
                pairedDevice: config.pairedDevice,
              });
              setStatusNotice({ kind: 'ok', text: 'Reset foot-pedal bindings to defaults.' });
            }}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold rounded-lg cursor-pointer"
          >
            Done &amp; Save Pedal Config
          </button>
        </div>
      </div>
    </div>
  );
};
