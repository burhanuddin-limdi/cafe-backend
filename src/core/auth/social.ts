import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../../config/env';
import { AppError } from '../../lib/errors';

const appleJwks = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const firebaseJwks = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export interface VerifiedFirebasePhoneProfile {
  subject: string;
  phoneNumber: string;
  email?: string;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebasePhoneProfile> {
  if (!env.FIREBASE_PROJECT_ID) {
    throw new AppError(
      500,
      'FIREBASE_NOT_CONFIGURED',
      'FIREBASE_PROJECT_ID is not configured on the backend.'
    );
  }

  try {
    const { payload } = await jwtVerify(idToken, firebaseJwks, {
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
    });

    if (!payload.sub) {
      throw new Error('Missing sub claim');
    }
    const phoneNumber = typeof payload.phone_number === 'string' ? payload.phone_number : '';
    if (!phoneNumber) {
      throw new Error('Firebase token does not contain a verified phone_number');
    }

    return {
      subject: payload.sub,
      phoneNumber,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined,
    };
  } catch (err) {
    throw new AppError(
      401,
      'INVALID_FIREBASE_TOKEN',
      'Firebase ID token verification failed.',
      (err as Error).message
    );
  }
}

export interface VerifiedSocialProfile {
  provider: 'apple' | 'google';
  subject: string;
  email?: string;
  firstName?: string;
  lastName?: string;
}

export async function verifyAppleIdToken(idToken: string): Promise<VerifiedSocialProfile> {
  try {
    const audience = env.APPLE_CLIENT_ID || undefined;
    const { payload } = await jwtVerify(idToken, appleJwks, {
      issuer: 'https://appleid.apple.com',
      ...(audience ? { audience } : {}),
    });

    if (!payload.sub) {
      throw new Error('Missing sub claim');
    }

    return {
      provider: 'apple',
      subject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined,
    };
  } catch (err) {
    throw new AppError(401, 'INVALID_APPLE_TOKEN', 'Apple Sign-In token verification failed.', (err as Error).message);
  }
}

export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedSocialProfile> {
  try {
    const audiences = env.GOOGLE_CLIENT_IDS
      ? env.GOOGLE_CLIENT_IDS.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    const { payload } = await jwtVerify(idToken, googleJwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      ...(audiences && audiences.length > 0 ? { audience: audiences } : {}),
    });

    if (!payload.sub) {
      throw new Error('Missing sub claim');
    }

    return {
      provider: 'google',
      subject: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined,
      firstName: typeof payload.given_name === 'string' ? payload.given_name : undefined,
      lastName: typeof payload.family_name === 'string' ? payload.family_name : undefined,
    };
  } catch (err) {
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Google Sign-In token verification failed.', (err as Error).message);
  }
}
