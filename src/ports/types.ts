export type OrderStatus =
  | 'pending_payment'
  | 'new'
  | 'preparing'
  | 'ready'
  | 'out_for_delivery'
  | 'completed'
  | 'cancelled';

export type FulfillmentType = 'pickup' | 'delivery' | 'table' | 'counter';

export type DeliveryStatus =
  | 'pending'
  | 'courier_assigned'
  | 'arriving_at_pickup'
  | 'picked_up'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled'
  | 'returned';

export interface Money {
  amountMinor: number; // pence/cents
  currency: string;    // ISO-4217 e.g. 'GBP'
}

export interface Address {
  streetAddress: string[];
  city: string;
  postcode: string;
  country: string;
  latitude?: number;
  longitude?: number;
  notes?: string;
}

export interface MenuModifierOption {
  id: string;
  name: string;
  priceDeltaMinor: number;
}

export interface MenuModifierGroup {
  id: string;
  name: string;
  required: boolean;
  multiSelect: boolean;
  options: MenuModifierOption[];
}

export interface MenuCategory {
  id: string;
  name: string;
  imageUrl?: string;
  itemCount: number;
}

export interface MenuItem {
  id: string;                // POS catalog ID
  variationId?: string;
  name: string;
  description?: string;
  category: string;
  priceMinor: number;
  currency: string;
  imageUrl?: string;
  available: boolean;
  inStock: boolean;
  modifiers: MenuModifierGroup[];
}

export interface StockLevel {
  externalItemId: string;
  quantity: number;
  updatedAt: Date;
}

export interface CanonicalOrderItem {
  catalogItemId: string;
  variationId?: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  modifiers: { groupName: string; optionName: string; priceDeltaMinor: number }[];
  isReward?: boolean;
}

export interface CanonicalOrder {
  orderNumber: string;
  storeId: string;
  fulfillmentType: FulfillmentType;
  tableNumber?: string;
  customerExternalId?: string;
  customerName?: string;
  customerPhone?: string;
  items: CanonicalOrderItem[];
  deliveryFeeMinor: number;
  currency: string;
  notes?: string;
}

export interface PaymentChargeInput {
  amountMinor: number;
  currency: string;
  sourceToken: string;       // one-time token from mobile SDK
  idempotencyKey: string;
  externalOrderId?: string;
  customerExternalId?: string;
  note?: string;
}

export interface PaymentResult {
  externalPaymentId: string;
  status: 'completed' | 'pending' | 'failed';
  receiptUrl?: string;
  raw?: unknown;
}

export interface RefundInput {
  externalPaymentId: string;
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
  reason?: string;
}

export interface RefundResult {
  externalRefundId: string;
  status: 'completed' | 'pending' | 'failed';
  raw?: unknown;
}

export interface DeliveryQuoteInput {
  pickup: Address;
  dropoff: Address;
}

export interface DeliveryQuote {
  provider: string;
  quoteId: string;
  feeMinor: number;
  currency: string;
  etaMinutes: number;
  expiresAt: Date;
}

export interface CreateDeliveryInput {
  orderNumber: string;
  quoteId?: string;
  pickup: Address;
  dropoff: Address;
  pickupContact: { name: string; phone: string };
  dropoffContact: { name: string; phone: string };
  items: { name: string; quantity: number }[];
  notes?: string;
  idempotencyKey: string;
}

export interface DeliveryResult {
  provider: string;
  externalDeliveryId: string;
  status: DeliveryStatus;
  trackingUrl?: string;
  etaMinutes?: number;
  raw?: unknown;
}

export interface ParsedWebhookEvent {
  externalEventId: string;
  eventType: string;
  provider: string;
  payload: unknown;
}
