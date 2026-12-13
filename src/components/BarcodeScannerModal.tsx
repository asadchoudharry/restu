import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, QrCode, ScanBarcode, VideoOff, X } from 'lucide-react';
import type { SystemContextPayload } from '../types/rektrs.ts';
import { playBarcodeScanBeep } from '../utils/sound.ts';
import { formatPKR } from '../utils/money.ts';

interface BarcodeScannerModalProps {
  mode: 'TILL' | 'GRN' | 'TEST';
  ctx: SystemContextPayload;
  onScan: (code: string, meta?: { label?: string; kind?: 'MENU' | 'GIFT_CARD' | 'INGREDIENT' | 'RAW' }) => void;
  onClose: () => void;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  mode,
  ctx,
  onScan,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastCodeRef = useRef<string>('');

  const [cameraStatus, setCameraStatus] = useState<'IDLE' | 'LIVE' | 'UNAVAILABLE'>('IDLE');
  const [cameraMessage, setCameraMessage] = useState<string>('Ready to start device camera, scan with USB HID gun, or pick a SKU below.');
  const [manualCode, setManualCode] = useState('');
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
  };

  const triggerCode = (
    code: string,
    meta?: { label?: string; kind?: 'MENU' | 'GIFT_CARD' | 'INGREDIENT' | 'RAW' }
  ) => {
    const clean = code.trim();
    if (!clean) return;
    playBarcodeScanBeep();
    setLastScanned(clean);
    onScan(clean, meta);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraStatus('UNAVAILABLE');
      setCameraMessage('Camera API unavailable in this browser context. Use USB HID wedge input or quick SKU lookup below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraStatus('LIVE');

      const win = window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
      };
      if (win.BarcodeDetector) {
        setCameraMessage('Live camera active — hold EAN-13, Code-128, or QR code inside the frame.');
        const detector = new win.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'code_128', 'qr_code', 'upc_a'],
        });
        const scanLoop = async () => {
          if (!videoRef.current || !streamRef.current) return;
          try {
            const results = await detector.detect(videoRef.current);
            if (results.length > 0 && results[0].rawValue && results[0].rawValue !== lastCodeRef.current) {
              lastCodeRef.current = results[0].rawValue;
              triggerCode(results[0].rawValue, { kind: 'RAW' });
              setTimeout(() => {
                lastCodeRef.current = '';
              }, 1600);
            }
          } catch {
            // ignore transient frame decode error
          }
          rafRef.current = requestAnimationFrame(() => void scanLoop());
        };
        rafRef.current = requestAnimationFrame(() => void scanLoop());
      } else {
        setCameraMessage('Camera active — use USB HID scanner, manual SKU entry, or quick lookup below.');
      }
    } catch {
      setCameraStatus('UNAVAILABLE');
      setCameraMessage('Camera permission blocked or no webcam detected — use USB HID wedge input or SKU lookup below.');
    }
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <ScanBarcode className="w-5 h-5 text-emerald-700" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {mode === 'TILL'
                  ? 'Till Camera Barcode & Gift-Card QR Scanner'
                  : mode === 'GRN'
                  ? 'Inventory GRN Supplier Barcode Scanner'
                  : 'Hardware Hub Barcode & QR Scanner Test'}
              </h3>
              <p className="text-xs text-slate-500">
                Uses native getUserMedia + BarcodeDetector, USB HID keyboard wedge &amp; quick SKU lookup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Camera Viewfinder */}
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 relative">
            {cameraStatus === 'LIVE' ? (
              <div className="relative h-52 bg-black flex items-center justify-center">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <div className="pointer-events-none absolute inset-6 border-2 border-emerald-400/80 rounded-lg">
                  <div className="absolute inset-x-4 top-1/2 h-0.5 bg-emerald-400/90" />
                </div>
              </div>
            ) : (
              <div className="h-40 flex flex-col items-center justify-center text-center px-6 text-slate-300 space-y-2.5">
                {cameraStatus === 'UNAVAILABLE' ? (
                  <VideoOff className="w-7 h-7 text-amber-400" />
                ) : (
                  <Camera className="w-7 h-7 text-emerald-400" />
                )}
                <p className="text-xs max-w-md leading-relaxed">{cameraMessage}</p>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="h-9 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{cameraStatus === 'UNAVAILABLE' ? 'Retry Camera' : 'Start Live Camera'}</span>
                </button>
              </div>
            )}
            <div className="px-4 py-2 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-300">
              <span>{cameraMessage}</span>
              {lastScanned && (
                <span className="font-mono-tabular font-bold text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  {lastScanned}
                </span>
              )}
            </div>
          </div>

          {/* Manual / USB Wedge Keyboard Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualCode.trim()) return;
              triggerCode(manualCode, { kind: 'RAW' });
              setManualCode('');
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              autoFocus
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Scan with USB HID wedge or type SKU / Gift Card code..."
              className="flex-1 h-10 px-3.5 border border-slate-300 rounded-lg text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <button
              type="submit"
              className="h-10 px-4 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Submit Code
            </button>
          </form>

          {/* Quick-Lookup Catalog & Gift Card Barcodes */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Quick-Lookup Catalog &amp; Gift Card Barcodes
              </p>
              <span className="text-[11px] text-slate-400">Tap item or scan EAN-13 / QR</span>
            </div>

            {mode === 'GRN' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {ctx.ingredients.slice(0, 6).map((ing, idx) => {
                  const lotBarcode = `GRN-${ing.id.toUpperCase()}-${101 + idx}`;
                  return (
                    <button
                      key={ing.id}
                      type="button"
                      onClick={() => triggerCode(ing.id, { label: `${ing.name} (${lotBarcode})`, kind: 'INGREDIENT' })}
                      className="p-3 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 rounded-lg text-left transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 truncate">{ing.name}</span>
                        <span className="text-[11px] font-mono-tabular text-emerald-700 font-semibold">
                          {ing.stockQty} {ing.unit}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">{lotBarcode}</p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ctx.catalog
                    .filter((c) => !c.soldOut86)
                    .slice(0, 6)
                    .map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => triggerCode(item.barcode, { label: item.name, kind: 'MENU' })}
                        className="p-3 bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 rounded-lg text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 truncate">{item.name}</span>
                          <span className="text-xs font-mono-tabular font-bold text-emerald-700">
                            {formatPKR(item.pricePaisa)}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                          EAN: {item.barcode}
                        </p>
                      </button>
                    ))}
                </div>

                {ctx.giftCards.length > 0 && (
                  <div className="pt-2 border-t border-slate-100">
                    <p className="text-[11px] font-semibold text-slate-500 mb-2 flex items-center gap-1.5">
                      <QrCode className="w-3.5 h-3.5 text-blue-600" />
                      <span>Gift Card QR Codes</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {ctx.giftCards.slice(0, 4).map((gc) => (
                        <button
                          key={gc.code}
                          type="button"
                          onClick={() => triggerCode(gc.code, { label: `${gc.code} (${formatPKR(gc.balancePaisa)})`, kind: 'GIFT_CARD' })}
                          className="px-3 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg text-xs font-mono-tabular font-semibold text-blue-900 cursor-pointer"
                        >
                          {gc.code} · {formatPKR(gc.balancePaisa)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
