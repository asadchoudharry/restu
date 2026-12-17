import express, { type Request, type Response } from 'express';
import { getRequestScope } from '../context.ts';
import {
  approveAndPublishGoogleReviewReply,
  buildPairingUpsellProposals,
  computeDemandForecast,
  connectGoogleBusinessLocation,
  disconnectGoogleBusinessLocation,
  generateReviewDraftReply,
  getPhaseEState,
  ingestSyncedGoogleReviews,
  optimizeMultiDropRoute,
} from '../services/phase-e-intelligence.ts';

function getTenantId(): string {
  return getRequestScope()?.tenantId || 'default-tenant';
}

function getActor(req: Request): string {
  const u = (req as Request & { user?: { name?: string; email?: string; id?: string } }).user;
  return u?.name || u?.email || u?.id || 'manager';
}

export function createPhaseEIntelligenceRouter() {
  const router = express.Router();

  // E1: Real-history demand forecast
  router.post('/forecast', (req: Request, res: Response) => {
    res.json(computeDemandForecast(req.body?.history || [], req.body?.targetDates || []));
  });

  // E1: Pairing/attach matrix -> owner-approvable upsell proposals
  router.get('/pairing-proposals', (req: Request, res: Response) => {
    const minCount = Number(req.query.minCoOccurrences || 2);
    res.json({ proposals: buildPairingUpsellProposals(getTenantId(), minCount) });
  });

  // E1: Multi-drop route optimization
  router.post('/route-optimize', (req: Request, res: Response) => {
    res.json(optimizeMultiDropRoute(req.body.depot, req.body.stops || []));
  });

  // E1: AI draft reply (EN / UR — human approve only)
  router.post('/reviews/draft-reply', (req: Request, res: Response) => {
    res.json(generateReviewDraftReply(req.body));
  });

  // E2: Google Business Profile connections (never exposes encryptedRefreshToken)
  router.get('/gbp/connections', (_req: Request, res: Response) => {
    const conns = getPhaseEState(getTenantId()).gbpConnections.map(({ encryptedRefreshToken: _s, ...safe }) => safe);
    res.json({ connections: conns });
  });

  router.post('/gbp/connect', (req: Request, res: Response) => {
    try {
      res.status(201).json({ connection: connectGoogleBusinessLocation(getTenantId(), req.body) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GBP connect failed' });
    }
  });

  router.post('/gbp/disconnect/:branchId', (req: Request, res: Response) => {
    try {
      res.json(disconnectGoogleBusinessLocation(getTenantId(), req.params.branchId));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'GBP connection not found' });
    }
  });

  router.post('/gbp/sync/:branchId', (req: Request, res: Response) => {
    try {
      res.json(ingestSyncedGoogleReviews(getTenantId(), req.params.branchId, req.body?.reviews || []));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GBP sync failed' });
    }
  });

  router.post('/gbp/reviews/:reviewId/reply', (req: Request, res: Response) => {
    try {
      res.json({
        review: approveAndPublishGoogleReviewReply(getTenantId(), req.params.reviewId, {
          replyText: String(req.body?.replyText || ''),
          approvedByManagerId: req.body?.approvedByManagerId || getActor(req),
          providerPublished: Boolean(req.body?.providerPublished),
          providerError: req.body?.providerError,
        }),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GBP reply failed' });
    }
  });

  return router;
}
