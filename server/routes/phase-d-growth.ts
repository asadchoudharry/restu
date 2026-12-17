import express, { type Request, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  addRosterShiftWithConflictCheck,
  assignAbVariantForSession,
  closeSafetyBreach,
  computeAbExperimentStats,
  computeLaborPercentageStrip,
  computeMapsRouteEstimate,
  createAbExperimentV2,
  createAndPayImmutablePayRun,
  editPayRunGuard,
  evaluateUpsellPrompts,
  generateIbftSalaryCsv,
  getHeldCoursesWarningForOrder,
  getPhaseDState,
  getTvPlayerPayload,
  logSafetyBreach,
  overrideCourseJob,
  pairTvScreen,
  recordAbPaidOrder,
  recordUpsellResponse,
  registerMediaAsset,
  scaleRecipeCard,
  scheduleZeroClickCourseFiring,
  upsertStructuredRecipeCard,
  upsertUpsellRuleV2,
} from '../services/phase-d-growth.ts';

function getTenantId(): string {
  return getRequestScope()?.tenantId || 'default-tenant';
}

function getActor(req: Request): string {
  const u = (req as Request & { user?: { name?: string; email?: string; id?: string } }).user;
  return u?.name || u?.email || u?.id || 'manager';
}

export function createPhaseDGrowthRouter() {
  const router = express.Router();

  // D1: Upsell v2
  router.get('/upsell/rules', (_req: Request, res: Response) => {
    res.json({ rules: getPhaseDState(getTenantId()).upsellRules });
  });
  router.post('/upsell/rules', (req: Request, res: Response) => {
    res.status(201).json({ rule: upsertUpsellRuleV2(getTenantId(), req.body) });
  });
  router.post('/upsell/evaluate', (req: Request, res: Response) => {
    res.json(evaluateUpsellPrompts(getTenantId(), req.body));
  });
  router.post('/upsell/respond', (req: Request, res: Response) => {
    try {
      res.json({ rule: recordUpsellResponse(getTenantId(), req.body) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Rule not found' });
    }
  });

  // D2: Menu A/B Testing v2
  router.get('/ab/experiments', (_req: Request, res: Response) => {
    const exps = getPhaseDState(getTenantId()).abExperiments;
    res.json({ experiments: exps.map((e) => ({ ...e, stats: computeAbExperimentStats(e) })) });
  });
  router.post('/ab/experiments', (req: Request, res: Response) => {
    try {
      res.status(201).json({ experiment: createAbExperimentV2(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'A/B create failed' });
    }
  });
  router.post('/ab/experiments/:id/assign', (req: Request, res: Response) => {
    res.json(assignAbVariantForSession(getTenantId(), req.params.id, String(req.body?.sessionId || 'anon')));
  });
  router.post('/ab/experiments/:id/paid-order', (req: Request, res: Response) => {
    try {
      res.json(recordAbPaidOrder(getTenantId(), req.params.id, req.body.variant, Number(req.body.billedRevenuePaisa || 0)));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Order record failed' });
    }
  });

  // D3: 9-Section Recipe Cards
  router.get('/recipes', (_req: Request, res: Response) => {
    res.json({ recipeCards: getPhaseDState(getTenantId()).recipeCards });
  });
  router.post('/recipes', (req: Request, res: Response) => {
    try {
      res.status(201).json({ recipeCard: upsertStructuredRecipeCard(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Recipe save failed' });
    }
  });
  router.post('/recipes/:id/scale', (req: Request, res: Response) => {
    const card = getPhaseDState(getTenantId()).recipeCards.find((c) => c.id === req.params.id);
    if (!card) {
      res.status(404).json({ error: 'Recipe card not found' });
      return;
    }
    res.json(scaleRecipeCard(card, Number(req.body?.targetPortions || card.yieldPortions)));
  });

  // D5: HR Roster, Labor %, Immutable Pay Run & IBFT CSV
  router.post('/hr/roster', (req: Request, res: Response) => {
    res.status(201).json(addRosterShiftWithConflictCheck(getTenantId(), req.body));
  });
  router.get('/hr/labor-pct', (req: Request, res: Response) => {
    res.json(
      computeLaborPercentageStrip(
        getTenantId(),
        String(req.query.branchId || 'ALL'),
        Number(req.query.actualSalesPaisa || 0)
      )
    );
  });
  router.post('/hr/payruns', (req: Request, res: Response) => {
    try {
      res.status(201).json({ payRun: createAndPayImmutablePayRun(getTenantId(), { ...req.body, actor: getActor(req) }) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Pay run failed' });
    }
  });
  router.patch('/hr/payruns/:id', (req: Request, res: Response) => {
    try {
      res.json({ payRun: editPayRunGuard(getTenantId(), req.params.id) });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Pay run locked' });
    }
  });
  router.get('/hr/payruns/:id/ibft-csv', (req: Request, res: Response) => {
    const run = getPhaseDState(getTenantId()).payRuns.find((r) => r.id === req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Pay run not found' });
      return;
    }
    res.json(generateIbftSalaryCsv(run));
  });

  // D6: Safety Breaches
  router.post('/safety/breaches', (req: Request, res: Response) => {
    res.status(201).json({ breach: logSafetyBreach(getTenantId(), req.body) });
  });
  router.post('/safety/breaches/:id/verify-close', (req: Request, res: Response) => {
    try {
      res.json({ breach: closeSafetyBreach(getTenantId(), req.params.id, req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot close breach' });
    }
  });

  // D7: Live Maps Proxy
  router.post('/maps/route', (req: Request, res: Response) => {
    try {
      res.json(computeMapsRouteEstimate(getTenantId(), req.body.origin, req.body.destination));
    } catch (err) {
      res.status(429).json({ error: err instanceof Error ? err.message : 'Maps proxy error' });
    }
  });

  // D8: Digital TV Menu & Media Library
  router.post('/tv/media', (req: Request, res: Response) => {
    try {
      res.status(201).json({ asset: registerMediaAsset(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Media validation failed' });
    }
  });
  router.post('/tv/screens/pair', (req: Request, res: Response) => {
    res.status(201).json({ screen: pairTvScreen(getTenantId(), req.body) });
  });
  router.post('/tv/player/:pairingCode', (req: Request, res: Response) => {
    try {
      res.json(getTvPlayerPayload(getTenantId(), req.params.pairingCode, req.body?.catalogItems || []));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Screen not found' });
    }
  });

  // D9: Course Firing Zero-Click Auto Pacing
  router.post('/course-firing/schedule', (req: Request, res: Response) => {
    res.status(201).json(scheduleZeroClickCourseFiring(getTenantId(), { ...req.body, actor: getActor(req) }));
  });
  router.post('/course-firing/jobs/:id/override', (req: Request, res: Response) => {
    try {
      res.json({ job: overrideCourseJob(getTenantId(), req.params.id, req.body.action, getActor(req)) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Course job not found' });
    }
  });
  router.get('/course-firing/orders/:orderId/held-warning', (req: Request, res: Response) => {
    res.json(getHeldCoursesWarningForOrder(getTenantId(), req.params.orderId));
  });

  return router;
}
