import express, { type Request, type Response } from 'express';
import type { RequestHandler } from 'express';
import { getRequestScope } from '../context.ts';
import { answerBiQuestion, computeBiInsights } from '../services/ai-bi-engine.ts';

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

  router.post('/ask', deps.financeReadRoles, (req: Request, res: Response) => {
    const scope = getRequestScope();
    const question = String(req.body?.question || '').trim();
    if (!question) {
      res.status(400).json({ error: 'EMPTY_QUESTION', message: 'Please enter a business question.' });
      return;
    }
    const result = answerBiQuestion(scope.db, question);
    res.json({ ok: true, question, ...result });
  });

  return router;
}
