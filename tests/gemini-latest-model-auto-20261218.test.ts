import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeGeminiModelChoice, pickLatestGeminiModel, rankGeminiModels } from '../server/services/gemini-tenant.ts';

test('auto selects latest stable flash from Google model list', () => {
  const ids = [
    'models/gemini-2.5-flash',
    'models/gemini-3.8-flash',
    'models/gemini-3.8-pro-preview',
    'models/gemini-3.5-flash-lite',
    'models/gemini-3.8-flash-tts',
    'models/gemini-embedding-001',
    'models/gemini-3.8-flash-001',
  ];
  assert.equal(pickLatestGeminiModel(ids), 'gemini-3.8-flash');
  assert.equal(rankGeminiModels(ids).includes('gemini-3.8-flash-tts'), false);
});

test('legacy hardcoded models migrate to auto, manual newer choice preserved', () => {
  assert.equal(normalizeGeminiModelChoice('gemini-2.5-flash'), 'auto');
  assert.equal(normalizeGeminiModelChoice('gemini-2.0-flash'), 'auto');
  assert.equal(normalizeGeminiModelChoice(''), 'auto');
  assert.equal(normalizeGeminiModelChoice('gemini-3.8-pro'), 'gemini-3.8-pro');
  assert.equal(normalizeGeminiModelChoice('not a model'), 'auto');
});

test('model list is fetched from Google API, not hardcoded in UI', () => {
  const svc = fs.readFileSync(new URL('../server/services/gemini-tenant.ts', import.meta.url), 'utf8');
  assert.match(svc, /generativelanguage\.googleapis\.com\/v1beta\/models/);
  assert.match(svc, /generateContent/);
  const ui = fs.readFileSync(new URL('../src/components/AiBusinessIntelligenceHub.tsx', import.meta.url), 'utf8');
  assert.match(ui, /Auto — latest available/);
  assert.doesNotMatch(ui, /gemini-2\.5-flash/);
});
