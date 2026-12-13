import { useEffect, useRef, useState } from 'react';
import { playKdsChime, playOrderBell } from '../utils/sound.ts';

export interface LiveTerminalEntry {
  clientId: string;
  surface: string;
  role: string;
  userName: string;
  connectedAt: string;
}

export interface LivePresenceState {
  tenantId: string;
  count: number;
  bySurface: Record<string, number>;
  terminals: LiveTerminalEntry[];
}

export type SseConnectionState = 'CONNECTING' | 'CONNECTED' | 'RECONNECTING' | 'OFFLINE';

export interface LastSyncPulse {
  seq: number;
  reason: string;
  actor: string;
  timestamp: string;
}

const CLIENT_ID_STORAGE_KEY = 'rektrs_terminal_client_id';

export function getTerminalClientId(): string {
  if (typeof window === 'undefined') return 'term-ssr';
  try {
    let existing = sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (!existing) {
      existing = `term-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return `term-${Math.random().toString(36).slice(2, 9)}`;
  }
}

interface UseRealtimeSyncOptions {
  enabled: boolean;
  tenantId?: string;
  surface: string;
  offlineMode: boolean;
  onRemoteSync: (pulse: LastSyncPulse) => void;
}

export function useRealtimeSync({
  enabled,
  tenantId,
  surface,
  offlineMode,
  onRemoteSync,
}: UseRealtimeSyncOptions) {
  const [status, setStatus] = useState<SseConnectionState>('CONNECTING');
  const [presence, setPresence] = useState<LivePresenceState>({
    tenantId: tenantId || 'rektrs-flagship',
    count: 1,
    bySurface: { [surface]: 1 },
    terminals: [],
  });
  const [lastPulse, setLastPulse] = useState<LastSyncPulse | null>(null);

  const clientIdRef = useRef<string>(getTerminalClientId());
  const onRemoteSyncRef = useRef(onRemoteSync);
  const surfaceRef = useRef(surface);
  const lastSeqRef = useRef<number>(0);
  const hasConnectedOnceRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);

  onRemoteSyncRef.current = onRemoteSync;
  surfaceRef.current = surface;

  // Report surface switch to server so multi-device presence roster stays accurate
  useEffect(() => {
    if (!enabled || offlineMode) return;
    void fetch('/api/v1/events/surface', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: clientIdRef.current,
        surface,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.presence) setPresence(d.presence);
      })
      .catch(() => {
        // non-blocking
      });
  }, [enabled, offlineMode, surface, tenantId]);

  useEffect(() => {
    if (!enabled || offlineMode) {
      setStatus('OFFLINE');
      return;
    }

    const clientId = clientIdRef.current;
    const url = `/api/v1/events/stream?clientId=${encodeURIComponent(clientId)}&surface=${encodeURIComponent(surfaceRef.current)}`;
    setStatus(hasConnectedOnceRef.current ? 'RECONNECTING' : 'CONNECTING');

    const es = new EventSource(url);

    es.addEventListener('connected', (ev: MessageEvent) => {
      setStatus('CONNECTED');
      try {
        const data = JSON.parse(ev.data) as {
          seq?: number;
          presence?: LivePresenceState;
        };
        if (data.presence) setPresence(data.presence);
        const serverSeq = typeof data.seq === 'number' ? data.seq : 0;
        // Full catch-up pull if reconnecting after a disconnect or sequence gap
        if (hasConnectedOnceRef.current && serverSeq > lastSeqRef.current) {
          onRemoteSyncRef.current({
            seq: serverSeq,
            reason: 'RECONNECT_CATCHUP',
            actor: 'Server',
            timestamp: new Date().toISOString(),
          });
        }
        lastSeqRef.current = Math.max(lastSeqRef.current, serverSeq);
        hasConnectedOnceRef.current = true;
      } catch {
        // ignore malformed frame
      }
    });

    es.addEventListener('presence:update', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as { presence?: LivePresenceState };
        if (data.presence) setPresence(data.presence);
      } catch {
        // ignore
      }
    });

    es.addEventListener('sync:update', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as {
          seq?: number;
          reason?: string;
          actor?: string;
          timestamp?: string;
        };
        const seq = typeof data.seq === 'number' ? data.seq : lastSeqRef.current + 1;
        if (seq <= lastSeqRef.current) return;
        lastSeqRef.current = seq;

        const pulse: LastSyncPulse = {
          seq,
          reason: data.reason || 'STATE_SYNC',
          actor: data.actor || 'Terminal',
          timestamp: data.timestamp || new Date().toISOString(),
        };
        setLastPulse(pulse);

        // Alert kitchen staff audibly when another terminal fires a new order
        if (
          surfaceRef.current === 'KDS' &&
          (pulse.reason.includes('/orders') ||
            pulse.reason.includes('/waiter/') ||
            pulse.reason.includes('/delivery/call-intake') ||
            pulse.reason.includes('/guest/'))
        ) {
          playOrderBell();
        }

        // Coalesce burst mutations cleanly within 140ms
        if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = window.setTimeout(() => {
          onRemoteSyncRef.current(pulse);
        }, 140);
      } catch {
        // ignore
      }
    });

    es.addEventListener('intercom:ping', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as {
          seq?: number;
          actor?: string;
          timestamp?: string;
        };
        if (surfaceRef.current === 'KDS' || surfaceRef.current === 'WAITER' || surfaceRef.current === 'POS') {
          playKdsChime('rush');
        }
        onRemoteSyncRef.current({
          seq: typeof data.seq === 'number' ? data.seq : lastSeqRef.current + 1,
          reason: 'INTERCOM_PING',
          actor: data.actor || 'Kitchen',
          timestamp: data.timestamp || new Date().toISOString(),
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('aggregator:rider_alert', (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as {
          platform?: string;
          aggregatorOrderId?: string;
          shortPickupCode?: string;
          orderNumber?: string;
          event?: string;
          urgent?: boolean;
          timestamp?: string;
        };
        if (surfaceRef.current === 'KDS' || surfaceRef.current === 'POS') {
          playKdsChime('rush');
        }
        window.dispatchEvent(new CustomEvent('rektrs:aggregator-rider-alert', { detail: data }));
        onRemoteSyncRef.current({
          seq: lastSeqRef.current + 1,
          reason: `AGGREGATOR_RIDER_${data.event || 'ARRIVED'}`,
          actor: data.platform || 'Aggregator',
          timestamp: data.timestamp || new Date().toISOString(),
        });
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      setStatus('RECONNECTING');
    };

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      es.close();
    };
  }, [enabled, offlineMode, tenantId]);

  return {
    clientId: clientIdRef.current,
    sseStatus: status,
    presence,
    lastPulse,
  };
}
