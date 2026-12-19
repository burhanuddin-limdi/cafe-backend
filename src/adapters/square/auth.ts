import crypto from 'crypto';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import { AppError } from '../../lib/errors';

export function getSquareBaseUrl(): string {
  return env.SQUARE_ENVIRONMENT === 'production'
    ? 'https://connect.squareup.com'
    : 'https://connect.squareupsandbox.com';
}

export interface SquareCredentials {
  accessToken: string;
  applicationId: string;
  locationId: string;
  authMode: 'pat' | 'oauth';
  merchantId?: string;
}

interface SquareTokenResponse {
  access_token: string;
  token_type: string;
  expires_at?: string;
  merchant_id?: string;
  refresh_token?: string;
}

/**
 * Resolves Square credentials using whichever mode is active in SQUARE_AUTH_MODE:
 * - 'pat': uses SQUARE_ACCESS_TOKEN, SQUARE_APPLICATION_ID, SQUARE_LOCATION_ID directly
 * - 'oauth': loads encrypted tokens from integration_credentials via Prisma and auto-refreshes before expiry
 */
export async function getSquareCredentials(storeId: string): Promise<SquareCredentials> {
  if (env.SQUARE_AUTH_MODE === 'pat') {
    if (!env.SQUARE_ACCESS_TOKEN) {
      throw new AppError(
        500,
        'SQUARE_NOT_CONFIGURED',
        'SQUARE_AUTH_MODE is "pat" but SQUARE_ACCESS_TOKEN is not set.'
      );
    }
    return {
      accessToken: env.SQUARE_ACCESS_TOKEN,
      applicationId: env.SQUARE_APPLICATION_ID,
      locationId: env.SQUARE_LOCATION_ID,
      authMode: 'pat',
    };
  }

  const row = await prisma.integrationCredential.findUnique({
    where: {
      storeId_provider: { storeId, provider: 'square' },
    },
  });

  if (!row || row.authMode !== 'oauth' || !row.accessTokenEnc) {
    throw new AppError(
      401,
      'SQUARE_OAUTH_REQUIRED',
      'Square OAuth is enabled, but this store is not connected yet. Visit /api/v1/integrations/square/connect.'
    );
  }

  const expiresSoon =
    row.tokenExpiresAt && row.tokenExpiresAt.getTime() - Date.now() < 24 * 60 * 60 * 1000;

  let accessToken = decryptSecret(row.accessTokenEnc);
  if (expiresSoon && row.refreshTokenEnc) {
    const refreshed = await refreshSquareOAuthToken(storeId, decryptSecret(row.refreshTokenEnc));
    accessToken = refreshed.access_token;
  }

  return {
    accessToken,
    applicationId: env.SQUARE_OAUTH_CLIENT_ID || env.SQUARE_APPLICATION_ID,
    locationId: row.locationId || env.SQUARE_LOCATION_ID,
    authMode: 'oauth',
    merchantId: row.merchantId ?? undefined,
  };
}

/**
 * Generates a Square OAuth authorize URL and persists the CSRF state in PostgreSQL.
 */
export async function buildSquareAuthorizeUrl(
  storeId: string,
  redirectAfter?: string
): Promise<{ url: string; state: string }> {
  const clientId = env.SQUARE_OAUTH_CLIENT_ID || env.SQUARE_APPLICATION_ID;
  if (!clientId) {
    throw new AppError(
      500,
      'SQUARE_OAUTH_NOT_CONFIGURED',
      'Set SQUARE_OAUTH_CLIENT_ID (or SQUARE_APPLICATION_ID) to start Square OAuth.'
    );
  }

  const state = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.oAuthState.create({
    data: {
      state,
      storeId,
      provider: 'square',
      redirectAfter: redirectAfter ?? null,
      expiresAt,
    },
  });

  const scopes = env.SQUARE_OAUTH_SCOPES.trim().split(/\s+/).join('+');
  const sessionParam = env.SQUARE_ENVIRONMENT === 'production' ? 'false' : 'true';

  const url =
    `${getSquareBaseUrl()}/oauth2/authorize` +
    `?client_id=${encodeURIComponent(clientId)}` +
    `&scope=${scopes}` +
    `&session=${sessionParam}` +
    `&state=${encodeURIComponent(state)}` +
    `&redirect_uri=${encodeURIComponent(env.SQUARE_OAUTH_REDIRECT_URI)}`;

  return { url, state };
}

/**
 * Handles the Square OAuth callback: verifies state, exchanges code for tokens,
 * fetches primary location if not configured, and stores encrypted tokens in DB.
 */
export async function handleSquareOAuthCallback(code: string, state: string): Promise<{
  storeId: string;
  merchantId?: string;
  locationId?: string;
  redirectAfter?: string | null;
}> {
  const stateRow = await prisma.oAuthState.findFirst({
    where: { state, provider: 'square' },
  });

  if (stateRow) {
    await prisma.oAuthState.delete({ where: { state } });
  }

  if (!stateRow || stateRow.expiresAt.getTime() < Date.now()) {
    throw new AppError(400, 'INVALID_OAUTH_STATE', 'OAuth state is invalid or expired.');
  }

  const clientId = env.SQUARE_OAUTH_CLIENT_ID || env.SQUARE_APPLICATION_ID;
  const clientSecret = env.SQUARE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new AppError(
      500,
      'SQUARE_OAUTH_NOT_CONFIGURED',
      'SQUARE_OAUTH_CLIENT_ID and SQUARE_OAUTH_CLIENT_SECRET must be set.'
    );
  }

  const tokenRes = await fetch(`${getSquareBaseUrl()}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Square-Version': env.SQUARE_API_VERSION,
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: env.SQUARE_OAUTH_REDIRECT_URI,
    }),
  });

  if (!tokenRes.ok) {
    const body = await tokenRes.text();
    throw new AppError(502, 'SQUARE_TOKEN_EXCHANGE_FAILED', 'Square token exchange failed.', body);
  }

  const tokenData = (await tokenRes.json()) as SquareTokenResponse;
  let locationId = env.SQUARE_LOCATION_ID || null;

  if (!locationId) {
    const locRes = await fetch(`${getSquareBaseUrl()}/v2/locations`, {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        'Square-Version': env.SQUARE_API_VERSION,
      },
    });
    if (locRes.ok) {
      const locData = (await locRes.json()) as {
        locations?: { id: string; status?: string }[];
      };
      const active =
        locData.locations?.find((l) => l.status === 'ACTIVE') ?? locData.locations?.[0];
      if (active) locationId = active.id;
    }
  }

  const accessTokenEnc = encryptSecret(tokenData.access_token);
  const refreshTokenEnc = tokenData.refresh_token ? encryptSecret(tokenData.refresh_token) : null;
  const tokenExpiresAt = tokenData.expires_at ? new Date(tokenData.expires_at) : null;

  await prisma.integrationCredential.upsert({
    where: {
      storeId_provider: { storeId: stateRow.storeId, provider: 'square' },
    },
    update: {
      authMode: 'oauth',
      merchantId: tokenData.merchant_id ?? null,
      locationId,
      accessTokenEnc,
      refreshTokenEnc,
      tokenExpiresAt,
      scopes: env.SQUARE_OAUTH_SCOPES,
    },
    create: {
      storeId: stateRow.storeId,
      provider: 'square',
      authMode: 'oauth',
      merchantId: tokenData.merchant_id ?? null,
      locationId,
      accessTokenEnc,
      refreshTokenEnc,
      tokenExpiresAt,
      scopes: env.SQUARE_OAUTH_SCOPES,
    },
  });

  return {
    storeId: stateRow.storeId,
    merchantId: tokenData.merchant_id,
    locationId: locationId ?? undefined,
    redirectAfter: stateRow.redirectAfter,
  };
}

async function refreshSquareOAuthToken(
  storeId: string,
  refreshToken: string
): Promise<SquareTokenResponse> {
  const clientId = env.SQUARE_OAUTH_CLIENT_ID || env.SQUARE_APPLICATION_ID;
  const clientSecret = env.SQUARE_OAUTH_CLIENT_SECRET;

  const res = await fetch(`${getSquareBaseUrl()}/oauth2/token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Square-Version': env.SQUARE_API_VERSION,
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new AppError(502, 'SQUARE_TOKEN_REFRESH_FAILED', 'Failed to refresh Square OAuth token.', body);
  }

  const data = (await res.json()) as SquareTokenResponse;

  await prisma.integrationCredential.update({
    where: {
      storeId_provider: { storeId, provider: 'square' },
    },
    data: {
      accessTokenEnc: encryptSecret(data.access_token),
      ...(data.refresh_token ? { refreshTokenEnc: encryptSecret(data.refresh_token) } : {}),
      tokenExpiresAt: data.expires_at ? new Date(data.expires_at) : null,
    },
  });

  return data;
}

export async function getSquareConnectionStatus(storeId: string): Promise<{
  authMode: 'pat' | 'oauth';
  environment: 'sandbox' | 'production';
  connected: boolean;
  locationId?: string;
  merchantId?: string;
  expiresAt?: string | null;
}> {
  if (env.SQUARE_AUTH_MODE === 'pat') {
    return {
      authMode: 'pat',
      environment: env.SQUARE_ENVIRONMENT,
      connected: Boolean(env.SQUARE_ACCESS_TOKEN),
      locationId: env.SQUARE_LOCATION_ID || undefined,
    };
  }

  const row = await prisma.integrationCredential.findUnique({
    where: {
      storeId_provider: { storeId, provider: 'square' },
    },
  });

  return {
    authMode: 'oauth',
    environment: env.SQUARE_ENVIRONMENT,
    connected: Boolean(row?.authMode === 'oauth' && row?.accessTokenEnc),
    locationId: row?.locationId ?? undefined,
    merchantId: row?.merchantId ?? undefined,
    expiresAt: row?.tokenExpiresAt ? row.tokenExpiresAt.toISOString() : null,
  };
}

export async function disconnectSquareOAuth(storeId: string): Promise<void> {
  const existing = await prisma.integrationCredential.findUnique({
    where: {
      storeId_provider: { storeId, provider: 'square' },
    },
  });

  if (!existing || existing.authMode !== 'oauth') return;

  await prisma.integrationCredential.delete({
    where: {
      storeId_provider: { storeId, provider: 'square' },
    },
  });

  if (existing.accessTokenEnc && env.SQUARE_OAUTH_CLIENT_SECRET) {
    const clientId = env.SQUARE_OAUTH_CLIENT_ID || env.SQUARE_APPLICATION_ID;
    const accessToken = decryptSecret(existing.accessTokenEnc);
    await fetch(`${getSquareBaseUrl()}/oauth2/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Client ${env.SQUARE_OAUTH_CLIENT_SECRET}`,
        'Square-Version': env.SQUARE_API_VERSION,
      },
      body: JSON.stringify({
        client_id: clientId,
        access_token: accessToken,
      }),
    }).catch(() => undefined);
  }
}
