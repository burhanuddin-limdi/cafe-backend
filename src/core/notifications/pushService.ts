import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';

let initialized = false;
let messagingEnabled = false;

function ensureFirebaseAdmin(): boolean {
  if (initialized) return messagingEnabled;
  initialized = true;

  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    console.warn('[push] FIREBASE_SERVICE_ACCOUNT_JSON not set; push notifications will log only.');
    messagingEnabled = false;
    return false;
  }

  try {
    const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount;
    if (getApps().length === 0) {
      initializeApp({
        credential: cert(serviceAccount),
      });
    }
    messagingEnabled = true;
  } catch (err) {
    console.error('[push] Failed to initialize firebase-admin:', (err as Error).message);
    messagingEnabled = false;
  }

  return messagingEnabled;
}

export interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

/**
 * Sends a push notification to all registered FCM tokens for a customer
 * and automatically prunes invalid/unregistered tokens.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { pushTokens: true, deletedAt: true },
  });

  if (!user || user.deletedAt) return;
  const tokens = Array.isArray(user.pushTokens)
    ? user.pushTokens.filter((t): t is string => typeof t === 'string' && t.length > 0)
    : [];

  if (tokens.length === 0) return;

  if (!ensureFirebaseAdmin()) {
    console.log(`[push:dev] user=${userId} tokens=${tokens.length} title="${payload.title}"`);
    return;
  }

  const response = await getMessaging().sendEachForMulticast({
    tokens,
    notification: {
      title: payload.title,
      body: payload.body,
    },
    data: payload.data,
    apns: {
      payload: {
        aps: { sound: 'default' },
      },
    },
    android: {
      priority: 'high',
      notification: { sound: 'default' },
    },
  });

  const invalidTokens: string[] = [];
  response.responses.forEach((res, idx) => {
    if (!res.success) {
      const code = res.error?.code;
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      ) {
        invalidTokens.push(tokens[idx]);
      }
    }
  });

  if (invalidTokens.length > 0) {
    const remaining = tokens.filter((t) => !invalidTokens.includes(t));
    await prisma.user.update({
      where: { id: userId },
      data: { pushTokens: remaining },
    });
  }
}
