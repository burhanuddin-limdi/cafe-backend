import crypto from 'crypto';
import { SignJWT, jwtVerify } from 'jose';
import { env } from '../../config/env';

const secretKey = new TextEncoder().encode(env.JWT_SECRET);

export interface CustomerJwtPayload {
  sub: string;
  role: 'customer';
}

export async function signCustomerAccessToken(userId: string): Promise<{
  accessToken: string;
  expiresInSeconds: number;
}> {
  const expiresInSeconds = env.JWT_ACCESS_TTL_MINUTES * 60;
  const accessToken = await new SignJWT({ role: 'customer' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TTL_MINUTES}m`)
    .sign(secretKey);

  return { accessToken, expiresInSeconds };
}

export async function verifyCustomerAccessToken(token: string): Promise<CustomerJwtPayload> {
  const { payload } = await jwtVerify(token, secretKey, {
    algorithms: ['HS256'],
  });

  if (!payload.sub || payload.role !== 'customer') {
    throw new Error('Invalid token claims');
  }

  return {
    sub: payload.sub,
    role: 'customer',
  };
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(40).toString('base64url');
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}
