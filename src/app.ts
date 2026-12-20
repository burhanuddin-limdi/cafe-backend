import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { env } from './config/env';
import { AppError } from './lib/errors';
import { authRouter } from './http/routes/auth';
import { customerRouter } from './http/routes/customer';
import { healthRouter } from './http/routes/health';
import { integrationsRouter } from './http/routes/integrations';
import { ownerRouter } from './http/routes/owner';
import { webhooksRouter } from './http/routes/webhooks';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );

  // Capture raw body so Square & Uber webhook HMAC signatures can be verified exactly
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
        req.rawBody = Buffer.from(buf);
      },
    })
  );

  app.use('/api/v1/health', healthRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/webhooks', webhooksRouter);
  app.use('/api/v1', customerRouter);
  app.use('/api/v1/owner', ownerRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: { code: err.code, message: err.message, details: err.details },
      });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'Invalid request payload', details: err.flatten() },
      });
      return;
    }
    console.error('[http] Unhandled error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' },
    });
  });

  return app;
}
