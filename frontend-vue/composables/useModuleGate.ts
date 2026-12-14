import { computed, type Ref } from 'vue';

export interface SessionContextClaims {
  tenant_id: string;
  branch_name: string;
  role: string;
  shift_number?: number | null;
  fiscal_status?: string;
  sync_state?: 'SYNCED' | 'OFFLINE' | 'SYNCING';
  active_modules: string[];
}

export interface NavItemDefinition {
  id: string;
  label: string;
  route: string;
  requiredModule?: string;
  requiredAnyModules?: string[];
  roles?: string[];
}

/**
 * Composable for POS Till and Admin navigation shells.
 * Filters sidebar/rail entries strictly from session.active_modules so inactive
 * à la carte modules never clutter the operator workspace.
 */
export function useModuleGate(session: Ref<SessionContextClaims | null>) {
  const activeSet = computed(() => {
    const list = session.value?.active_modules ?? [];
    return new Set(list.map((m) => m.toUpperCase()));
  });

  function isModuleActive(moduleId: string): boolean {
    const normalized = moduleId.toUpperCase();
    if (normalized.startsWith('CORE-')) return true;
    return activeSet.value.has(normalized);
  }

  function hasAnyModule(moduleIds: string[]): boolean {
    return moduleIds.some((id) => isModuleActive(id));
  }

  function filterNavItems(items: NavItemDefinition[]): NavItemDefinition[] {
    const role = session.value?.role ?? '';
    return items.filter((item) => {
      if (item.roles && item.roles.length > 0 && !item.roles.includes(role)) {
        return false;
      }
      if (item.requiredModule && !isModuleActive(item.requiredModule)) {
        return false;
      }
      if (item.requiredAnyModules && item.requiredAnyModules.length > 0 && !hasAnyModule(item.requiredAnyModules)) {
        return false;
      }
      return true;
    });
  }

  // Persistent top status strip items: Sync, Fiscal, Shift #N, Lock
  const statusStrip = computed(() => ({
    syncLabel: session.value?.sync_state === 'OFFLINE' ? 'Offline Queue' : 'Sync Live',
    syncHealthy: session.value?.sync_state !== 'OFFLINE',
    fiscalLabel: session.value?.fiscal_status || 'Core Fiscal',
    shiftLabel: session.value?.shift_number ? `Shift #${session.value.shift_number}` : 'Shift Closed',
  }));

  return {
    activeSet,
    isModuleActive,
    hasAnyModule,
    filterNavItems,
    statusStrip,
  };
}
