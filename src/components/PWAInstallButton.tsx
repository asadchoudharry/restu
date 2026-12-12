import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{ dark?: boolean }> = ({ dark = false }) => {
  const { canPromptInstall, isInstalled, isIos, installApp } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled) return null;
  if (!canPromptInstall && !isIos) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (canPromptInstall) {
            void installApp();
          } else {
            setShowIosGuide(true);
          }
        }}
        className={`h-8 px-2.5 rounded-md border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
          dark
            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30'
            : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install App</span>
      </button>

      {showIosGuide && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 text-slate-900 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-extrabold">Install Rektrs POS on iPad / iPhone</h3>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Tap the Safari <Share className="inline w-3.5 h-3.5 mx-0.5 text-sky-600" /> <strong>Share</strong> icon in your browser toolbar, then select <strong>Add to Home Screen</strong> for fullscreen Waiter Handheld &amp; POS tablet mode.
            </p>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
