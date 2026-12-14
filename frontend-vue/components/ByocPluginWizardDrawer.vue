<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ModuleItem } from './OperqonAppStore.vue';

const props = defineProps<{
  moduleItem: ModuleItem;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'activated', activeModules: string[]): void;
}>();

const step = ref<1 | 2 | 3>(1);
const merchantId = ref('');
const endpointMode = ref<'CLOUD' | 'LOCAL_POS'>('CLOUD');
const endpointUrl = ref('');
const secretKey = ref('');
const testing = ref(false);
const saving = ref(false);
const testResult = ref<{ ok: boolean; detail: string; testedAt?: string } | null>(null);
const errorMessage = ref<string | null>(null);

const portalHint = computed(() => {
  const id = props.moduleItem.module_id;
  if (id === 'P-01' || id === 'P-02' || id === 'P-03') {
    return {
      portal: 'Provincial / Federal Fiscal POS Portal',
      endpointDefault: 'http://localhost:8524/api/imstransaction',
      protocol: 'Dual-Tax JSON + Fiscal Bearer Token',
    };
  }
  if (id === 'P-07') {
    return {
      portal: 'Meta WhatsApp Cloud / Sendqon Business Console',
      endpointDefault: 'https://graph.facebook.com/v21.0/{phone_number_id}/messages',
      protocol: 'TLS 1.3 + Permanent System User Bearer Token',
    };
  }
  return {
    portal: `${props.moduleItem.short_name} Merchant Developer Portal`,
    endpointDefault: `https://api.rektrs.pk/ipn/${id.toLowerCase()}`,
    protocol: 'TLS 1.3 + HMAC-SHA256 Webhook Verification',
  };
});

async function runConnectionTest() {
  testing.value = true;
  errorMessage.value = null;
  testResult.value = null;
  try {
    const res = await fetch('/api/v1/modules/wizard/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        module_id: props.moduleItem.module_id,
        merchant_id: merchantId.value.trim(),
        endpoint_mode: endpointMode.value,
        endpoint_url: endpointUrl.value.trim() || portalHint.value.endpointDefault,
        secret_key: secretKey.value.trim(),
      }),
    });
    const data = await res.json();
    testResult.value = {
      ok: Boolean(res.ok && data.ok),
      detail: data.detail || (res.ok ? 'Handshake succeeded.' : 'Connection test failed.'),
      testedAt: data.tested_at,
    };
  } catch {
    testResult.value = { ok: false, detail: 'Network error while testing endpoint.' };
  } finally {
    testing.value = false;
  }
}

async function activateLive() {
  saving.value = true;
  errorMessage.value = null;
  try {
    const res = await fetch('/api/v1/modules/wizard/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        module_id: props.moduleItem.module_id,
        merchant_id: merchantId.value.trim(),
        endpoint_mode: endpointMode.value,
        endpoint_url: endpointUrl.value.trim() || portalHint.value.endpointDefault,
        secret_key: secretKey.value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      errorMessage.value = data.message || 'Failed to save encrypted plugin credentials.';
      return;
    }
    emit('activated', data.active_modules || []);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex justify-end bg-[#111827]/50">
    <aside
      aria-label="3-Step Guided BYOC Plugin Wizard"
      class="flex h-full w-full max-w-md flex-col justify-between border-l border-[#E5E7EB] bg-white p-6"
    >
      <div class="space-y-5 overflow-y-auto">
        <!-- Drawer Header -->
        <div class="flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-4">
          <div>
            <p class="text-xs font-semibold text-[#4338CA]">Guided BYOC Plugin Wizard</p>
            <h2 class="text-lg font-bold text-[#111827]">{{ moduleItem.name }}</h2>
          </div>
          <button
            type="button"
            aria-label="Close wizard"
            class="orion-touch-target flex items-center justify-center rounded-lg border border-[#E5E7EB] text-[#374151] hover:bg-[#F8F9FB]"
            @click="emit('close')"
          >
            ✕
          </button>
        </div>

        <!-- 3-Step Indicator -->
        <ol class="grid grid-cols-3 gap-2 text-center text-xs font-semibold">
          <li
            class="rounded-md py-2"
            :class="step === 1 ? 'bg-[#4338CA] text-white' : step > 1 ? 'orion-badge-success' : 'bg-[#F3F4F6] text-[#6B7280]'"
          >
            1. Portal Guide
          </li>
          <li
            class="rounded-md py-2"
            :class="step === 2 ? 'bg-[#4338CA] text-white' : step > 2 ? 'orion-badge-success' : 'bg-[#F3F4F6] text-[#6B7280]'"
          >
            2. Keys &amp; Test
          </li>
          <li
            class="rounded-md py-2"
            :class="step === 3 ? 'bg-[#059669] text-white' : 'bg-[#F3F4F6] text-[#6B7280]'"
          >
            3. Activate Live
          </li>
        </ol>

        <!-- Step 1: Portal Guide -->
        <div v-if="step === 1" class="space-y-4 text-sm text-[#374151]">
          <p class="font-semibold text-[#111827]">Step 1: Retrieve Merchant Credentials</p>
          <p>
            Open your <strong>{{ portalHint.portal }}</strong> and copy your Merchant / POS ID and live API secret key. Secrets are encrypted per tenant using AES-256-GCM before storage.
          </p>
          <div class="orion-tabular space-y-1 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-3 text-xs text-[#111827]">
            <div>Endpoint: {{ portalHint.endpointDefault }}</div>
            <div>Security: {{ portalHint.protocol }}</div>
          </div>
          <button
            type="button"
            class="orion-touch-target-lg w-full rounded-lg bg-[#4338CA] px-4 py-3 text-sm font-semibold text-white hover:bg-[#3730A3]"
            @click="step = 2"
          >
            Continue to Step 2: Paste Keys
          </button>
        </div>

        <!-- Step 2: Paste Encrypted Keys & Test Connection -->
        <div v-else-if="step === 2" class="space-y-4">
          <div class="space-y-1">
            <label class="block text-xs font-semibold text-[#111827]">Merchant / POS ID</label>
            <input
              v-model="merchantId"
              type="text"
              placeholder="e.g. PK-LHR-88412"
              class="orion-touch-target w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] focus:border-[#4338CA] focus:outline-none"
            />
          </div>

          <div class="space-y-1">
            <label class="block text-xs font-semibold text-[#111827]">Endpoint Mode</label>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="orion-touch-target rounded-lg border text-xs font-semibold"
                :class="endpointMode === 'CLOUD' ? 'border-[#4338CA] bg-[#EEF2FF] text-[#4338CA]' : 'border-[#E5E7EB] text-[#374151]'"
                @click="endpointMode = 'CLOUD'"
              >
                Cloud HTTPS
              </button>
              <button
                type="button"
                class="orion-touch-target rounded-lg border text-xs font-semibold"
                :class="endpointMode === 'LOCAL_POS' ? 'border-[#4338CA] bg-[#EEF2FF] text-[#4338CA]' : 'border-[#E5E7EB] text-[#374151]'"
                @click="endpointMode = 'LOCAL_POS'"
              >
                Local POS IMS
              </button>
            </div>
          </div>

          <div class="space-y-1">
            <label class="block text-xs font-semibold text-[#111827]">Live Endpoint URL</label>
            <input
              v-model="endpointUrl"
              type="url"
              :placeholder="portalHint.endpointDefault"
              class="orion-touch-target orion-tabular w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#111827] focus:border-[#4338CA] focus:outline-none"
            />
          </div>

          <div class="space-y-1">
            <label class="block text-xs font-semibold text-[#111827]">API Secret / Webhook Key (AES-256-GCM Encrypted)</label>
            <input
              v-model="secretKey"
              type="password"
              autocomplete="off"
              placeholder="Paste live bearer token or webhook secret"
              class="orion-touch-target orion-tabular w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#111827] focus:border-[#4338CA] focus:outline-none"
            />
          </div>

          <div
            v-if="testResult"
            :class="testResult.ok ? 'orion-badge-success' : 'orion-badge-danger'"
            class="flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs font-semibold"
          >
            <span aria-hidden="true">{{ testResult.ok ? '✓' : '!' }}</span>
            <span>{{ testResult.detail }}</span>
          </div>

          <div class="flex items-center gap-2 pt-2">
            <button
              type="button"
              :disabled="testing || !merchantId.trim() || !secretKey.trim()"
              class="orion-touch-target flex-1 rounded-lg border border-[#4338CA] bg-[#EEF2FF] px-3 py-2.5 text-xs font-semibold text-[#4338CA] disabled:opacity-50"
              @click="runConnectionTest"
            >
              {{ testing ? 'Testing...' : 'Test Connection' }}
            </button>
            <button
              type="button"
              :disabled="!merchantId.trim() || !secretKey.trim()"
              class="orion-touch-target flex-1 rounded-lg bg-[#4338CA] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3730A3] disabled:opacity-50"
              @click="step = 3"
            >
              Next: Review &amp; Activate
            </button>
          </div>
        </div>

        <!-- Step 3: Activate Live -->
        <div v-else class="space-y-4 text-sm text-[#374151]">
          <p class="font-semibold text-[#111827]">Step 3: Confirm &amp; Activate Live Plugin</p>
          <dl class="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-4 text-xs">
            <div class="flex justify-between">
              <dt class="text-[#6B7280]">Plugin</dt>
              <dd class="orion-tabular font-semibold text-[#111827]">{{ moduleItem.module_id }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-[#6B7280]">Merchant ID</dt>
              <dd class="orion-tabular font-semibold text-[#111827]">{{ merchantId }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-[#6B7280]">Mode</dt>
              <dd class="font-semibold text-[#111827]">{{ endpointMode }}</dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-[#6B7280]">Vault Storage</dt>
              <dd class="font-semibold text-[#059669]">AES-256-GCM Ciphertext</dd>
            </div>
          </dl>

          <div v-if="errorMessage" role="alert" class="orion-badge-danger rounded-lg px-3 py-2 text-xs font-semibold">
            ! {{ errorMessage }}
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="orion-touch-target rounded-lg border border-[#E5E7EB] px-4 py-2.5 text-xs font-semibold text-[#374151]"
              @click="step = 2"
            >
              Back
            </button>
            <button
              type="button"
              :disabled="saving"
              class="orion-touch-target-lg flex-1 rounded-lg bg-[#059669] px-4 py-3 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50"
              @click="activateLive"
            >
              {{ saving ? 'Encrypting & Activating...' : 'Activate Live' }}
            </button>
          </div>
        </div>
      </div>

      <footer class="border-t border-[#E5E7EB] pt-3 text-[11px] text-[#6B7280]">
        Credentials remain strictly tenant-scoped under PostgreSQL 16 RLS and are never returned in plaintext.
      </footer>
    </aside>
  </div>
</template>
