<script setup lang="ts">
import { computed, ref } from 'vue';
import ByocPluginWizardDrawer from './ByocPluginWizardDrawer.vue';

export interface ModuleItem {
  module_id: string;
  name: string;
  short_name: string;
  layer: 'CORE' | 'OPERATIONAL' | 'PLUGIN' | 'ENTERPRISE';
  billing_tier: string;
  monthly_price_pkr: number;
  is_core: boolean;
  requires_byoc: boolean;
  status: 'ACTIVE' | 'TRIAL' | 'DISABLED';
  trial_ends_at?: string | null;
  wizard_configured: boolean;
  secret_preview?: string;
  description?: string;
}

interface MissingAnyOfGroup {
  group: string;
  options: string[];
  prompt: string;
}

interface DependencyModalState {
  target: ModuleItem;
  targetStatus: 'ACTIVE' | 'TRIAL';
  missingHard: string[];
  missingGroups: MissingAnyOfGroup[];
  selectedGroupChoices: Record<string, string>;
}

const props = defineProps<{
  modules: ModuleItem[];
  branchName: string;
}>();

const emit = defineEmits<{
  (e: 'updated', activeModules: string[]): void;
}>();

type StoreTab = 'ALL' | 'OPERATIONAL' | 'PLUGIN' | 'ENTERPRISE' | 'ACTIVE';

const activeTab = ref<StoreTab>('ALL');
const trialMode = ref<boolean>(false);
const busyModuleId = ref<string | null>(null);
const errorBanner = ref<string | null>(null);
const noticeBanner = ref<string | null>(null);
const depModal = ref<DependencyModalState | null>(null);
const wizardModule = ref<ModuleItem | null>(null);

const tabs: Array<{ id: StoreTab; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'OPERATIONAL', label: 'Operations M-01..14' },
  { id: 'PLUGIN', label: 'Fiscal & Payments P-01..09' },
  { id: 'ENTERPRISE', label: 'Enterprise E-01..08' },
  { id: 'ACTIVE', label: 'Active' },
];

const visibleModules = computed(() =>
  props.modules.filter((m) => {
    if (m.is_core) return false;
    if (activeTab.value === 'ALL') return true;
    if (activeTab.value === 'ACTIVE') return m.status === 'ACTIVE' || m.status === 'TRIAL';
    return m.layer === activeTab.value;
  })
);

const activeCount = computed(
  () => props.modules.filter((m) => !m.is_core && (m.status === 'ACTIVE' || m.status === 'TRIAL')).length
);

const monthlyPkrTotal = computed(() =>
  props.modules
    .filter((m) => !m.is_core && m.status === 'ACTIVE')
    .reduce((sum, m) => sum + (m.monthly_price_pkr || 0), 0)
);

function formatPKR(amount: number): string {
  if (amount <= 0) return 'Rs 0 / mo';
  return `Rs ${amount.toLocaleString('en-PK')} / mo`;
}

function daysRemaining(iso?: string | null): number {
  if (!iso) return 14;
  const diff = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
}

async function submitModuleChange(
  mod: ModuleItem,
  status: 'ACTIVE' | 'TRIAL' | 'DISABLED',
  activateDependencies = false,
  selectedGroupModuleIDs: string[] = []
) {
  busyModuleId.value = mod.module_id;
  errorBanner.value = null;
  try {
    const res = await fetch('/api/v1/modules/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        module_id: mod.module_id,
        status,
        activate_dependencies: activateDependencies,
        selected_group_module_ids: selectedGroupModuleIDs,
      }),
    });
    const data = await res.json();

    if (res.status === 409 && data.error === 'MISSING_DEPENDENCIES') {
      const missingGroups: MissingAnyOfGroup[] = Array.isArray(data.missing_any_of_groups)
        ? data.missing_any_of_groups
        : [];
      const defaults: Record<string, string> = {};
      for (const g of missingGroups) {
        if (g.options.length > 0) defaults[g.group] = g.options[0];
      }
      depModal.value = {
        target: mod,
        targetStatus: status === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
        missingHard: Array.isArray(data.missing_hard_dependencies) ? data.missing_hard_dependencies : [],
        missingGroups,
        selectedGroupChoices: defaults,
      };
      return;
    }

    if (!res.ok) {
      errorBanner.value = data.message || 'Unable to update module status.';
      return;
    }

    depModal.value = null;
    noticeBanner.value = `${mod.module_id} (${mod.short_name}) updated to ${status}. Navigation refreshed.`;
    emit('updated', data.active_modules || []);
  } finally {
    busyModuleId.value = null;
  }
}

function handleToggle(mod: ModuleItem) {
  const isCurrentlyOn = mod.status === 'ACTIVE' || mod.status === 'TRIAL';
  if (isCurrentlyOn) {
    void submitModuleChange(mod, 'DISABLED');
    return;
  }
  const desired = trialMode.value && mod.monthly_price_pkr > 0 ? 'TRIAL' : 'ACTIVE';
  void submitModuleChange(mod, desired);
}

function confirmBundleActivation() {
  if (!depModal.value) return;
  const chosen = Object.values(depModal.value.selectedGroupChoices).filter(Boolean);
  void submitModuleChange(depModal.value.target, depModal.value.targetStatus, true, chosen);
}
</script>

<template>
  <section class="orion-surface-canvas min-h-full p-6">
    <div class="mx-auto max-w-7xl space-y-6">
      <!-- Header Summary -->
      <header class="orion-card flex flex-wrap items-center justify-between gap-4 p-6">
        <div class="space-y-1">
          <p class="text-xs font-semibold text-[#4338CA]">Operqon App Store · {{ branchName }}</p>
          <h1 class="text-2xl font-bold tracking-tight text-[#111827]">À La Carte Module Marketplace</h1>
          <p class="text-sm text-[#374151]">
            Thin Core (CORE-01..06) is included at Rs 0/mo. Enable operational modules, BYOC plugins, or 14-day trials on demand.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-4">
          <!-- 14-Day Free Trial Mode Toggle -->
          <label
            class="orion-touch-target flex cursor-pointer items-center gap-3 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] px-4 py-2 text-xs font-semibold text-[#111827]"
          >
            <input
              v-model="trialMode"
              type="checkbox"
              class="h-4 w-4 accent-[#4338CA]"
            />
            <span>14-Day Free Trial Mode</span>
          </label>

          <div class="rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] px-4 py-2.5 text-right">
            <div class="text-xs text-[#6B7280]">Active Add-Ons ({{ activeCount }})</div>
            <div class="orion-tabular text-lg font-bold text-[#111827]">
              Rs {{ monthlyPkrTotal.toLocaleString('en-PK') }} <span class="text-xs font-normal text-[#6B7280]">/ mo</span>
            </div>
          </div>
        </div>
      </header>

      <!-- Feedback Banners (WCAG AA Icon + Text + Tint) -->
      <div
        v-if="errorBanner"
        role="alert"
        class="orion-badge-danger flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium"
      >
        <span aria-hidden="true">!</span>
        <span>{{ errorBanner }}</span>
      </div>
      <div
        v-if="noticeBanner"
        role="status"
        class="orion-badge-success flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium"
      >
        <span aria-hidden="true">✓</span>
        <span>{{ noticeBanner }}</span>
      </div>

      <!-- Segmented Marketplace Tabs -->
      <div class="flex flex-wrap items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white p-1 w-fit">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          class="orion-touch-target rounded-md px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors"
          :class="
            activeTab === tab.id
              ? 'bg-[#4338CA] text-white'
              : 'text-[#374151] hover:bg-[#F8F9FB]'
          "
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- PKR Pricing Cards Grid -->
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <article
          v-for="mod in visibleModules"
          :key="mod.module_id"
          class="orion-card flex flex-col justify-between gap-4 p-5"
          :class="mod.status !== 'DISABLED' ? 'border-[#059669]/40' : ''"
        >
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="orion-tabular font-semibold text-[#6B7280]">{{ mod.module_id }} · {{ mod.layer }}</span>
              <span class="orion-tabular font-bold text-[#059669]">{{ formatPKR(mod.monthly_price_pkr) }}</span>
            </div>

            <h2 class="text-base font-bold text-[#111827]">{{ mod.name }}</h2>
            <p class="text-xs leading-relaxed text-[#374151]">{{ mod.description }}</p>

            <div class="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span
                v-if="mod.status === 'ACTIVE'"
                class="orion-badge-success inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold"
              >
                <span aria-hidden="true">✓</span> Active
              </span>
              <span
                v-else-if="mod.status === 'TRIAL'"
                class="orion-badge-primary inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold"
              >
                <span aria-hidden="true">◷</span> Trial ({{ daysRemaining(mod.trial_ends_at) }}d left)
              </span>
              <span
                v-if="mod.requires_byoc && mod.secret_preview"
                class="orion-tabular text-[11px] font-medium text-[#374151]"
              >
                Vault: {{ mod.secret_preview }}
              </span>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3">
            <button
              v-if="mod.requires_byoc"
              type="button"
              class="orion-touch-target rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] px-3.5 py-2 text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6]"
              @click="wizardModule = mod"
            >
              {{ mod.wizard_configured ? 'Configure Keys' : 'BYOC Wizard' }}
            </button>

            <button
              type="button"
              :disabled="busyModuleId === mod.module_id"
              class="orion-touch-target ml-auto rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50"
              :class="
                mod.status !== 'DISABLED'
                  ? 'bg-[#059669] text-white hover:bg-[#047857]'
                  : 'bg-[#4338CA] text-white hover:bg-[#3730A3]'
              "
              @click="handleToggle(mod)"
            >
              <template v-if="busyModuleId === mod.module_id">Updating...</template>
              <template v-else-if="mod.status !== 'DISABLED'">Active (Disable)</template>
              <template v-else-if="trialMode && mod.monthly_price_pkr > 0">Start 14-Day Trial</template>
              <template v-else>Activate</template>
            </button>
          </div>
        </article>
      </div>
    </div>

    <!-- Dependency Auto-Bundle Modal -->
    <div
      v-if="depModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/50 p-4"
    >
      <div class="orion-card w-full max-w-md space-y-4 p-6">
        <div class="space-y-1">
          <p class="text-xs font-semibold text-[#4338CA]">Dependency Auto-Bundle</p>
          <h3 class="text-lg font-bold text-[#111827]">Complete Required Dependencies</h3>
          <p class="text-sm text-[#374151]">
            Activating <strong>{{ depModal.target.name }}</strong> requires the companion module(s) below.
          </p>
        </div>

        <div v-if="depModal.missingHard.length > 0" class="rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-xs text-[#111827]">
          <p class="font-semibold">Required companion plugin(s):</p>
          <p class="orion-tabular mt-1 font-bold text-[#4338CA]">{{ depModal.missingHard.join(', ') }}</p>
        </div>

        <div
          v-for="grp in depModal.missingGroups"
          :key="grp.group"
          class="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-xs"
        >
          <p class="font-semibold text-[#111827]">{{ grp.prompt }}</p>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="opt in grp.options"
              :key="opt"
              class="orion-touch-target flex cursor-pointer items-center gap-2 rounded-md border bg-white px-3 py-2 font-semibold"
              :class="
                depModal.selectedGroupChoices[grp.group] === opt
                  ? 'border-[#4338CA] text-[#4338CA]'
                  : 'border-[#E5E7EB] text-[#374151]'
              "
            >
              <input
                v-model="depModal.selectedGroupChoices[grp.group]"
                type="radio"
                :name="`grp-${grp.group}`"
                :value="opt"
                class="accent-[#4338CA]"
              />
              <span class="orion-tabular">{{ opt }}</span>
            </label>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            class="orion-touch-target rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-semibold text-[#374151] hover:bg-[#F8F9FB]"
            @click="depModal = null"
          >
            Cancel
          </button>
          <button
            type="button"
            class="orion-touch-target rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white hover:bg-[#047857]"
            @click="confirmBundleActivation"
          >
            Activate Combined Bundle
          </button>
        </div>
      </div>
    </div>

    <!-- 3-Step Guided BYOC Plugin Wizard Slide-Over -->
    <ByocPluginWizardDrawer
      v-if="wizardModule"
      :module-item="wizardModule"
      @close="wizardModule = null"
      @activated="(ids) => { wizardModule = null; emit('updated', ids); }"
    />
  </section>
</template>
