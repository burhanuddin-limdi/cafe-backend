import type { IncomingHttpHeaders } from 'http';
import type {
  CanonicalOrder,
  CreateDeliveryInput,
  DeliveryQuote,
  DeliveryQuoteInput,
  DeliveryResult,
  MenuCategory,
  MenuItem,
  OrderStatus,
  ParsedWebhookEvent,
  PaymentChargeInput,
  PaymentResult,
  RefundInput,
  RefundResult,
  StockLevel,
} from './types';

export interface CatalogProvider {
  readonly name: string;
  getMenu(storeId: string): Promise<MenuItem[]>;
  getCategories(storeId: string): Promise<MenuCategory[]>;
}

export interface InventoryProvider {
  readonly name: string;
  getStockLevels(storeId: string, externalItemIds?: string[]): Promise<StockLevel[]>;
  setStockLevel(storeId: string, externalItemId: string, quantity: number): Promise<void>;
}

export interface PosProvider {
  readonly name: string;
  createOrder(order: CanonicalOrder, idempotencyKey: string): Promise<{ externalOrderId: string }>;
  updateOrderStatus(storeId: string, externalOrderId: string, status: OrderStatus): Promise<void>;
}

export interface PaymentProvider {
  readonly name: string;
  charge(storeId: string, input: PaymentChargeInput): Promise<PaymentResult>;
  refund(storeId: string, input: RefundInput): Promise<RefundResult>;
}

export interface DeliveryProvider {
  readonly name: string;
  getQuote(input: DeliveryQuoteInput): Promise<DeliveryQuote>;
  createDelivery(input: CreateDeliveryInput): Promise<DeliveryResult>;
  cancelDelivery(externalDeliveryId: string): Promise<void>;
  getDelivery(externalDeliveryId: string): Promise<DeliveryResult>;
  verifyAndParseWebhook(headers: IncomingHttpHeaders, rawBody: Buffer): ParsedWebhookEvent | null;
}

export interface WalletProvider {
  readonly name: string;
  getBalanceMinor(storeId: string, userId: string): Promise<number>;
}

export interface LoyaltyProvider {
  readonly name: string;
  getStampCount(storeId: string, userId: string): Promise<number>;
}
