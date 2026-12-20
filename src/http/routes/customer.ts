import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { providers } from '../../config/providers';
import { prisma } from '../../db/prisma';
import { AppError, asyncHandler } from '../../lib/errors';
import {
  type AuthenticatedCustomerRequest,
  requireCustomerAuth,
} from '../middleware/requireCustomerAuth';

export const customerRouter = Router();

/**
 * GET /api/v1/menu
 * Reads menu from whichever CatalogProvider is configured ('square' or 'mock').
 */
customerRouter.get(
  '/menu',
  asyncHandler(async (_req, res) => {
    const items = await providers.catalog.getMenu(env.STORE_ID);
    res.json({
      provider: providers.catalog.name,
      items: items.filter((item) => item.available && item.inStock),
    });
  })
);

const quoteSchema = z.object({
  dropoff: z.object({
    streetAddress: z.array(z.string().min(1)).min(1),
    city: z.string().min(1).default('Liverpool'),
    postcode: z.string().min(3),
    country: z.string().length(2).default('GB'),
  }),
});

/**
 * POST /api/v1/delivery/quote
 */
customerRouter.post(
  '/delivery/quote',
  asyncHandler(async (req, res) => {
    const parsed = quoteSchema.parse(req.body);
    const quote = await providers.delivery.getQuote({
      pickup: {
        streetAddress: ['15 Cleveland Square'],
        city: 'Liverpool',
        postcode: 'L1 5BE',
        country: 'GB',
      },
      dropoff: parsed.dropoff,
    });
    res.json(quote);
  })
);

// ---------------------------------------------------------------------------
// Authenticated Customer Profile & UK GDPR Endpoints
// ---------------------------------------------------------------------------
customerRouter.get(
  '/me',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { externalRefs: true },
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');

    res.json({
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      phone: user.phone,
      authProvider: user.authProvider,
      savedAddresses: user.savedAddresses,
      marketingConsent: user.marketingConsent,
      externalRefs: user.externalRefs,
      createdAt: user.createdAt,
    });
  })
);

const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1).max(60).optional(),
  lastName: z.string().trim().min(1).max(60).optional(),
  email: z.string().email().optional(),
  savedAddresses: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        streetAddress: z.array(z.string().min(1)).min(1),
        city: z.string().min(1),
        postcode: z.string().min(3),
        notes: z.string().max(200).optional(),
      })
    )
    .optional(),
  pushTokens: z.array(z.string().min(1)).optional(),
  marketingConsent: z.boolean().optional(),
});

customerRouter.patch(
  '/me',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;
    const data = updateProfileSchema.parse(req.body);

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.firstName !== undefined ? { firstName: data.firstName } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName } : {}),
        ...(data.email !== undefined ? { email: data.email.toLowerCase() } : {}),
        ...(data.savedAddresses !== undefined
          ? { savedAddresses: data.savedAddresses as Prisma.InputJsonValue }
          : {}),
        ...(data.pushTokens !== undefined
          ? { pushTokens: data.pushTokens as Prisma.InputJsonValue }
          : {}),
        ...(data.marketingConsent !== undefined ? { marketingConsent: data.marketingConsent } : {}),
      },
    });

    res.json({
      id: updated.id,
      firstName: updated.firstName,
      lastName: updated.lastName,
      email: updated.email,
      phone: updated.phone,
      savedAddresses: updated.savedAddresses,
      marketingConsent: updated.marketingConsent,
    });
  })
);

/**
 * GET /api/v1/me/export (UK GDPR data export)
 */
customerRouter.get(
  '/me/export',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        orders: { include: { items: true } },
        walletLedger: true,
        stampLedger: true,
      },
    });
    res.json({ exportedAt: new Date().toISOString(), data: user });
  })
);

/**
 * DELETE /api/v1/me (UK GDPR + App Store account deletion)
 * Anonymizes PII and revokes tokens while preserving append-only financial ledgers.
 */
customerRouter.delete(
  '/me',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;

    await prisma.$transaction([
      prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.userExternalRef.deleteMany({ where: { userId } }),
      prisma.user.update({
        where: { id: userId },
        data: {
          firstName: 'Deleted',
          lastName: 'User',
          email: null,
          phone: null,
          authSubject: null,
          savedAddresses: [],
          pushTokens: [],
          marketingConsent: false,
          deletedAt: new Date(),
        },
      }),
    ]);

    res.json({ deleted: true });
  })
);

// Placeholders ready for next business logic phase
customerRouter.post(
  '/orders',
  requireCustomerAuth,
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: create order in DB + POS provider' });
  })
);

customerRouter.post(
  '/orders/:id/pay',
  requireCustomerAuth,
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: charge via PaymentProvider or internal wallet ledger, award stamps',
      orderId: req.params.id,
    });
  })
);

customerRouter.get(
  '/me/club',
  requireCustomerAuth,
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: return wallet balance, recent ledger, stamps & tiers' });
  })
);

customerRouter.post(
  '/wallet/topup',
  requireCustomerAuth,
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: charge top-up via PaymentProvider + append bonus credit' });
  })
);

customerRouter.post(
  '/rewards/claim',
  requireCustomerAuth,
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: validate stamp tier & attach free item to cart/order' });
  })
);
