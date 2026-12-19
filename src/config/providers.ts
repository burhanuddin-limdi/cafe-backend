import { env } from './env';
import { internalStampLedgerProvider, internalWalletLedgerProvider } from '../adapters/ledger';
import {
  mockCatalogProvider,
  mockDeliveryProvider,
  mockInventoryProvider,
  mockLoyaltyProvider,
  mockPaymentProvider,
  mockPosProvider,
  mockWalletProvider,
} from '../adapters/mock';
import {
  squareCatalogProvider,
  squareInventoryProvider,
  squarePaymentProvider,
  squarePosProvider,
} from '../adapters/square';
import { uberDirectDeliveryProvider } from '../adapters/uber-direct';
import type {
  CatalogProvider,
  DeliveryProvider,
  InventoryProvider,
  LoyaltyProvider,
  PaymentProvider,
  PosProvider,
  WalletProvider,
} from '../ports/providers';

export interface ProviderRegistry {
  pos: PosProvider;
  catalog: CatalogProvider;
  inventory: InventoryProvider;
  payment: PaymentProvider;
  delivery: DeliveryProvider;
  wallet: WalletProvider;
  loyalty: LoyaltyProvider;
}

/**
 * Central config-driven provider registry.
 * Business logic only imports `providers.*` — never Square or Uber directly.
 */
export const providers: ProviderRegistry = {
  pos: env.POS_PROVIDER === 'square' ? squarePosProvider : mockPosProvider,
  catalog: env.CATALOG_PROVIDER === 'square' ? squareCatalogProvider : mockCatalogProvider,
  inventory: env.INVENTORY_PROVIDER === 'square' ? squareInventoryProvider : mockInventoryProvider,
  payment: env.PAYMENT_PROVIDER === 'square' ? squarePaymentProvider : mockPaymentProvider,
  delivery: env.DELIVERY_PROVIDER === 'uber_direct' ? uberDirectDeliveryProvider : mockDeliveryProvider,
  wallet: env.WALLET_PROVIDER === 'internal_ledger' ? internalWalletLedgerProvider : mockWalletProvider,
  loyalty: env.LOYALTY_PROVIDER === 'internal_ledger' ? internalStampLedgerProvider : mockLoyaltyProvider,
};

export function getActiveProviderSummary() {
  return {
    pos: providers.pos.name,
    catalog: providers.catalog.name,
    inventory: providers.inventory.name,
    payment: providers.payment.name,
    delivery: providers.delivery.name,
    wallet: providers.wallet.name,
    loyalty: providers.loyalty.name,
    squareAuthMode: env.SQUARE_AUTH_MODE,
    squareEnvironment: env.SQUARE_ENVIRONMENT,
    uberEnvironment: env.UBER_DIRECT_ENV,
  };
}
