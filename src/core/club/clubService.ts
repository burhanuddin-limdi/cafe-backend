import crypto from 'crypto';
import { providers } from '../../config/providers';
import { prisma } from '../../db/prisma';
import { AppError } from '../../lib/errors';
import { getCustomerMenu } from '../menu/menuService';

export interface RewardTierInfo {
  tier: 'coffee_pastry' | 'specialty_cold_tart' | 'dessert';
  label: string;
  stampsRequired: number;
  unlocked: boolean;
  categories: string[];
  eligibleItems: { id: string; name: string; category: string; priceMinor: number }[];
}

export async function getClubSettings(storeId: string) {
  let settings = await prisma.clubSettings.findUnique({ where: { storeId } });
  if (!settings) {
    settings = await prisma.clubSettings.create({ data: { storeId } });
  }
  return settings;
}

export async function getCustomerClubSummary(storeId: string, userId: string) {
  const [settings, walletBalanceMinor, rawStamps, recentActivity] = await Promise.all([
    getClubSettings(storeId),
    providers.wallet.getBalanceMinor(storeId, userId),
    providers.loyalty.getStampCount(storeId, userId),
    prisma.walletLedger.findMany({
      where: { storeId, userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        entryType: true,
        amountPaidMinor: true,
        bonusMinor: true,
        creditDeltaMinor: true,
        balanceAfterMinor: true,
        note: true,
        createdAt: true,
      },
    }),
  ]);

  const stampsCount = Math.min(rawStamps, settings.stampCap);

  return {
    wallet: {
      balanceMinor: walletBalanceMinor,
      currency: 'GBP',
      bonusPct: settings.bonusPct,
      presetsMinor: [1000, 2000, 3000, 5000],
      customMinMinor: settings.customMinMinor,
      customMaxMinor: settings.customMaxMinor,
      recentActivity,
    },
    stamps: {
      count: stampsCount,
      cap: settings.stampCap,
      tiers: [
        {
          tier: 'coffee_pastry',
          label: 'Coffee or pastry',
          stampsRequired: settings.tierCoffeePastry,
          unlocked: stampsCount >= settings.tierCoffeePastry,
        },
        {
          tier: 'specialty_cold_tart',
          label: 'Specialty, iced or tart',
          stampsRequired: settings.tierSpecialtyColdTart,
          unlocked: stampsCount >= settings.tierSpecialtyColdTart,
        },
        {
          tier: 'dessert',
          label: 'Any dessert',
          stampsRequired: settings.tierDessert,
          unlocked: stampsCount >= settings.tierDessert,
        },
      ],
    },
    clubQrPayload: `thoughtfully:club:${userId}`,
  };
}

export async function getRewardOptions(storeId: string, userId: string): Promise<{
  stampsCount: number;
  tiers: RewardTierInfo[];
}> {
  const [settings, rawStamps, menu] = await Promise.all([
    getClubSettings(storeId),
    providers.loyalty.getStampCount(storeId, userId),
    getCustomerMenu(storeId),
  ]);

  const stampsCount = Math.min(rawStamps, settings.stampCap);

  const tierDefs: {
    tier: RewardTierInfo['tier'];
    label: string;
    stampsRequired: number;
    categories: string[];
  }[] = [
    {
      tier: 'coffee_pastry',
      label: 'Coffee or pastry',
      stampsRequired: settings.tierCoffeePastry,
      categories: ['Coffee', 'Pastries'],
    },
    {
      tier: 'specialty_cold_tart',
      label: 'Specialty, iced or tart',
      stampsRequired: settings.tierSpecialtyColdTart,
      categories: ['Specialty', 'Cold', 'Tarts'],
    },
    {
      tier: 'dessert',
      label: 'Any dessert',
      stampsRequired: settings.tierDessert,
      categories: ['Desserts'],
    },
  ];

  const tiers: RewardTierInfo[] = tierDefs.map((def) => {
    const allowed = new Set(def.categories.map((c) => c.toLowerCase()));
    return {
      ...def,
      unlocked: stampsCount >= def.stampsRequired,
      eligibleItems: menu.items
        .filter((item) => allowed.has(item.category.toLowerCase()))
        .map((item) => ({
          id: item.id,
          name: item.name,
          category: item.category,
          priceMinor: item.priceMinor,
        })),
    };
  });

  return { stampsCount, tiers };
}

export async function topUpCustomerWallet(input: {
  storeId: string;
  userId: string;
  amountMinor: number;
  sourceToken: string;
  idempotencyKey?: string;
}) {
  const settings = await getClubSettings(input.storeId);

  if (input.amountMinor < settings.customMinMinor || input.amountMinor > settings.customMaxMinor) {
    throw new AppError(
      400,
      'TOPUP_OUT_OF_RANGE',
      `Top-up amount must be between ${settings.customMinMinor} and ${settings.customMaxMinor} minor units.`
    );
  }

  const userRef = await prisma.userExternalRef.findUnique({
    where: {
      userId_provider: { userId: input.userId, provider: providers.payment.name },
    },
  });

  const payment = await providers.payment.charge(input.storeId, {
    amountMinor: input.amountMinor,
    currency: 'GBP',
    sourceToken: input.sourceToken,
    idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
    customerExternalId: userRef?.externalId,
    note: `Wallet top-up (+${settings.bonusPct}% bonus)`,
  });

  if (payment.status === 'failed') {
    throw new AppError(402, 'PAYMENT_FAILED', 'Wallet top-up payment was declined.');
  }

  const bonusMinor = Math.round((input.amountMinor * settings.bonusPct) / 100);
  const creditDeltaMinor = input.amountMinor + bonusMinor;

  const entry = await prisma.$transaction(async (tx) => {
    const agg = await tx.walletLedger.aggregate({
      where: { storeId: input.storeId, userId: input.userId },
      _sum: { creditDeltaMinor: true },
    });
    const currentBalance = agg._sum.creditDeltaMinor ?? 0;
    const balanceAfterMinor = currentBalance + creditDeltaMinor;

    return tx.walletLedger.create({
      data: {
        storeId: input.storeId,
        userId: input.userId,
        entryType: 'topup',
        amountPaidMinor: input.amountMinor,
        bonusMinor,
        creditDeltaMinor,
        balanceAfterMinor,
        externalPaymentId: payment.externalPaymentId,
        note: `Top-up £${(input.amountMinor / 100).toFixed(2)} + £${(bonusMinor / 100).toFixed(2)} bonus`,
      },
    });
  });

  return {
    ledgerEntryId: entry.id,
    amountPaidMinor: entry.amountPaidMinor,
    bonusMinor: entry.bonusMinor,
    creditAddedMinor: entry.creditDeltaMinor,
    balanceAfterMinor: entry.balanceAfterMinor,
    externalPaymentId: payment.externalPaymentId,
  };
}
