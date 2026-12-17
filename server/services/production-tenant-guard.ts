/**
 * Production tenant guard (owner order 2026-12-16).
 *
 * A real restaurant that signs up for production must NEVER be caught by
 * demo/sandbox reset behaviour — not by a timer, not by a manual reset
 * endpoint, and not because somebody flipped an isSandbox flag on it.
 *
 * Reset is therefore allowed only for the two exact, well-known demo
 * tenant ids. A production tenant (any other id, whatever its flags say)
 * is always refused. There is deliberately no scheduled/auto reset in
 * the codebase; resets are manual, platform-admin initiated, demo-only.
 */
export const DEMO_RESET_TENANT_IDS = ['rektrs-sandbox', 'demo-restaurant'] as const;

export function isDemoResetAllowed(tenantId: string | null | undefined): boolean {
  if (!tenantId) return false;
  return (DEMO_RESET_TENANT_IDS as readonly string[]).includes(tenantId.trim().toLowerCase());
}

export function productionResetRefusal(tenantId: string | null | undefined) {
  return {
    error: 'PRODUCTION_TENANT_PROTECTED',
    message:
      'Demo reset is disabled for production restaurants. This workspace data is never auto-reset.',
    tenantId: tenantId ?? null,
  };
}
