import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { providers } from '../../config/providers';
import { prisma } from '../../db/prisma';
import { AppError } from '../../lib/errors';
import type { FulfillmentType, OrderStatus } from '../../ports/types';
import { getClubSettings, getRewardOptions } from '../club/clubService';
import { getCustomerMenu } from '../menu/menuService';

export interface CreateOrderItemInput {
  catalogItemId: string;
  quantity: number;
  selectedModifierOptionIds?: string[];
  isReward?: boolean;
  rewardTierStamps?: number;
}

export interface CreateCustomerOrderInput {
  storeId: string;
  userId: string;
  fulfillmentType: Exclude<FulfillmentType, 'counter'>;
  tableNumber?: string;
  deliveryAddress?: {
    streetAddress: string[];
    city: string;
    postcode: string;
    country: string;
    notes?: string;
  };
  deliveryQuoteId?: string;
  deliveryFeeMinor?: number;
  notes?: string;
  items: CreateOrderItemInput[];
}

function generateOrderNumber(): string {
  const num = 1000 + crypto.randomInt(0, 9000);
  return `TC-${num}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export async function createCustomerOrder(input: CreateCustomerOrderInput) {
  const store = await prisma.store.findUnique({ where: { id: input.storeId } });
  if (!store) {
    throw new AppError(404, 'STORE_NOT_FOUND', 'Store not found.');
  }

  const isPaused =
    !store.acceptingOrders || (store.pausedUntil && store.pausedUntil.getTime() > Date.now());
  if (isPaused) {
    throw new AppError(
      503,
      'STORE_PAUSED',
      'The café is temporarily paused for app orders. Please try again shortly.'
    );
  }

  if (input.fulfillmentType === 'table' && !input.tableNumber) {
    throw new AppError(400, 'TABLE_REQUIRED', 'tableNumber is required for table service orders.');
  }
  if (input.fulfillmentType === 'delivery' && !input.deliveryAddress) {
    throw new AppError(400, 'ADDRESS_REQUIRED', 'deliveryAddress is required for delivery orders.');
  }

  const [menu, rewardOptions] = await Promise.all([
    getCustomerMenu(input.storeId),
    getRewardOptions(input.storeId, input.userId),
  ]);
  const menuById = new Map(menu.items.map((m) => [m.id, m]));

  let subtotalMinor = 0;
  let discountMinor = 0;
  let totalRewardStampsNeeded = 0;

  const preparedItems: {
    catalogItemId: string;
    name: string;
    quantity: number;
    unitPriceMinor: number;
    modifiersJson: { groupName: string; optionName: string; priceDeltaMinor: number }[];
    isReward: boolean;
    rewardTierStamps: number | null;
    lineTotalMinor: number;
  }[] = [];

  for (const reqItem of input.items) {
    const catalogItem = menuById.get(reqItem.catalogItemId);
    if (!catalogItem) {
      throw new AppError(
        400,
        'ITEM_UNAVAILABLE',
        `Menu item "${reqItem.catalogItemId}" is unavailable or out of stock.`
      );
    }

    const selectedMods: { groupName: string; optionName: string; priceDeltaMinor: number }[] = [];
    let modDeltaMinor = 0;

    if (reqItem.selectedModifierOptionIds?.length) {
      for (const optId of reqItem.selectedModifierOptionIds) {
        for (const group of catalogItem.modifiers) {
          const opt = group.options.find((o) => o.id === optId);
          if (opt) {
            selectedMods.push({
              groupName: group.name,
              optionName: opt.name,
              priceDeltaMinor: opt.priceDeltaMinor,
            });
            modDeltaMinor += opt.priceDeltaMinor;
          }
        }
      }
    }

    const unitWithMods = catalogItem.priceMinor + modDeltaMinor;
    const grossLineTotal = unitWithMods * reqItem.quantity;

    if (reqItem.isReward) {
      if (reqItem.quantity !== 1) {
        throw new AppError(400, 'INVALID_REWARD_QTY', 'Reward items must have quantity 1.');
      }
      const tier = rewardOptions.tiers.find((t) =>
        t.eligibleItems.some((e) => e.id === catalogItem.id)
      );
      if (!tier) {
        throw new AppError(400, 'ITEM_NOT_REWARD_ELIGIBLE', `${catalogItem.name} is not eligible for a stamp reward.`);
      }
      totalRewardStampsNeeded += tier.stampsRequired;
      if (rewardOptions.stampsCount < totalRewardStampsNeeded) {
        throw new AppError(400, 'INSUFFICIENT_STAMPS', 'Not enough stamps to claim this reward.');
      }

      discountMinor += grossLineTotal;
      preparedItems.push({
        catalogItemId: catalogItem.id,
        name: catalogItem.name,
        quantity: 1,
        unitPriceMinor: 0,
        modifiersJson: selectedMods,
        isReward: true,
        rewardTierStamps: tier.stampsRequired,
        lineTotalMinor: 0,
      });
    } else {
      subtotalMinor += grossLineTotal;
      preparedItems.push({
        catalogItemId: catalogItem.id,
        name: catalogItem.name,
        quantity: reqItem.quantity,
        unitPriceMinor: unitWithMods,
        modifiersJson: selectedMods,
        isReward: false,
        rewardTierStamps: null,
        lineTotalMinor: grossLineTotal,
      });
    }
  }

  // Delivery fee placeholder (349p default when Uber Direct isn't hooked up yet)
  const deliveryFeeMinor =
    input.fulfillmentType === 'delivery' ? (input.deliveryFeeMinor ?? 349) : 0;
  const totalMinor = subtotalMinor + deliveryFeeMinor;

  const order = await prisma.$transaction(async (tx) => {
    const created = await tx.order.create({
      data: {
        storeId: input.storeId,
        orderNumber: generateOrderNumber(),
        userId: input.userId,
        channel: 'app',
        fulfillmentType: input.fulfillmentType,
        tableNumber: input.tableNumber ?? null,
        status: 'pending_payment',
        currency: store.currency,
        subtotalMinor,
        deliveryFeeMinor,
        discountMinor,
        totalMinor,
        notes: input.notes ?? null,
        items: {
          create: preparedItems.map((p) => ({
            catalogItemId: p.catalogItemId,
            name: p.name,
            quantity: p.quantity,
            unitPriceMinor: p.unitPriceMinor,
            modifiersJson: p.modifiersJson as Prisma.InputJsonValue,
            isReward: p.isReward,
            rewardTierStamps: p.rewardTierStamps,
            lineTotalMinor: p.lineTotalMinor,
          })),
        },
      },
      include: { items: true },
    });

    if (input.fulfillmentType === 'delivery' && input.deliveryAddress) {
      await tx.delivery.create({
        data: {
          orderId: created.id,
          provider: providers.delivery.name,
          externalQuoteId: input.deliveryQuoteId ?? null,
          feeMinor: deliveryFeeMinor,
          dropoffAddress: input.deliveryAddress as Prisma.InputJsonValue,
          status: 'pending',
          etaMinutes: 30,
        },
      });
    }

    return created;
  });

  return order;
}

export async function payCustomerOrder(input: {
  storeId: string;
  userId: string;
  orderId: string;
  paymentMethod: 'wallet' | 'card' | 'apple_pay' | 'google_pay';
  sourceToken?: string;
  idempotencyKey?: string;
}) {
  const order = await prisma.order.findFirst({
    where: { id: input.orderId, storeId: input.storeId, userId: input.userId },
    include: { items: true },
  });

  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  if (order.status !== 'pending_payment') {
    throw new AppError(400, 'ORDER_ALREADY_PAID', `Order is already in status "${order.status}".`);
  }

  const [settings, user, userPosRef] = await Promise.all([
    getClubSettings(input.storeId),
    prisma.user.findUnique({ where: { id: input.userId } }),
    prisma.userExternalRef.findUnique({
      where: { userId_provider: { userId: input.userId, provider: providers.pos.name } },
    }),
  ]);

  let externalOrderId: string | undefined;
  let externalPaymentId: string | undefined;

  if (input.paymentMethod !== 'wallet') {
    if (!input.sourceToken) {
      throw new AppError(
        400,
        'SOURCE_TOKEN_REQUIRED',
        'sourceToken from the payment SDK is required for card/Apple Pay/Google Pay.'
      );
    }

    const posRes = await providers.pos.createOrder(
      {
        orderNumber: order.orderNumber,
        storeId: order.storeId,
        fulfillmentType: order.fulfillmentType as FulfillmentType,
        tableNumber: order.tableNumber ?? undefined,
        customerExternalId: userPosRef?.externalId,
        customerName: user?.firstName ?? undefined,
        customerPhone: user?.phone ?? undefined,
        deliveryFeeMinor: order.deliveryFeeMinor,
        currency: order.currency,
        notes: order.notes ?? undefined,
        items: order.items.map((item) => ({
          catalogItemId: item.catalogItemId,
          name: item.name,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          modifiers: item.modifiersJson as {
            groupName: string;
            optionName: string;
            priceDeltaMinor: number;
          }[],
          isReward: item.isReward,
        })),
      },
      input.idempotencyKey ?? `pos-${order.id}`
    );
    externalOrderId = posRes.externalOrderId;

    const paymentRes = await providers.payment.charge(input.storeId, {
      amountMinor: order.totalMinor,
      currency: order.currency,
      sourceToken: input.sourceToken,
      idempotencyKey: input.idempotencyKey ?? `pay-${order.id}`,
      externalOrderId,
      customerExternalId: userPosRef?.externalId,
      note: `Order ${order.orderNumber}`,
    });

    if (paymentRes.status === 'failed') {
      throw new AppError(402, 'PAYMENT_FAILED', 'Card payment was declined.');
    }
    externalPaymentId = paymentRes.externalPaymentId;
  }

  // Atomic DB commit: wallet deduction (if wallet), stamp deductions + earned stamps, stock decrement, order status -> 'new'
  const paidItemsCount = order.items
    .filter((i) => !i.isReward)
    .reduce((sum, i) => sum + i.quantity, 0);

  const rewardStampsToDeduct = order.items
    .filter((i) => i.isReward && i.rewardTierStamps)
    .reduce((sum, i) => sum + (i.rewardTierStamps ?? 0), 0);

  const result = await prisma.$transaction(async (tx) => {
    let walletBalanceAfter: number | null = null;

    if (input.paymentMethod === 'wallet') {
      const agg = await tx.walletLedger.aggregate({
        where: { storeId: input.storeId, userId: input.userId },
        _sum: { creditDeltaMinor: true },
      });
      const currentBalance = agg._sum.creditDeltaMinor ?? 0;
      if (currentBalance < order.totalMinor) {
        throw new AppError(
          402,
          'INSUFFICIENT_WALLET_BALANCE',
          'Wallet balance is too low for this order. Please top up.',
          { balanceMinor: currentBalance, requiredMinor: order.totalMinor }
        );
      }

      walletBalanceAfter = currentBalance - order.totalMinor;
      await tx.walletLedger.create({
        data: {
          storeId: input.storeId,
          userId: input.userId,
          orderId: order.id,
          entryType: 'purchase',
          creditDeltaMinor: -order.totalMinor,
          balanceAfterMinor: walletBalanceAfter,
          note: `${paidItemsCount} item(s) · order ${order.orderNumber}`,
        },
      });
    }

    // Stamp ledger updates: deduct claimed rewards first, then award +1 per paid item up to stampCap
    const stampAgg = await tx.stampLedger.aggregate({
      where: { storeId: input.storeId, userId: input.userId },
      _sum: { delta: true },
    });
    let currentStamps = Math.max(0, stampAgg._sum.delta ?? 0);

    if (rewardStampsToDeduct > 0) {
      if (currentStamps < rewardStampsToDeduct) {
        throw new AppError(400, 'INSUFFICIENT_STAMPS', 'Not enough stamps to redeem reward.');
      }
      currentStamps -= rewardStampsToDeduct;
      await tx.stampLedger.create({
        data: {
          storeId: input.storeId,
          userId: input.userId,
          orderId: order.id,
          delta: -rewardStampsToDeduct,
          reason: `Redeemed reward on ${order.orderNumber}`,
          rewardLevel: rewardStampsToDeduct,
        },
      });
    }

    const roomLeft = Math.max(0, settings.stampCap - currentStamps);
    const stampsEarned = Math.min(paidItemsCount, roomLeft);
    if (stampsEarned > 0) {
      currentStamps += stampsEarned;
      await tx.stampLedger.create({
        data: {
          storeId: input.storeId,
          userId: input.userId,
          orderId: order.id,
          delta: stampsEarned,
          reason: `Order ${order.orderNumber}`,
        },
      });
    }

    // Best-effort local stock decrement for tracked items
    for (const item of order.items) {
      await tx.stockItem.updateMany({
        where: { storeId: input.storeId, externalCatalogId: item.catalogItemId },
        data: { onHand: { decrement: item.quantity } },
      });
    }

    if (externalOrderId) {
      await tx.orderExternalRef.create({
        data: {
          orderId: order.id,
          capability: 'pos_order',
          provider: providers.pos.name,
          externalId: externalOrderId,
        },
      });
    }
    if (externalPaymentId) {
      await tx.orderExternalRef.create({
        data: {
          orderId: order.id,
          capability: 'payment',
          provider: providers.payment.name,
          externalId: externalPaymentId,
        },
      });
    }

    const updatedOrder = await tx.order.update({
      where: { id: order.id },
      data: {
        status: 'new',
        paymentMethod: input.paymentMethod,
      },
      include: { items: true, delivery: true },
    });

    return {
      order: updatedOrder,
      stampsEarned,
      stampsAfter: currentStamps,
      walletBalanceAfterMinor: walletBalanceAfter,
    };
  });

  return result;
}

export function buildOrderTimeline(status: OrderStatus, fulfillmentType: string) {
  const isDelivery = fulfillmentType === 'delivery';
  const steps = isDelivery
    ? [
        { key: 'new', label: 'Order received' },
        { key: 'preparing', label: 'Being prepared' },
        { key: 'ready', label: 'Courier collecting from the café' },
        { key: 'out_for_delivery', label: 'On the way to you' },
        { key: 'completed', label: 'Delivered' },
      ]
    : [
        { key: 'new', label: 'Order received' },
        { key: 'preparing', label: 'Being prepared' },
        { key: 'ready', label: fulfillmentType === 'table' ? 'On its way to your table' : 'Ready to collect' },
        { key: 'completed', label: 'Collected' },
      ];

  const orderIndex = steps.findIndex((s) => s.key === status);
  return steps.map((s, idx) => ({
    ...s,
    completed: orderIndex >= idx,
    current: orderIndex === idx,
  }));
}
