import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createPool, isSqlConfigured, sqlDb } from '../../src/db/index.ts';

export interface DistributedBusMessage {
  originInstanceId: string;
  tenantId: string;
  channel: 'kds' | 'pos' | 'notifications' | 'cache';
  event: string;
  payload: unknown;
  ts: string;
}

type BusHandler = (msg: DistributedBusMessage) => void;

const PG_NOTIFY_CHANNEL = 'rektrs_realtime_bus';

export class DistributedEventBus {
  public readonly instanceId: string;
  private readonly handlers = new Set<BusHandler>();
  private pgListenerClient: { query: (q: string) => Promise<unknown>; on: (e: string, cb: (n: { payload?: string }) => void) => void; release?: () => void } | null = null;
  private listening = false;

  constructor(instanceId?: string) {
    this.instanceId = instanceId || `inst_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  }

  subscribe(handler: BusHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /**
   * Publishes an event across all replicas via PostgreSQL NOTIFY (when SQL is configured)
   * and notifies local subscribers when `deliverLocally` is true.
   */
  async publish(
    params: Omit<DistributedBusMessage, 'originInstanceId' | 'ts'>,
    options?: { deliverLocally?: boolean }
  ): Promise<DistributedBusMessage> {
    const msg: DistributedBusMessage = {
      ...params,
      originInstanceId: this.instanceId,
      ts: new Date().toISOString(),
    };

    if (options?.deliverLocally !== false) {
      this.dispatchLocal(msg);
    }

    if (isSqlConfigured()) {
      const serialized = JSON.stringify(msg);
      // PostgreSQL NOTIFY payload limit is 8000 bytes; send compact invalidation if oversized
      const safePayload =
        Buffer.byteLength(serialized, 'utf8') <= 7500
          ? serialized
          : JSON.stringify({
              originInstanceId: msg.originInstanceId,
              tenantId: msg.tenantId,
              channel: msg.channel,
              event: msg.event,
              payload: { truncated: true, refetchDelta: true },
              ts: msg.ts,
            });
      try {
        await sqlDb.execute(sql`SELECT pg_notify(${PG_NOTIFY_CHANNEL}, ${safePayload})`);
      } catch (err) {
        console.warn('[DistributedBus] pg_notify failed:', err instanceof Error ? err.message : String(err));
      }
    }

    return msg;
  }

  /**
   * Handles an inbound message from another replica (drops self-echoed messages).
   */
  receiveRemote(rawPayload: string): boolean {
    try {
      const msg = JSON.parse(rawPayload) as DistributedBusMessage;
      if (!msg || !msg.tenantId || !msg.event) return false;
      if (msg.originInstanceId === this.instanceId) return false; // drop self-echo
      this.dispatchLocal(msg);
      return true;
    } catch {
      return false;
    }
  }

  async startPgListener(): Promise<boolean> {
    if (this.listening || !isSqlConfigured()) return false;
    try {
      const pool = createPool();
      const client = await pool.connect();
      this.pgListenerClient = client as unknown as typeof this.pgListenerClient;
      client.on('notification', (n: { payload?: string }) => {
        if (n.payload) this.receiveRemote(n.payload);
      });
      await client.query(`LISTEN ${PG_NOTIFY_CHANNEL}`);
      this.listening = true;
      return true;
    } catch (err) {
      console.warn('[DistributedBus] LISTEN startup warning:', err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async stopPgListener(): Promise<void> {
    if (this.pgListenerClient) {
      try {
        await this.pgListenerClient.query(`UNLISTEN ${PG_NOTIFY_CHANNEL}`);
      } catch {
        // ignore
      }
      this.pgListenerClient.release?.();
      this.pgListenerClient = null;
    }
    this.listening = false;
  }

  private dispatchLocal(msg: DistributedBusMessage): void {
    for (const h of this.handlers) {
      try {
        h(msg);
      } catch (err) {
        console.error('[DistributedBus] Subscriber error:', err);
      }
    }
  }
}

export const distributedBus = new DistributedEventBus();
