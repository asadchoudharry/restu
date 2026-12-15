import type { Response } from 'express';

export interface ConnectedTerminal {
  clientId: string;
  tenantId: string;
  surface: string;
  role: string;
  userName: string;
  connectedAt: string;
  res: Response;
}

export interface TenantPresencePayload {
  tenantId: string;
  count: number;
  bySurface: Record<string, number>;
  terminals: Array<{
    clientId: string;
    surface: string;
    role: string;
    userName: string;
    connectedAt: string;
  }>;
}

const tenantClients = new Map<string, Map<string, ConnectedTerminal>>();
const tenantSeq = new Map<string, number>();

function nextSeq(tenantId: string): number {
  const next = (tenantSeq.get(tenantId) || 0) + 1;
  tenantSeq.set(tenantId, next);
  return next;
}

function writeSseFrame(res: Response, event: string, data: unknown, id?: number): boolean {
  try {
    if (res.writableEnded || res.destroyed) return false;
    let frame = '';
    if (typeof id === 'number') frame += `id: ${id}\n`;
    frame += `event: ${event}\n`;
    frame += `data: ${JSON.stringify(data)}\n\n`;
    res.write(frame);
    return true;
  } catch {
    return false;
  }
}

export function getTenantPresence(tenantId: string): TenantPresencePayload {
  const map = tenantClients.get(tenantId);
  const terminals: TenantPresencePayload['terminals'] = [];
  const bySurface: Record<string, number> = {};

  if (map) {
    for (const client of map.values()) {
      terminals.push({
        clientId: client.clientId,
        surface: client.surface,
        role: client.role,
        userName: client.userName,
        connectedAt: client.connectedAt,
      });
      bySurface[client.surface] = (bySurface[client.surface] || 0) + 1;
    }
  }

  return {
    tenantId,
    count: terminals.length,
    bySurface,
    terminals,
  };
}

export function broadcastTenantEvent(
  tenantId: string,
  event: string,
  payload: Record<string, unknown>,
  excludeClientId?: string
): number {
  const seq = nextSeq(tenantId);
  const map = tenantClients.get(tenantId);
  if (!map || map.size === 0) return seq;

  const deadIds: string[] = [];
  const enriched = {
    ...payload,
    tenantId,
    seq,
    timestamp: new Date().toISOString(),
  };

  for (const [id, client] of map.entries()) {
    if (excludeClientId && id === excludeClientId) continue;
    const ok = writeSseFrame(client.res, event, enriched, seq);
    if (!ok) deadIds.push(id);
  }

  if (deadIds.length > 0) {
    for (const dead of deadIds) map.delete(dead);
  }

  return seq;
}

export function registerSseClient(params: {
  tenantId: string;
  clientId: string;
  surface: string;
  role: string;
  userName: string;
  res: Response;
}): () => void {
  const { tenantId, clientId, surface, role, userName, res } = params;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let map = tenantClients.get(tenantId);
  if (!map) {
    map = new Map<string, ConnectedTerminal>();
    tenantClients.set(tenantId, map);
  }

  const entry: ConnectedTerminal = {
    clientId,
    tenantId,
    surface,
    role,
    userName,
    connectedAt: new Date().toISOString(),
    res,
  };
  map.set(clientId, entry);

  const currentSeq = tenantSeq.get(tenantId) || 0;
  writeSseFrame(
    res,
    'connected',
    {
      clientId,
      tenantId,
      seq: currentSeq,
      presence: getTenantPresence(tenantId),
    },
    currentSeq
  );

  // Notify all terminals in the branch about the updated live roster
  broadcastTenantEvent(tenantId, 'presence:update', {
    presence: getTenantPresence(tenantId),
  });

  // 20-second keep-alive comment prevents Cloud Run / proxy idle disconnects
  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(heartbeat);
      return;
    }
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 20000);

  return () => {
    clearInterval(heartbeat);
    const currentMap = tenantClients.get(tenantId);
    // RT-001: Identity-safe cleanup — only delete if this exact connection entry is still registered
    // so an older closing socket never evicts a newer reconnected stream for the same clientId.
    if (currentMap && currentMap.get(clientId) === entry) {
      currentMap.delete(clientId);
      if (currentMap.size === 0) {
        tenantClients.delete(tenantId);
      }
      broadcastTenantEvent(tenantId, 'presence:update', {
        presence: getTenantPresence(tenantId),
      });
    }
  };
}

export function updateSseClientSurface(
  tenantId: string,
  clientId: string,
  surface: string
): TenantPresencePayload {
  const map = tenantClients.get(tenantId);
  const existing = map?.get(clientId);
  if (existing && existing.surface !== surface) {
    existing.surface = surface;
    broadcastTenantEvent(tenantId, 'presence:update', {
      presence: getTenantPresence(tenantId),
    });
  }
  return getTenantPresence(tenantId);
}
