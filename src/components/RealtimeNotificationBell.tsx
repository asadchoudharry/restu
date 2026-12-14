import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Radio, ShieldAlert, Sparkles, X } from 'lucide-react';

export type BellAudience = 'ALL' | 'SUPER_ADMIN' | 'TENANT' | 'POS' | 'WAITER' | 'KDS' | 'RIDER';

interface PushItem {
  id: string;
  audience: BellAudience;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  category: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export function RealtimeNotificationBell({
  audience,
  darkTheme = false,
}: {
  audience: BellAudience;
  darkTheme?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PushItem[]>([]);
  const [connected, setConnected] = useState(false);
  const [browserPushGranted, setBrowserPushGranted] = useState<boolean>(
    typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted'
  );
  const containerRef = useRef<HTMLDivElement>(null);

  const unreadCount = items.filter((i) => !i.read).length;

  const fetchInitial = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/security-push/notifications?audience=${encodeURIComponent(audience)}`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setItems(data.notifications || []);
      }
    } catch {
      // ignore offline
    }
  }, [audience]);

  useEffect(() => {
    void fetchInitial();

    if (typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/security-push/notifications/stream?audience=${encodeURIComponent(audience)}`);
    es.addEventListener('connected', () => setConnected(true));
    es.addEventListener('notification', (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(ev.data) as PushItem;
        setItems((prev) => [parsed, ...prev.filter((p) => p.id !== parsed.id)].slice(0, 50));
        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          new Notification(`Zill Bill · ${parsed.title}`, { body: parsed.body });
        }
      } catch {
        // ignore malformed event
      }
    });
    es.onerror = () => setConnected(false);
    return () => {
      es.close();
      setConnected(false);
    };
  }, [audience, fetchInitial]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleMarkRead = async (id: string) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, read: true } : i)));
    await fetch(`/api/v1/security-push/notifications/${encodeURIComponent(id)}/read`, { credentials: 'include', method: 'POST' }).catch(
      () => undefined
    );
  };

  const handleMarkAllRead = async () => {
    setItems((prev) => prev.map((i) => ({ ...i, read: true })));
    await fetch('/api/v1/security-push/notifications/read-all', {
      credentials: 'include', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audience }),
    }).catch(() => undefined);
  };

  const enableBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    setBrowserPushGranted(perm === 'granted');
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Open real-time notifications"
        className={`relative inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors cursor-pointer ${
          darkTheme
            ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
            : 'bg-white border-[#101820]/15 text-[#101820] hover:bg-[#F7F8F3]'
        }`}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-50 w-[340px] sm:w-[380px] rounded-2xl bg-white text-[#101820] border border-[#101820]/15 shadow-2xl overflow-hidden">
          <div className="px-4 py-3 bg-[#101820] text-white flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio className={`w-3.5 h-3.5 ${connected ? 'text-[#C8F546]' : 'text-slate-400'}`} />
              <span className="text-xs font-bold">Live Notifications ({audience})</span>
            </div>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  className="inline-flex items-center gap-1 text-[11px] text-[#C8F546] hover:underline cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" /> Read all
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {!browserPushGranted && typeof window !== 'undefined' && 'Notification' in window && (
            <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2 text-[11px] text-amber-900">
              <span>Enable desktop push alerts?</span>
              <button
                type="button"
                onClick={() => void enableBrowserPush()}
                className="px-2 py-0.5 rounded bg-amber-900 text-white font-semibold cursor-pointer"
              >
                Allow
              </button>
            </div>
          )}

          <div className="max-h-[360px] overflow-y-auto divide-y divide-[#101820]/8">
            {items.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B]">No notifications yet.</div>
            ) : (
              items.map((n) => (
                <div
                  key={n.id}
                  onClick={() => void handleMarkRead(n.id)}
                  className={`p-3.5 text-xs space-y-1 cursor-pointer transition-colors ${
                    n.read ? 'bg-white hover:bg-[#F7F8F3]' : 'bg-[#F7F8F3] hover:bg-[#EFF1E9]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-[#101820] flex items-center gap-1.5">
                      {n.severity === 'CRITICAL' ? (
                        <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                      )}
                      <span>{n.title}</span>
                    </div>
                    {!n.read && <span className="w-2 h-2 rounded-full bg-emerald-600 shrink-0 mt-1" />}
                  </div>
                  <p className="text-[#475569] leading-relaxed">{n.body}</p>
                  <div className="flex items-center justify-between text-[10px] text-[#64748B] pt-0.5">
                    <span className="font-semibold">{n.category}</span>
                    <span>{new Date(n.createdAt).toLocaleTimeString()}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
