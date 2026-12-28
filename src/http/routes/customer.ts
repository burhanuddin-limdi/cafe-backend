import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { providers } from '../../config/providers';
import {
  getCustomerClubSummary,
  getRewardOptions,
  topUpCustomerWallet,
} from '../../core/club/clubService';
import { getCustomerCategories, getCustomerMenu } from '../../core/menu/menuService';
import {
  buildOrderTimeline,
  createCustomerOrder,
  payCustomerOrder,
} from '../../core/orders/orderService';
import { prisma } from '../../db/prisma';
import { AppError, asyncHandler } from '../../lib/errors';
import type { OrderStatus } from '../../ports/types';
import {
  type AuthenticatedCustomerRequest,
  requireCustomerAuth,
} from '../middleware/requireCustomerAuth';

export const customerRouter = Router();

// ---------------------------------------------------------------------------
// Public Store, Menu & Table QR Endpoints (for browsing before sign-in)
// ---------------------------------------------------------------------------

/**
 * GET /api/v1/store
 * Store info, pause status, featured bundle, and category counts for Home & Visit Us.
 */
customerRouter.get(
  '/store',
  asyncHandler(async (_req, res) => {
    const [store, menu] = await Promise.all([
      prisma.store.findUnique({ where: { id: env.STORE_ID } }),
      getCustomerMenu(env.STORE_ID),
    ]);

    if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Store not found.');

    const isPaused =
      !store.acceptingOrders || (store.pausedUntil !== null && store.pausedUntil.getTime() > Date.now());

    res.json({
      id: store.id,
      name: store.name,
      addressLine: store.addressLine,
      postcode: store.postcode,
      phone: store.phone,
      instagram: '@thoughtfully.uk',
      openingHours: 'Mon–Sun 08:00–17:00 (confirm with owner)',
      currency: store.currency,
      acceptingOrders: !isPaused,
      pausedUntil: store.pausedUntil,
      featuredBundle: {
        id: 'morning-bundle',
        title: 'Morning Bundle',
        subtitle: 'Flat White + Butter Croissant',
        priceMinor: 550,
        wasPriceMinor: 620,
      },
      categories: menu.categories,
    });
  })
);

/**
 * GET /api/v1/categories
 * Returns all active categories with images and in-stock item counts.
 */
customerRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const result = await getCustomerCategories(env.STORE_ID);
    res.json(result);
  })
);

/**
 * GET /api/v1/menu?category=Coffee&q=latte
 */
customerRouter.get(
  '/menu',
  asyncHandler(async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const menu = await getCustomerMenu(env.STORE_ID, { category, q });
    res.json(menu);
  })
);

/**
 * GET /api/v1/menu/:itemId
 */
customerRouter.get(
  '/menu/:itemId',
  asyncHandler(async (req, res) => {
    const menu = await getCustomerMenu(env.STORE_ID, { includeOutOfStock: true });
    const item = menu.items.find((m) => m.id === req.params.itemId);
    if (!item) {
      throw new AppError(404, 'MENU_ITEM_NOT_FOUND', 'Menu item not found.');
    }
    res.json(item);
  })
);

/**
 * GET /api/v1/tables/:qrToken
 * Resolves a scanned table QR token to a table number.
 */
customerRouter.get(
  '/tables/:qrToken',
  asyncHandler(async (req, res) => {
    const table = await prisma.cafeTable.findUnique({
      where: { qrToken: String(req.params.qrToken) },
    });
    if (!table || !table.isActive || table.storeId !== env.STORE_ID) {
      throw new AppError(404, 'TABLE_NOT_FOUND', 'Invalid or inactive table QR code.');
    }
    res.json({
      tableNumber: table.tableNumber,
      storeId: table.storeId,
      valid: true,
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
 * POST /api/v1/me/push-token
 * Registers or refreshes an FCM device token for the authenticated customer.
 */
customerRouter.post(
  '/me/push-token',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { pushTokens: true },
    });
    const existing = Array.isArray(user?.pushTokens)
      ? user.pushTokens.filter((t): t is string => typeof t === 'string')
      : [];

    if (!existing.includes(token)) {
      const updated = [...existing, token].slice(-5); // keep up to 5 recent devices
      await prisma.user.update({
        where: { id: userId },
        data: { pushTokens: updated as Prisma.InputJsonValue },
      });
    }

    res.json({ registered: true });
  })
);

/**
 * DELETE /api/v1/me/push-token
 * Removes an FCM device token on logout.
 */
customerRouter.delete(
  '/me/push-token',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const userId = req.customer!.userId;
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { pushTokens: true },
    });
    const existing = Array.isArray(user?.pushTokens)
      ? user.pushTokens.filter((t): t is string => typeof t === 'string')
      : [];

    await prisma.user.update({
      where: { id: userId },
      data: { pushTokens: existing.filter((t) => t !== token) as Prisma.InputJsonValue },
    });

    res.json({ removed: true });
  })
);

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

// ---------------------------------------------------------------------------
// Authenticated The Club (Wallet, Top-ups, Stamps & Rewards)
// ---------------------------------------------------------------------------

/**
 * GET /api/v1/me/club
 */
customerRouter.get(
  '/me/club',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const summary = await getCustomerClubSummary(env.STORE_ID, req.customer!.userId);
    res.json(summary);
  })
);

/**
 * POST /api/v1/wallet/topup
 */
customerRouter.post(
  '/wallet/topup',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const body = z
      .object({
        amountMinor: z.number().int().positive(),
        sourceToken: z.string().min(1),
        idempotencyKey: z.string().min(1).optional(),
      })
      .parse(req.body);

    const result = await topUpCustomerWallet({
      storeId: env.STORE_ID,
      userId: req.customer!.userId,
      amountMinor: body.amountMinor,
      sourceToken: body.sourceToken,
      idempotencyKey: body.idempotencyKey,
    });

    res.status(201).json(result);
  })
);

/**
 * GET /api/v1/rewards/options
 */
customerRouter.get(
  '/rewards/options',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const options = await getRewardOptions(env.STORE_ID, req.customer!.userId);
    res.json(options);
  })
);

/**
 * POST /api/v1/rewards/claim
 * Validates that the customer has enough stamps for the chosen item.
 * Stamps are deducted when the order is paid (per handover spec).
 */
customerRouter.post(
  '/rewards/claim',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const body = z
      .object({
        catalogItemId: z.string().min(1),
      })
      .parse(req.body);

    const options = await getRewardOptions(env.STORE_ID, req.customer!.userId);
    const matchingTier = options.tiers.find((t) =>
      t.eligibleItems.some((item) => item.id === body.catalogItemId)
    );

    if (!matchingTier) {
      throw new AppError(400, 'ITEM_NOT_REWARD_ELIGIBLE', 'Selected item is not in any reward tier.');
    }
    if (!matchingTier.unlocked) {
      throw new AppError(
        400,
        'INSUFFICIENT_STAMPS',
        `Requires ${matchingTier.stampsRequired} stamps (you have ${options.stampsCount}).`
      );
    }

    const item = matchingTier.eligibleItems.find((i) => i.id === body.catalogItemId)!;
    res.json({
      eligible: true,
      cartItem: {
        catalogItemId: item.id,
        name: item.name,
        quantity: 1,
        unitPriceMinor: 0,
        isReward: true,
        rewardTierStamps: matchingTier.stampsRequired,
        label: `Club reward · ${matchingTier.stampsRequired} stamps`,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// Authenticated Orders & Checkout
// ---------------------------------------------------------------------------

const createOrderSchema = z.object({
  fulfillmentType: z.enum(['pickup', 'delivery', 'table']),
  tableNumber: z.string().min(1).optional(),
  deliveryAddress: z
    .object({
      streetAddress: z.array(z.string().min(1)).min(1),
      city: z.string().min(1).default('Liverpool'),
      postcode: z.string().min(3),
      country: z.string().length(2).default('GB'),
      notes: z.string().max(250).optional(),
    })
    .optional(),
  deliveryQuoteId: z.string().optional(),
  deliveryFeeMinor: z.number().int().min(0).optional(),
  notes: z.string().max(300).optional(),
  items: z
    .array(
      z.object({
        catalogItemId: z.string().min(1),
        quantity: z.number().int().min(1).max(50),
        selectedModifierOptionIds: z.array(z.string()).optional(),
        isReward: z.boolean().optional(),
      })
    )
    .min(1),
});

/**
 * POST /api/v1/orders
 */
customerRouter.post(
  '/orders',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const body = createOrderSchema.parse(req.body);
    const order = await createCustomerOrder({
      storeId: env.STORE_ID,
      userId: req.customer!.userId,
      ...body,
    });
    res.status(201).json(order);
  })
);

/**
 * POST /api/v1/orders/:id/pay
 */
customerRouter.post(
  '/orders/:id/pay',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const body = z
      .object({
        paymentMethod: z.enum(['wallet', 'card', 'apple_pay', 'google_pay']),
        sourceToken: z.string().min(1).optional(),
        idempotencyKey: z.string().min(1).optional(),
      })
      .parse(req.body);

    const result = await payCustomerOrder({
      storeId: env.STORE_ID,
      userId: req.customer!.userId,
      orderId: String(req.params.id),
      paymentMethod: body.paymentMethod,
      sourceToken: body.sourceToken,
      idempotencyKey: body.idempotencyKey,
    });

    res.json(result);
  })
);

/**
 * GET /api/v1/orders
 * Customer's order history.
 */
customerRouter.get(
  '/orders',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const orders = await prisma.order.findMany({
      where: { storeId: env.STORE_ID, userId: req.customer!.userId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { items: true, delivery: true },
    });
    res.json({ orders });
  })
);

/**
 * GET /api/v1/orders/:id
 * Single order status + 5-step confirmation/delivery timeline.
 */
customerRouter.get(
  '/orders/:id',
  requireCustomerAuth,
  asyncHandler(async (req: AuthenticatedCustomerRequest, res) => {
    const order = await prisma.order.findFirst({
      where: {
        id: String(req.params.id),
        storeId: env.STORE_ID,
        userId: req.customer!.userId,
      },
      include: { items: true, delivery: true },
    });

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    res.json({
      ...order,
      timeline: buildOrderTimeline(order.status as OrderStatus, order.fulfillmentType),
    });
  })
);
