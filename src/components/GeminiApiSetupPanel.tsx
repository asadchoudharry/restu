import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Sparkles, Trash2 } from 'lucide-react';

interface GeminiConfig {
  configured: boolean;
  apiKeyPreview: string | null;
  model: string;
  models: string[];
  enabled: boolean;
  status: string;
  source: 'TENANT' | 'PLATFORM' | 'NONE';
  lastError: string | null;
  lastTestedAt: string | null;
  vaultPersistentKeyConfigured: boolean;
}

export function GeminiApiSetupPanel({
  apiFetch,
  onNotify,
}: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify?: (msg: string) => void;
}) {
  const [config, setConfig] = useState<GeminiConfig | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('gemini-4-hydrogen');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState<'load' | 'save' | 'test' | 'clear' | null>('load');
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const load = useCallback(async () => {
    setBusy('load');
    try {
      const res = await apiFetch('/api/v1/integrations/gemini/config');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.config) throw new Error(data.message || 'Could not load Gemini settings.');
      setConfig(data.config);
      setModel(data.config.model);
      setEnabled(data.config.enabled || !data.config.configured);
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Could not load Gemini settings.' });
    } finally {
      setBusy(null);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (clearApiKey = false) => {
    setBusy(clearApiKey ? 'clear' : 'save');
    setMessage(null);
    try {
      const res = await apiFetch('/api/v1/integrations/gemini/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: clearApiKey ? undefined : apiKey.trim() || undefined,
          clearApiKey,
          model,
          enabled: clearApiKey ? false : enabled,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.config) throw new Error(data.message || 'Could not save Gemini settings.');
      setConfig(data.config);
      setApiKey('');
      setEnabled(data.config.enabled);
      const text = clearApiKey
        ? 'Gemini API key removed. AI features now show a configure message until a new key is saved.'
        : 'Gemini AI settings saved. Your key is encrypted and only a masked preview is shown.';
      setMessage({ kind: 'ok', text });
      onNotify?.(text);
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Could not save Gemini settings.' });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    setMessage(null);
    try {
      const res = await apiFetch('/api/v1/integrations/gemini/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: apiKey.trim() || undefined, model }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.message || 'Gemini connection test failed.');
      setMessage({ kind: 'ok', text: data.message || 'Gemini connection verified.' });
      await load();
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Gemini connection test failed.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-2xl border border-[#101820]/15 bg-white p-5 shadow-sm" aria-label="Gemini AI settings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700">
            <Sparkles className="h-4 w-4" /> Gemini AI
          </p>
          <h3 className="mt-1 text-lg font-bold text-slate-900">Gemini API Key (Your Own Key)</h3>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">
            Add your Google Gemini key here for WhatsApp order parsing, kitchen prep forecast and menu-engineering advice.
            The key is stored encrypted for this restaurant only and is never shown again after saving.
          </p>
        </div>
        <span
          className={`rounded-full px-3 py-1 text-[11px] font-bold ${
            config?.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
          }`}
        >
          {busy === 'load' ? 'Loading…' : config?.enabled ? 'Enabled' : config?.configured ? 'Saved, disabled' : 'Not configured'}
        </span>
      </div>

      {config && (
        <div className="mt-4 flex flex-wrap gap-2 text-[11px] font-semibold text-slate-600">
          <span className="rounded-lg bg-slate-50 px-2.5 py-1.5">
            Saved key: {config.apiKeyPreview || 'none'}
          </span>
          <span className="rounded-lg bg-slate-50 px-2.5 py-1.5">
            Source: {config.source === 'TENANT' ? 'This restaurant' : config.source === 'PLATFORM' ? 'Platform fallback' : 'None'}
          </span>
          <span className="rounded-lg bg-slate-50 px-2.5 py-1.5">Model: {config.model}</span>
          {config.lastTestedAt && (
            <span className="rounded-lg bg-slate-50 px-2.5 py-1.5">
              Last test: {new Date(config.lastTestedAt).toLocaleString()}
            </span>
          )}
        </div>
      )}
      {config && !config.vaultPersistentKeyConfigured && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
          Server vault key is not persistent yet. Ask the platform admin to set the BYOC encryption key before relying on saved keys across restarts.
        </p>
      )}
      {config?.lastError && (
        <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{config.lastError}</p>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_220px_auto] md:items-end">
        <label className="block">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Gemini API Key {config?.configured ? '(leave blank to keep saved key)' : ''}
          </span>
          <span className="relative mt-1 block">
            <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={config?.apiKeyPreview || 'Paste Gemini API key'}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2 pl-10 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500"
            />
          </span>
        </label>
        <label className="block">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Model</span>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900"
          >
            {(config?.models || ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite']).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-50 px-3 text-sm font-semibold text-slate-700">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
          Enable Gemini AI
        </label>
      </div>

      {message && (
        <p
          role={message.kind === 'err' ? 'alert' : 'status'}
          className={`mt-4 flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs font-medium ${
            message.kind === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'
          }`}
        >
          {message.kind === 'ok' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{message.text}</span>
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void save(false)}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#101820] px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
        >
          {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}
          Save Gemini Settings
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void test()}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 disabled:opacity-60"
        >
          {busy === 'test' && <Loader2 className="h-4 w-4 animate-spin" />}
          Test Connection
        </button>
        {config?.configured && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void save(true)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-bold text-rose-700 disabled:opacity-60"
          >
            <Trash2 className="h-4 w-4" />
            Remove Key
          </button>
        )}
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[42px] items-center rounded-xl px-3 py-2 text-sm font-semibold text-emerald-700 hover:underline"
        >
          Get a key from Google AI Studio
        </a>
      </div>
    </section>
  );
}
