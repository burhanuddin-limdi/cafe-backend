import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { Router } from 'express';
import { verifySquareWebhookSignature } from '../../adapters/square';
import { env } from '../../config/env';
import { providers } from '../../config/providers';
import { prisma } from '../../db/prisma';
import { AppError, asyncHandler } from '../../lib/errors';

export const webhooksRouter = Router();

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

async function recordWebhookEvent(
  provider: string,
  externalEventId: string,
  eventType: string,
  payload: unknown
): Promise<boolean> {
  const result = await prisma.webhookEvent.createMany({
    data: [
      {
        provider,
        externalEventId,
        eventType,
        payload: payload as Prisma.InputJsonValue,
        status: 'received',
      },
    ],
    skipDuplicates: true,
  });
  return result.count > 0;
}

/**
 * POST /api/v1/webhooks/square
 * Receives Square order, payment, refund, inventory, and catalog webhooks.
 */
webhooksRouter.post(
  '/square',
  asyncHandler(async (req: RawBodyRequest, res) => {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));

    if (env.SQUARE_WEBHOOK_SIGNATURE_KEY) {
      const signature = req.header('x-square-hmacsha256-signature');
      if (!verifySquareWebhookSignature(signature, rawBody)) {
        throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid Square webhook signature.');
      }
    }

    const payload = (req.body ?? {}) as Record<string, unknown>;
    const eventId = String(payload.event_id ?? crypto.randomUUID());
    const eventType = String(payload.type ?? 'square.unknown');

    const isNew = await recordWebhookEvent('square', eventId, eventType, payload);
    if (!isNew) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    // TODO: Dispatch eventType to domain handlers (order.updated, payment.updated,
    // inventory.count.updated, catalog.version.updated) and mark status='processed'.
    res.status(200).json({ received: true, eventId, eventType });
  })
);

/**
 * POST /api/v1/webhooks/uber
 * Receives Uber Direct delivery status webhooks (x-uber-signature verified).
 */
webhooksRouter.post(
  '/uber',
  asyncHandler(async (req: RawBodyRequest, res) => {
    const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const parsed = providers.delivery.verifyAndParseWebhook(req.headers, rawBody);

    if (!parsed) {
      throw new AppError(401, 'INVALID_SIGNATURE', 'Invalid Uber Direct webhook signature.');
    }

    const isNew = await recordWebhookEvent(
      parsed.provider,
      parsed.externalEventId,
      parsed.eventType,
      parsed.payload
    );

    if (!isNew) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    // TODO: Update deliveries.status, courier info, ETA, timestamps & emit real-time update.
    res.status(200).json({ received: true, eventId: parsed.externalEventId, eventType: parsed.eventType });
  })
);
