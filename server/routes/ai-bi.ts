import express, { type Request, type Response } from 'express';
import type { RequestHandler } from 'express';
import { getRequestScope } from '../context.ts';
import { computeBiInsights } from '../services/ai-bi-engine.ts';
import { askGeminiAboutTenant, buildTenantDigest, localAnswerFromDigest } from '../services/ai-ask-all.ts';
import { requireRoles, type AuthedRequest } from '../../src/middleware/auth.ts';
import { geminiSettingsView, removeGeminiSettings, resolveGeminiCreds, saveGeminiSettings, testGeminiKey } from '../services/gemini-tenant.ts';

export function createAiBiRouter(deps: { financeReadRoles: RequestHandler }) {
  const router = express.Router();

  router.get('/insights', deps.financeReadRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const targetPct = Number(req.query.targetFoodCostPct);
    const report = computeBiInsights(
      scope.db,
      Number.isFinite(targetPct) && targetPct >= 10 && targetPct <= 80 ? targetPct : 35
    );
    res.json({ ok: true, report });
  });

  // Ask anything: answered from the WHOLE tenant database. With a Gemini key
  // (tenant's own, else platform) Gemini answers strictly from a sanitized
  // whole-database digest; without a key the same digest search answers
  // locally with real records. No pre-selected intents.
  router.post('/ask', deps.financeReadRoles, async (req: Request, res: Response) => {
    const scope = getRequestScope();
    const question = String(req.body?.question || '').trim();
    if (!question) {
      res.status(400).json({ error: 'EMPTY_QUESTION', message: 'Please enter a business question.' });
      return;
    }
    const creds = await resolveGeminiCreds(scope.tenantId).catch(() => null);
    if (creds) {
      const { json } = buildTenantDigest(scope.db, question);
      const answer = await askGeminiAboutTenant(creds, question, json);
      if (answer) {
        res.json({
          ok: true, question, intent: 'GEMINI_DATABASE_ANSWER', source: 'GEMINI',
          model: creds.model, answer, highlights: [],
        });
        return;
      }
    }
    res.json({ ok: true, question, ...localAnswerFromDigest(scope.db, question) });
  });

  const adminOnly = requireRoles('OWNER', 'MANAGER', 'PLATFORM_ADMIN');
  router.get('/gemini-settings', adminOnly, async (_req: AuthedRequest, res: Response) => {
    res.json({ ok: true, settings: await geminiSettingsView(getRequestScope().tenantId) });
  });
  router.post('/gemini-settings', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const key = String(req.body?.key || '');
    const settings = await saveGeminiSettings(scope.tenantId, key, String(req.body?.model || ''), req.body?.enabled !== false);
    scope.db.auditLogs.unshift({ id: `aud-gemini-${Date.now()}`, timestamp: new Date().toISOString(), actor: scope.user?.name || 'Owner', role: scope.user?.role || 'OWNER', action: 'GEMINI_API_SETTINGS_UPDATED', detail: `Tenant Gemini API key ${settings.configured ? 'saved in encrypted vault' : 'cleared'} (model ${settings.model}).`, severity: 'INFO' });
    res.json({ ok: true, settings });
  });
  router.delete('/gemini-settings', adminOnly, async (_req: AuthedRequest, res: Response) => {
    res.json({ ok: true, settings: await removeGeminiSettings(getRequestScope().tenantId) });
  });
  router.post('/gemini-settings/test', adminOnly, async (req: AuthedRequest, res: Response) => {
    const scope = getRequestScope();
    const typed = String(req.body?.key || '').trim();
    const creds = typed ? { apiKey: typed, model: String(req.body?.model || 'auto') } : await resolveGeminiCreds(scope.tenantId);
    if (!creds) { res.status(400).json({ ok: false, message: 'No Gemini API key saved yet. Paste your key first.' }); return; }
    const result = await testGeminiKey(creds.apiKey, creds.model || 'auto');
    res.status(result.ok ? 200 : 400).json(result);
  });
  return router;
}
