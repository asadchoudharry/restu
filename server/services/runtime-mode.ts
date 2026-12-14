export type AppOperatingMode = 'production' | 'development' | 'demo';

export class ProductionDatabaseRequiredError extends Error {
  readonly statusCode = 503;
  readonly code = 'DATABASE_UNAVAILABLE';

  constructor(message = 'PostgreSQL database is required and currently unavailable in production mode.') {
    super(message);
    this.name = 'ProductionDatabaseRequiredError';
  }
}

/**
 * Resolves the explicit application operating mode.
 *
 * Security invariant:
 * - Whenever NODE_ENV=production, the runtime ALWAYS operates in strict 'production' mode
 *   (fail-closed on DB errors, zero local JSON fallback, zero demo seed creation, zero sandbox).
 * - Outside NODE_ENV=production, APP_MODE may explicitly select 'production' (for CI
 *   failure testing), 'demo', or 'development' (default).
 */
export function getAppOperatingMode(): AppOperatingMode {
  if (process.env['NODE_ENV'] === 'production') {
    return 'production';
  }
  const raw = (process.env['APP_MODE'] || '').trim().toLowerCase();
  if (raw === 'production') return 'production';
  if (raw === 'demo') return 'demo';
  return 'development';
}

export function isStrictProductionMode(): boolean {
  return getAppOperatingMode() === 'production';
}

export function isLocalDevFallbackAllowed(): boolean {
  if (isStrictProductionMode()) return false;
  if (process.env['DISABLE_LOCAL_FALLBACK'] === 'true') return false;
  return true;
}

export function isDemoFixtureSeedingAllowed(): boolean {
  if (isStrictProductionMode()) return false;
  return (
    getAppOperatingMode() === 'demo' ||
    process.env['ALLOW_DEMO_SEEDS'] === 'true' ||
    getAppOperatingMode() === 'development'
  );
}

/**
 * Strict Production No-Sandbox Guard:
 * In strict production mode (or when DISABLE_SANDBOX=true), all training/demo/sandbox
 * endpoints and rektrs-sandbox tenant sessions are hard-blocked with 403.
 */
export function isSandboxDisabled(): boolean {
  if (process.env['DISABLE_SANDBOX'] === 'true') return true;
  if (isStrictProductionMode() && process.env['ALLOW_PRODUCTION_SANDBOX'] !== 'true') {
    return true;
  }
  return false;
}

/**
 * Validates mandatory production environment variables at startup so misconfigured
 * production deployments fail closed immediately.
 */
export function validateStrictProductionBootConfig(
  env: Record<string, string | undefined> = process.env
): { ok: true } | { ok: false; missing: string[] } {
  const missing: string[] = [];
  const hasDb = Boolean((env['DATABASE_URL'] || env['CLOUD_SQL_HOST'] || '').trim());
  if (!hasDb) missing.push('DATABASE_URL (or CLOUD_SQL_HOST)');

  const sessionSecret = (env['SESSION_SIGNING_SECRET'] || '').trim();
  if (sessionSecret.length < 32) missing.push('SESSION_SIGNING_SECRET (>= 32 chars)');

  const vaultKey = (env['BYOC_ENCRYPTION_KEY'] || env['BYOC_ENCRYPTION_KEYS'] || '').trim();
  if (vaultKey.length < 32) missing.push('BYOC_ENCRYPTION_KEY (>= 32 chars)');

  if (missing.length > 0) {
    return { ok: false, missing };
  }
  return { ok: true };
}
