import { prisma } from '../../db/prisma';
import type { LoyaltyProvider, WalletProvider } from '../../ports/providers';

/**
 * Append-only PostgreSQL wallet ledger (via Prisma).
 * Balance is always derived from ledger entries.
 */
export const internalWalletLedgerProvider: WalletProvider = {
  name: 'internal_ledger',
  async getBalanceMinor(storeId: string, userId: string): Promise<number> {
    const agg = await prisma.walletLedger.aggregate({
      where: { storeId, userId },
      _sum: { creditDeltaMinor: true },
    });
    return agg._sum.creditDeltaMinor ?? 0;
  },
};

/**
 * Append-only PostgreSQL stamp ledger (via Prisma).
 * Rule: 1 stamp per paid item across all categories, capped at club_settings.stamp_cap.
 */
export const internalStampLedgerProvider: LoyaltyProvider = {
  name: 'internal_ledger',
  async getStampCount(storeId: string, userId: string): Promise<number> {
    const agg = await prisma.stampLedger.aggregate({
      where: { storeId, userId },
      _sum: { delta: true },
    });
    return Math.max(0, agg._sum.delta ?? 0);
  },
};
