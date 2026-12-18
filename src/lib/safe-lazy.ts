import { lazy, type ComponentType } from 'react';
import { loadChunkWithRecovery } from './chunk-recovery.ts';

/**
 * React.lazy that can never resolve to undefined. A stale chunk after a
 * deploy (old SW shell, deleted chunk hash, swallowed vite:preloadError)
 * retries once, then runs stale-shell recovery and throws a recognisable
 * chunk error for the ErrorBoundary — instead of React crashing with
 * "Cannot read properties of undefined (reading 'default')".
 */
export function safeLazy<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(() => loadChunkWithRecovery(loader));
}
