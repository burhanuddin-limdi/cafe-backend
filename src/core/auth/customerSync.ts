import crypto from 'crypto';
import { squareRequest } from '../../adapters/square/client';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';

/**
 * Ensures the customer has a linked external POS Customer ID (e.g. Square Customer ID)
 * stored in `user_external_refs`. Best-effort so auth never fails if POS is temporarily unreachable.
 */
export async function ensurePosCustomerLinked(userId: string): Promise<string | null> {
  const provider = env.POS_PROVIDER;

  const existing = await prisma.userExternalRef.findUnique({
    where: { userId_provider: { userId, provider } },
  });
  if (existing) return existing.externalId;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return null;

  if (provider === 'mock') {
    const mockId = `mock-cust-${userId.slice(0, 8)}`;
    await prisma.userExternalRef.create({
      data: { userId, provider: 'mock', externalId: mockId },
    });
    return mockId;
  }

  if (provider === 'square') {
    try {
      // 1. Search by email or phone first to avoid duplicate Square customers
      const queryFilter: Record<string, unknown> = {};
      if (user.email) queryFilter.email_address = { exact: user.email };
      else if (user.phone) queryFilter.phone_number = { exact: user.phone };

      let squareCustomerId: string | undefined;

      if (Object.keys(queryFilter).length > 0) {
        const searchRes = await squareRequest<{ customers?: { id: string }[] }>(
          env.STORE_ID,
          '/v2/customers/search',
          {
            method: 'POST',
            body: { query: { filter: queryFilter }, limit: 1 },
          }
        );
        squareCustomerId = searchRes.data.customers?.[0]?.id;
      }

      // 2. Create in Square if not found
      if (!squareCustomerId) {
        const createRes = await squareRequest<{ customer?: { id: string } }>(
          env.STORE_ID,
          '/v2/customers',
          {
            method: 'POST',
            body: {
              idempotency_key: crypto.randomUUID(),
              reference_id: user.id,
              given_name: user.firstName ?? undefined,
              family_name: user.lastName ?? undefined,
              email_address: user.email ?? undefined,
              phone_number: user.phone ?? undefined,
            },
          }
        );
        squareCustomerId = createRes.data.customer?.id;
      }

      if (squareCustomerId) {
        await prisma.userExternalRef.upsert({
          where: { userId_provider: { userId, provider: 'square' } },
          update: { externalId: squareCustomerId },
          create: { userId, provider: 'square', externalId: squareCustomerId },
        });
        return squareCustomerId;
      }
    } catch (err) {
      console.warn('[auth:customerSync] Square customer sync skipped:', (err as Error).message);
    }
  }

  return null;
}
