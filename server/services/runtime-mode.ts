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
 *   (fail-closed on DB errors, zero local JSON fallback, zero demo seed creation).
 * - Outside NODE_ENV=production, APP_MODE may explicitly select 'production' (for staging/CI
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
