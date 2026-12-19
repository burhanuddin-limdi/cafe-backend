import { Router } from 'express';
import {
  buildSquareAuthorizeUrl,
  disconnectSquareOAuth,
  getSquareConnectionStatus,
  handleSquareOAuthCallback,
} from '../../adapters/square/auth';
import { env } from '../../config/env';
import { AppError, asyncHandler } from '../../lib/errors';

export const integrationsRouter = Router();

/**
 * GET /api/v1/integrations/square/status
 * Shows active auth mode ('pat' or 'oauth'), environment, and connection status.
 */
integrationsRouter.get(
  '/square/status',
  asyncHandler(async (req, res) => {
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : env.STORE_ID;
    const status = await getSquareConnectionStatus(storeId);
    res.json(status);
  })
);

/**
 * GET /api/v1/integrations/square/connect
 * Redirects the café owner to Square's OAuth authorization screen.
 * Pass ?mode=json to receive the URL as JSON instead of a 302 redirect.
 */
integrationsRouter.get(
  '/square/connect',
  asyncHandler(async (req, res) => {
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : env.STORE_ID;
    const redirectAfter =
      typeof req.query.redirectAfter === 'string' ? req.query.redirectAfter : undefined;

    const { url, state } = await buildSquareAuthorizeUrl(storeId, redirectAfter);

    if (req.query.mode === 'json') {
      res.json({
        authorizeUrl: url,
        state,
        activeAuthMode: env.SQUARE_AUTH_MODE,
        note: 'Set SQUARE_AUTH_MODE=oauth in .env to use stored OAuth tokens.',
      });
      return;
    }

    res.redirect(302, url);
  })
);

/**
 * GET /api/v1/integrations/square/callback
 * OAuth redirect URI target configured in the Square Developer Console.
 * Exchanges ?code=...&state=... for encrypted access & refresh tokens in PostgreSQL.
 */
integrationsRouter.get(
  '/square/callback',
  asyncHandler(async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const error = typeof req.query.error === 'string' ? req.query.error : '';

    if (error) {
      throw new AppError(400, 'SQUARE_OAUTH_DENIED', `Square OAuth denied: ${error}`);
    }
    if (!code || !state) {
      throw new AppError(400, 'MISSING_OAUTH_PARAMS', 'Both code and state query params are required.');
    }

    const result = await handleSquareOAuthCallback(code, state);

    if (result.redirectAfter) {
      const target = new URL(result.redirectAfter);
      target.searchParams.set('square', 'connected');
      res.redirect(302, target.toString());
      return;
    }

    res.json({
      connected: true,
      storeId: result.storeId,
      merchantId: result.merchantId,
      locationId: result.locationId,
      message: 'Square OAuth connected and tokens stored encrypted.',
    });
  })
);

/**
 * POST /api/v1/integrations/square/disconnect
 * Revokes and removes stored Square OAuth tokens for the store.
 */
integrationsRouter.post(
  '/square/disconnect',
  asyncHandler(async (req, res) => {
    const storeId =
      typeof req.body?.storeId === 'string' ? req.body.storeId : env.STORE_ID;
    await disconnectSquareOAuth(storeId);
    res.json({ disconnected: true, storeId });
  })
);
