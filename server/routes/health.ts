import { Router } from 'express';
import { checkDatabaseHealth } from '../../src/db/repository.ts';
import { getAppOperatingMode, isStrictProductionMode } from '../services/runtime-mode.ts';

const SERVER_STARTED_AT = Date.now();

export function createHealthRouter(): Router {
  const router = Router();

  // Fast liveness probe (zero external I/O, zero secret/config posture leaks)
  router.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      status: 'ok',
      service: 'restu-pos-enterprise',
      uptimeSeconds: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      timestamp: new Date().toISOString(),
    });
  });

  // Strict readiness probe (verifies PostgreSQL connectivity; fails 503 in production on DB outage without leaking internal details)
  router.get('/ready', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const dbCheck = await checkDatabaseHealth();
    if (!dbCheck.ok) {
      res.status(503).json({
        status: 'unavailable',
        database: 'unreachable',
        latencyMs: dbCheck.latencyMs,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (isStrictProductionMode() && dbCheck.mode !== 'postgresql') {
      res.status(503).json({
        status: 'unavailable',
        database: 'unconfigured',
        latencyMs: dbCheck.latencyMs,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.json({
      status: 'ready',
      mode: getAppOperatingMode(),
      database: dbCheck.mode === 'postgresql' ? 'connected' : 'dev-local-store',
      latencyMs: dbCheck.latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
