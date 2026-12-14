import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '@zb/hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'footer' | 'drawer';
}

export function PWAInstallButton({ variant = 'footer' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'drawer'
            ? 'w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15 transition-colors cursor-pointer'
            : 'inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer'
        }
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'drawer'
              ? 'w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-[#101820] bg-white hover:bg-[#F7F8F3] rounded-lg border border-[#101820]/15 transition-colors cursor-pointer'
              : 'inline-flex items-center gap-1.5 text-xs font-medium text-white border border-white/20 hover:border-white/40 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer'
          }
        >
          <Share className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install Zill Bill on iPhone or iPad"
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-white text-[#101820] p-6 border border-[#101820]/12 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#64748B]">Install Web App</p>
                  <h3 className="text-lg font-bold text-[#101820] mt-0.5">
                    Add Zill Bill to Home Screen
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close instructions"
                  className="p-1.5 rounded-lg text-[#64748B] hover:text-[#101820] hover:bg-[#F7F8F3] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm text-[#475569] leading-relaxed list-decimal list-inside">
                <li>
                  Tap the <strong className="text-[#101820]">Share</strong> icon in your Safari toolbar.
                </li>
                <li>
                  Scroll down and select <strong className="text-[#101820]">Add to Home Screen</strong>.
                </li>
                <li>
                  Tap <strong className="text-[#101820]">Add</strong> to launch Zill Bill like a native app.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2.5 px-4 rounded-lg bg-[#101820] text-white text-sm font-semibold hover:bg-[#1e2c3a] transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
