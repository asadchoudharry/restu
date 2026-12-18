import { useEffect, useRef, useState } from 'react';
import { playKdsBumpBeep, playKdsChime, playOrderBell } from '../utils/sound.ts';
import { getMemorySessionToken } from './firebase.ts';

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

export interface KdsDeltaEvent {
  action: 'BUMP' | 'RECALL' | 'FIRE' | 'DIFF_ACK';
  ticketId: string;
  orderId?: string;
  orderNumber?: string;
  status?: 'ACTIVE' | 'BUMPED' | 'HOLD_FOR_RIDER' | 'HELD_COURSE';
  channel?: string;
  tableId?: string;
  tableName?: string;
  tableStatus?: 'FOOD_READY' | 'OCCUPIED';
  bagChecklistVerified?: boolean;
  courseNo?: number;
  actor?: string;
  seq?: number;
  timestamp?: string;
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
  onKdsDelta?: (delta: KdsDeltaEvent) => void;
}

export function useRealtimeSync({
  enabled,
  tenantId,
  surface,
  offlineMode,
  onRemoteSync,
  onKdsDelta,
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
  const onKdsDeltaRef = useRef(onKdsDelta);
  const surfaceRef = useRef(surface);
  const lastSeqRef = useRef<number>(0);
  const hasConnectedOnceRef = useRef<boolean>(false);
  const debounceTimerRef = useRef<number | null>(null);

  onRemoteSyncRef.current = onRemoteSync;
  onKdsDeltaRef.current = onKdsDelta;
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
    const params = new URLSearchParams({
      clientId,
      surface: surfaceRef.current,
    });
    if (tenantId) params.set('tenantId', tenantId);
    const sessionToken = getMemorySessionToken();
    if (sessionToken) params.set('token', sessionToken);
    const url = `/api/v1/events/stream?${params.toString()}`;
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
        // Server restart/deploy par seq reset ho jata hai: purani bari seq
        // par atki screen har naya sync ignore kar deti thi (data refresh
        // nahi hota tha). Seq peeche jaye to reset + catch-up lazmi.
        if (serverSeq < lastSeqRef.current) lastSeqRef.current = 0;
        if (hasConnectedOnceRef.current) {
          onRemoteSyncRef.current({
            seq: serverSeq,
            reason: 'RECONNECT_CATCHUP',
            actor: 'Server',
            timestamp: new Date().toISOString(),
          });
        }
        lastSeqRef.current = serverSeq;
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
        if (seq === lastSeqRef.current) return;
        if (seq < lastSeqRef.current) lastSeqRef.current = 0; // server restart: seq reset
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
            pulse.reason.includes('/guest/') ||
            pulse.reason === 'ORDER_CREATED')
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

    const handleKdsDelta = (fallbackAction: KdsDeltaEvent['action']) => (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as KdsDeltaEvent;
        if (!data?.ticketId) return;
        const seq = typeof data.seq === 'number' ? data.seq : lastSeqRef.current + 1;
        if (seq > lastSeqRef.current) {
          lastSeqRef.current = seq;
        }
        const delta: KdsDeltaEvent = {
          ...data,
          action: data.action || fallbackAction,
        };
        setLastPulse({
          seq,
          reason: `KDS_${delta.action}`,
          actor: delta.actor || 'Kitchen',
          timestamp: delta.timestamp || new Date().toISOString(),
        });

        if (delta.action === 'BUMP' && (surfaceRef.current === 'WAITER' || surfaceRef.current === 'POS')) {
          playKdsBumpBeep();
        } else if (delta.action === 'FIRE' && surfaceRef.current === 'KDS') {
          playKdsChime('rush');
        }

        // Immediate idempotent delta reconciliation across all surfaces (<50ms)
        onKdsDeltaRef.current?.(delta);

        // Follow up with authoritative server state pull coalesced cleanly
        if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = window.setTimeout(() => {
          onRemoteSyncRef.current({
            seq,
            reason: `KDS_${delta.action}`,
            actor: delta.actor || 'Kitchen',
            timestamp: delta.timestamp || new Date().toISOString(),
          });
        }, 160);
      } catch {
        // ignore
      }
    };

    es.addEventListener('kds:bump', handleKdsDelta('BUMP'));
    es.addEventListener('kds:recall', handleKdsDelta('RECALL'));
    es.addEventListener('kds:fire', handleKdsDelta('FIRE'));
    es.addEventListener('kds:diff_ack', handleKdsDelta('DIFF_ACK'));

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
