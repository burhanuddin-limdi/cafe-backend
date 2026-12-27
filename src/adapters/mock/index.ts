import crypto from 'crypto';
import type { IncomingHttpHeaders } from 'http';
import type {
  CatalogProvider,
  DeliveryProvider,
  InventoryProvider,
  LoyaltyProvider,
  PaymentProvider,
  PosProvider,
  WalletProvider,
} from '../../ports/providers';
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
} from '../../ports/types';

export const mockCatalogProvider: CatalogProvider = {
  name: 'mock',
  async getCategories(): Promise<MenuCategory[]> {
    return [
      { id: 'cat-coffee', name: 'Coffee', imageUrl: undefined, itemCount: 1 },
      { id: 'cat-pastries', name: 'Pastries', imageUrl: undefined, itemCount: 1 },
    ];
  },
  async getMenu(): Promise<MenuItem[]> {
    return [
      {
        id: 'mock-flat-white',
        name: 'Flat White',
        description: 'Smooth double espresso with velvety steamed milk.',
        category: 'Coffee',
        priceMinor: 340,
        currency: 'GBP',
        available: true,
        inStock: true,
        modifiers: [
          {
            id: 'size',
            name: 'Size',
            required: true,
            multiSelect: false,
            options: [
              { id: 's', name: 'S', priceDeltaMinor: 0 },
              { id: 'm', name: 'M', priceDeltaMinor: 40 },
              { id: 'l', name: 'L', priceDeltaMinor: 80 },
            ],
          },
          {
            id: 'milk',
            name: 'Milk',
            required: true,
            multiSelect: false,
            options: [
              { id: 'whole', name: 'Whole', priceDeltaMinor: 0 },
              { id: 'oat', name: 'Oat', priceDeltaMinor: 50 },
              { id: 'almond', name: 'Almond', priceDeltaMinor: 50 },
            ],
          },
        ],
      },
      {
        id: 'mock-butter-croissant',
        name: 'Butter Croissant',
        description: 'Flaky all-butter laminated pastry baked fresh each morning.',
        category: 'Pastries',
        priceMinor: 280,
        currency: 'GBP',
        available: true,
        inStock: true,
        modifiers: [],
      },
    ];
  },
};

export const mockInventoryProvider: InventoryProvider = {
  name: 'mock',
  async getStockLevels(): Promise<StockLevel[]> {
    return [
      { externalItemId: 'mock-butter-croissant', quantity: 6, updatedAt: new Date() },
    ];
  },
  async setStockLevel(_storeId, externalItemId, quantity): Promise<void> {
    console.log(`[mock:inventory] setStockLevel ${externalItemId} -> ${quantity}`);
  },
};

export const mockPosProvider: PosProvider = {
  name: 'mock',
  async createOrder(order: CanonicalOrder): Promise<{ externalOrderId: string }> {
    const id = `mock-ord-${crypto.randomUUID().slice(0, 8)}`;
    console.log(`[mock:pos] createOrder ${order.orderNumber} -> ${id}`);
    return { externalOrderId: id };
  },
  async updateOrderStatus(_storeId, externalOrderId, status: OrderStatus): Promise<void> {
    console.log(`[mock:pos] updateOrderStatus ${externalOrderId} -> ${status}`);
  },
};

export const mockPaymentProvider: PaymentProvider = {
  name: 'mock',
  async charge(_storeId, input: PaymentChargeInput): Promise<PaymentResult> {
    return {
      externalPaymentId: `mock-pay-${crypto.randomUUID().slice(0, 8)}`,
      status: 'completed',
      raw: { amountMinor: input.amountMinor, currency: input.currency },
    };
  },
  async refund(_storeId, input: RefundInput): Promise<RefundResult> {
    return {
      externalRefundId: `mock-ref-${crypto.randomUUID().slice(0, 8)}`,
      status: 'completed',
      raw: { externalPaymentId: input.externalPaymentId, amountMinor: input.amountMinor },
    };
  },
};

export const mockDeliveryProvider: DeliveryProvider = {
  name: 'mock',
  async getQuote(_input: DeliveryQuoteInput): Promise<DeliveryQuote> {
    return {
      provider: 'mock',
      quoteId: `mock-quote-${crypto.randomUUID().slice(0, 8)}`,
      feeMinor: 349,
      currency: 'GBP',
      etaMinutes: 28,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    };
  },
  async createDelivery(input: CreateDeliveryInput): Promise<DeliveryResult> {
    return {
      provider: 'mock',
      externalDeliveryId: `mock-del-${crypto.randomUUID().slice(0, 8)}`,
      status: 'courier_assigned',
      etaMinutes: 28,
      trackingUrl: `https://example.com/track/${input.orderNumber}`,
    };
  },
  async cancelDelivery(externalDeliveryId: string): Promise<void> {
    console.log(`[mock:delivery] cancelDelivery ${externalDeliveryId}`);
  },
  async getDelivery(externalDeliveryId: string): Promise<DeliveryResult> {
    return {
      provider: 'mock',
      externalDeliveryId,
      status: 'on_the_way',
      etaMinutes: 12,
    };
  },
  verifyAndParseWebhook(_headers: IncomingHttpHeaders, rawBody: Buffer): ParsedWebhookEvent | null {
    const parsed = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    return {
      externalEventId: String(parsed.id ?? crypto.randomUUID()),
      eventType: String(parsed.type ?? 'mock.delivery.updated'),
      provider: 'mock',
      payload: parsed,
    };
  },
};

export const mockWalletProvider: WalletProvider = {
  name: 'mock',
  async getBalanceMinor(): Promise<number> {
    return 0;
  },
};

export const mockLoyaltyProvider: LoyaltyProvider = {
  name: 'mock',
  async getStampCount(): Promise<number> {
    return 0;
  },
};
