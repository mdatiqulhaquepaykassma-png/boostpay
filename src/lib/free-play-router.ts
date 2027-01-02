import { Router } from 'express';
import type { RequestHandler, Response } from 'express';
import { FreePlayEngineError, freePlayGameCatalog } from './free-play-engine';
import type { FreePlaySessionService } from './free-play-persistence';

function errorResponse(res: Response, error: unknown, fallback: string) {
  const status = error instanceof FreePlayEngineError
    ? error.statusCode
    : Number.isInteger((error as any)?.statusCode) ? Number((error as any).statusCode) : 400;
  const message = error instanceof Error ? error.message : fallback;
  res.status(status).json({ error: message || fallback });
}

export function createFreePlayRouter(deps: {
  requireUser: RequestHandler;
  rateLimit: (maxPerMinute: number) => RequestHandler;
  sessions: FreePlaySessionService;
}) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

  router.get('/catalog', deps.rateLimit(120), deps.requireUser, (_req, res) => {
    res.json({ success: true, games: freePlayGameCatalog(), realMoneyEnabled: false });
  });

  router.post('/sessions', deps.rateLimit(20), deps.requireUser, async (req, res) => {
    try {
      const session = await deps.sessions.create(String((req as any).authUserId || ''), String(req.body?.gameName || ''));
      res.status(201).json({ success: true, session, realMoneyEnabled: false });
    } catch (error) { errorResponse(res, error, 'Could not start Free Play.'); }
  });

  router.get('/sessions/:sessionId', deps.rateLimit(120), deps.requireUser, async (req, res) => {
    try {
      const session = await deps.sessions.get(String((req as any).authUserId || ''), String(req.params.sessionId || ''));
      res.json({ success: true, session, realMoneyEnabled: false });
    } catch (error) { errorResponse(res, error, 'Could not load Free Play session.'); }
  });

  router.post('/sessions/:sessionId/actions', deps.rateLimit(120), deps.requireUser, async (req, res) => {
    try {
      const session = await deps.sessions.act(String((req as any).authUserId || ''), String(req.params.sessionId || ''), req.body || {});
      res.json({ success: true, session, realMoneyEnabled: false });
    } catch (error) { errorResponse(res, error, 'Game action could not be completed.'); }
  });

  router.delete('/sessions/:sessionId', deps.rateLimit(60), deps.requireUser, async (req, res) => {
    try {
      await deps.sessions.close(String((req as any).authUserId || ''), String(req.params.sessionId || ''));
      res.json({ success: true });
    } catch (error) { errorResponse(res, error, 'Could not close Free Play session.'); }
  });

  return router;
}
