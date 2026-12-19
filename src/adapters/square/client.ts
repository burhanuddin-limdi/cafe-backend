import { env } from '../../config/env';
import { AppError } from '../../lib/errors';
import { getSquareBaseUrl, getSquareCredentials, type SquareCredentials } from './auth';

export interface SquareRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
}

export async function squareRequest<T>(
  storeId: string,
  path: string,
  options: SquareRequestOptions = {}
): Promise<{ data: T; creds: SquareCredentials }> {
  const creds = await getSquareCredentials(storeId);
  const url = `${getSquareBaseUrl()}${path}`;

  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${creds.accessToken}`,
      'Content-Type': 'application/json',
      'Square-Version': env.SQUARE_API_VERSION,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new AppError(
      res.status >= 500 ? 502 : res.status,
      'SQUARE_API_ERROR',
      `Square API request failed: ${options.method ?? 'GET'} ${path}`,
      text
    );
  }

  const data = (await res.json()) as T;
  return { data, creds };
}
