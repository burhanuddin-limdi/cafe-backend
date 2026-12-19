import { Router } from 'express';
import { getActiveProviderSummary } from '../../config/providers';
import { checkDbConnection } from '../../db/prisma';
import { asyncHandler } from '../../lib/errors';

export const healthRouter = Router();

healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const dbOk = await checkDbConnection();
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      database: dbOk ? 'connected' : 'disconnected',
      providers: getActiveProviderSummary(),
    });
  })
);
