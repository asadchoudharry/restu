import { Router } from 'express';
import { checkDatabaseHealth } from '../../src/db/repository.ts';
import { getVaultHealthStatus, isVaultPersistentKeyConfigured } from '../../src/lib/crypto-vault.ts';
import { isPersistentSessionSecretConfigured } from '../../src/middleware/auth.ts';

const SERVER_STARTED_AT = Date.now();

export function createHealthRouter(): Router {
  const router = Router();

  // Liveness probe (fast, zero external I/O — always HTTP 200 so Cloud Run container health checks pass)
  router.get('/health', (_req, res) => {
    const vaultStatus = getVaultHealthStatus();
    const degraded = vaultStatus.productionBlocked || (process.env.NODE_ENV === 'production' && !isPersistentSessionSecretConfigured());
    res.status(200).json({
      status: degraded ? 'degraded' : 'ok',
      service: 'rektrs-pos-enterprise',
      version: '4.0.0-production',
      uptimeSeconds: Math.floor((Date.now() - SERVER_STARTED_AT) / 1000),
      security: {
        persistentSessionSecret: isPersistentSessionSecretConfigured(),
        persistentVaultKey: isVaultPersistentKeyConfigured(),
        vaultStatus,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Readiness probe (verifies live Cloud SQL PostgreSQL connectivity via SELECT 1)
  router.get('/ready', async (_req, res) => {
    const dbCheck = await checkDatabaseHealth();
    if (!dbCheck.ok) {
      res.status(503).json({
        status: 'degraded',
        database: 'unreachable',
        latencyMs: dbCheck.latencyMs,
        error: dbCheck.error,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.json({
      status: 'ready',
      database: 'connected',
      latencyMs: dbCheck.latencyMs,
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}
