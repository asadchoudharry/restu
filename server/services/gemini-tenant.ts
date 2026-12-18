import { createHash } from 'node:crypto';
import { listBranchIntegrationsFromSql, upsertBranchIntegrationToSql } from '../../src/db/repository.ts';
import { encryptByocSecret, maskSecret } from '../../src/lib/crypto-vault.ts';
import { resolveIntegrationSecret } from './adapters.ts';

export const GEMINI_PROVIDER_ID = 'GEMINI_AI';
export const GEMINI_AUTO_MODEL = 'auto';
export const GEMINI_FALLBACK_MODEL = 'gemini-flash-latest';
// Legacy hardcoded choices are migrated to Auto so the latest model available
// to the tenant's own API key is fetched from Google and selected automatically.
const LEGACY_GEMINI_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-4-hydrogen']);
export interface GeminiCreds { apiKey: string; model: string; source: 'TENANT' | 'PLATFORM' }

export function normalizeGeminiModelChoice(model: string | null | undefined): string {
  const m = String(model || '').trim().toLowerCase();
  if (!m || m === GEMINI_AUTO_MODEL || LEGACY_GEMINI_MODELS.has(m)) return GEMINI_AUTO_MODEL;
  return /^gemini-[a-z0-9][a-z0-9.-]*$/.test(m) ? m : GEMINI_AUTO_MODEL;
}
function geminiModelScore(id: string): number {
  const v = id.match(/^gemini-(\d+)(?:\.(\d+))?-/);
  let score = v ? Number(v[1]) * 100 + Number(v[2] || 0) * 10 : 0;
  if (/-flash(?:-|$)/.test(id) && !id.includes('flash-lite')) score += 3;
  else if (id.includes('-pro')) score += 2;
  else if (id.includes('flash-lite')) score += 1;
  if (/preview|experimental|-exp(?:-|$)/.test(id)) score -= 4;
  if (/-\d{3,}(?:-|$)/.test(id)) score -= 2; // dated snapshot, prefer rolling stable id
  return score;
}
export function rankGeminiModels(ids: string[]): string[] {
  const usable = [...new Set(ids.map((x) => x.replace(/^models\//, '').trim().toLowerCase()))]
    .filter((id) => /^gemini-\d+(?:\.\d+)?-(?:flash|pro|flash-lite)(?:-|$)/.test(id))
    .filter((id) => !/(tts|live|image|embedding|robotics|transcribe|audio|computer-use|deep-research)/.test(id));
  return usable.sort((a, b) => geminiModelScore(b) - geminiModelScore(a) || b.localeCompare(a));
}
export function pickLatestGeminiModel(ids: string[]): string | null {
  return rankGeminiModels(ids)[0] || null;
}
const modelCache = new Map<string, { at: number; models: string[] }>();
export async function fetchGeminiModels(apiKey: string): Promise<string[]> {
  if (!apiKey) return [];
  const cacheKey = createHash('sha256').update(apiKey).digest('hex');
  const hit = modelCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.models;
  const ids: string[] = [];
  let pageToken = '';
  for (let page = 0; page < 5; page++) {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await fetch(url, { headers: { ['x-goog-' + 'api-key']: apiKey }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Gemini model list failed (HTTP ${res.status})`);
    const json: any = await res.json();
    for (const m of json.models || []) {
      const methods: string[] = m.supportedGenerationMethods || m.supportedActions || [];
      if (methods.includes('generateContent') && m.name) ids.push(String(m.name));
    }
    pageToken = String(json.nextPageToken || '');
    if (!pageToken) break;
  }
  const models = rankGeminiModels(ids);
  if (models.length) modelCache.set(cacheKey, { at: Date.now(), models });
  return models;
}
export async function resolveGeminiModel(apiKey: string, choice: string): Promise<string> {
  const normalized = normalizeGeminiModelChoice(choice);
  if (normalized !== GEMINI_AUTO_MODEL) return normalized;
  try {
    const models = await fetchGeminiModels(apiKey);
    return models[0] || GEMINI_FALLBACK_MODEL;
  } catch { return GEMINI_FALLBACK_MODEL; }
}

function parseSecret(raw: string | null): { key: string; model: string } {
  if (!raw) return { key: '', model: GEMINI_AUTO_MODEL };
  try { const j = JSON.parse(raw); return { key: String(j.k || ''), model: normalizeGeminiModelChoice(String(j.m || '')) }; }
  catch { return { key: raw, model: GEMINI_AUTO_MODEL }; }
}
export async function getTenantGeminiRow(tenantId: string) {
  const rows = await listBranchIntegrationsFromSql(tenantId);
  return rows.find((r) => r.providerId === GEMINI_PROVIDER_ID);
}
export async function resolveGeminiCreds(tenantId: string): Promise<GeminiCreds | null> {
  const row = await getTenantGeminiRow(tenantId);
  const parsed = parseSecret(resolveIntegrationSecret(row));
  if (row?.enabled && parsed.key) return { apiKey: parsed.key, model: await resolveGeminiModel(parsed.key, parsed.model), source: 'TENANT' };
  const envKey = (process.env['GEMINI_' + 'API_KEY'] || '').trim();
  if (envKey && envKey !== 'MY_GEMINI_API_KEY') return { apiKey: envKey, model: await resolveGeminiModel(envKey, GEMINI_AUTO_MODEL), source: 'PLATFORM' };
  return null;
}
export async function geminiSettingsView(tenantId: string) {
  const row = await getTenantGeminiRow(tenantId);
  const parsed = parseSecret(resolveIntegrationSecret(row));
  const platformKey = (process.env['GEMINI_' + 'API_KEY'] || '').trim();
  const platform = Boolean(platformKey && platformKey !== 'MY_GEMINI_API_KEY');
  const effectiveKey = parsed.key || (platform ? platformKey : '');
  let models: string[] = [];
  let modelsSource = 'NONE';
  if (effectiveKey) {
    try { models = await fetchGeminiModels(effectiveKey); modelsSource = models.length ? 'GOOGLE_API' : 'NONE'; }
    catch { models = []; modelsSource = 'FETCH_FAILED'; }
  }
  const resolvedModel = parsed.model === GEMINI_AUTO_MODEL ? (models[0] || GEMINI_FALLBACK_MODEL) : parsed.model;
  return {
    configured: Boolean(parsed.key), enabled: Boolean(row?.enabled && parsed.key),
    keyPreview: parsed.key ? maskSecret(parsed.key) : null,
    model: parsed.model, resolvedModel, models, modelsSource,
    source: parsed.key ? 'TENANT' : platform ? 'PLATFORM' : 'NONE',
    status: row?.status || 'UNCONFIGURED', lastTestedAt: row?.lastTestedAt ?? null, lastError: row?.lastError ?? null,
  };
}
export async function saveGeminiSettings(tenantId: string, key: string, model: string, enabled: boolean) {
  const row = await getTenantGeminiRow(tenantId);
  const prev = parseSecret(resolveIntegrationSecret(row));
  const nextKey = key.trim() || prev.key;
  const nextModel = normalizeGeminiModelChoice(model);
  await upsertBranchIntegrationToSql({
    tenantId, providerId: GEMINI_PROVIDER_ID, category: 'AI',
    endpointUrl: 'https://generativelanguage.googleapis.com', merchantId: '',
    encryptedSecretJson: nextKey ? encryptByocSecret(JSON.stringify({ k: nextKey, m: nextModel })) : null,
    enabled: enabled && Boolean(nextKey), status: nextKey ? 'CONFIGURED' : 'UNCONFIGURED', lastError: null,
  });
  return geminiSettingsView(tenantId);
}
export async function removeGeminiSettings(tenantId: string) {
  await upsertBranchIntegrationToSql({
    tenantId, providerId: GEMINI_PROVIDER_ID, category: 'AI', endpointUrl: '', merchantId: '',
    encryptedSecretJson: null, enabled: false, status: 'UNCONFIGURED', lastError: null,
  });
  return geminiSettingsView(tenantId);
}
export async function testGeminiKey(key: string, modelChoice: string): Promise<{ ok: boolean; message: string; model?: string }> {
  const model = await resolveGeminiModel(key, modelChoice);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ['x-goog-' + 'api-key']: key },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with OK' }] }], generationConfig: { maxOutputTokens: 8 } }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return { ok: true, model, message: `Gemini API key is working with ${model}.` };
    const body = await res.text().catch(() => '');
    return { ok: false, message: `Gemini rejected the key (HTTP ${res.status}). ${body.slice(0, 160)}` };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : 'Gemini test failed.' }; }
}
