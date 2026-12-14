import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@zb/hooks/usePWAInstall';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-[70] flex items-center gap-2 rounded-lg bg-[#101820] text-white border border-[#C8F546]/40 px-3.5 py-2 text-xs font-medium shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#C8F546] shrink-0" aria-hidden="true" />
      <span>Offline mode · Viewing cached Zill Bill pages</span>
    </div>
  );
}
