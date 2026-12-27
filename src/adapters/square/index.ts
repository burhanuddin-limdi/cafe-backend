import crypto from 'crypto';
import { env } from '../../config/env';
import { timingSafeEqualStrings } from '../../lib/crypto';
import type {
  CatalogProvider,
  InventoryProvider,
  PaymentProvider,
  PosProvider,
} from '../../ports/providers';
import type {
  CanonicalOrder,
  MenuCategory,
  MenuItem,
  OrderStatus,
  PaymentChargeInput,
  PaymentResult,
  RefundInput,
  RefundResult,
  StockLevel,
} from '../../ports/types';
import { squareRequest } from './client';

/**
 * Verifies Square's `x-square-hmacsha256-signature` webhook header.
 * Ref: HMAC-SHA256(signatureKey, notificationUrl + rawBody) -> base64
 */
export function verifySquareWebhookSignature(
  signatureHeader: string | undefined,
  rawBody: Buffer,
  notificationUrl = env.SQUARE_WEBHOOK_NOTIFICATION_URL,
  signatureKey = env.SQUARE_WEBHOOK_SIGNATURE_KEY
): boolean {
  if (!signatureHeader || !signatureKey || !notificationUrl) return false;
  const hmac = crypto.createHmac('sha256', signatureKey);
  hmac.update(notificationUrl);
  hmac.update(rawBody);
  const expected = hmac.digest('base64');
  return timingSafeEqualStrings(signatureHeader, expected);
}

interface SquareCatalogObject {
  id: string;
  type: string;
  item_data?: {
    name?: string;
    description?: string;
    category_id?: string;
    categories?: { id: string; ordinal?: number }[];
    reporting_category?: { id: string; ordinal?: number };
    image_ids?: string[];
    modifier_list_info?: {
      modifier_list_id: string;
      min_selected_modifiers?: number;
      max_selected_modifiers?: number;
    }[];
    variations?: {
      id: string;
      item_variation_data?: {
        name?: string;
        price_money?: { amount?: number; currency?: string };
      };
    }[];
  };
  category_data?: { name?: string; image_ids?: string[] };
  image_data?: { url?: string };
  modifier_list_data?: {
    name?: string;
    selection_type?: 'SINGLE' | 'MULTIPLE';
    modifiers?: {
      id: string;
      modifier_data?: {
        name?: string;
        price_money?: { amount?: number; currency?: string };
      };
    }[];
  };
}

function getItemCategoryIds(itemData: SquareCatalogObject['item_data']): string[] {
  if (!itemData) return [];
  const ids: string[] = [];
  if (itemData.reporting_category?.id) ids.push(itemData.reporting_category.id);
  for (const c of itemData.categories ?? []) {
    if (c.id && !ids.includes(c.id)) ids.push(c.id);
  }
  if (itemData.category_id && !ids.includes(itemData.category_id)) {
    ids.push(itemData.category_id);
  }
  return ids;
}

async function fetchAllCatalogObjects(
  storeId: string,
  types: string
): Promise<SquareCatalogObject[]> {
  const all: SquareCatalogObject[] = [];
  let cursor: string | undefined;

  do {
    const query = `/v2/catalog/list?types=${encodeURIComponent(types)}${
      cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
    }`;
    const { data } = await squareRequest<{
      objects?: SquareCatalogObject[];
      cursor?: string;
    }>(storeId, query);
    if (data.objects) all.push(...data.objects);
    cursor = data.cursor;
  } while (cursor);

  return all;
}

export const squareCatalogProvider: CatalogProvider = {
  name: 'square',
  async getCategories(storeId: string): Promise<MenuCategory[]> {
    const objects = await fetchAllCatalogObjects(storeId, 'CATEGORY,IMAGE,ITEM');
    const images = new Map<string, string>();
    const itemCounts = new Map<string, number>();
    const fallbackItemImages = new Map<string, string>();

    for (const obj of objects) {
      if (obj.type === 'IMAGE' && obj.image_data?.url) {
        images.set(obj.id, obj.image_data.url);
      }
    }

    for (const obj of objects) {
      if (obj.type === 'ITEM' && obj.item_data) {
        const catIds = getItemCategoryIds(obj.item_data);
        const firstImg = obj.item_data.image_ids?.[0];
        for (const catId of catIds) {
          itemCounts.set(catId, (itemCounts.get(catId) ?? 0) + 1);
          if (firstImg && !fallbackItemImages.has(catId) && images.has(firstImg)) {
            fallbackItemImages.set(catId, images.get(firstImg)!);
          }
        }
      }
    }

    return objects
      .filter((obj) => obj.type === 'CATEGORY' && obj.category_data?.name)
      .map((obj) => {
        const catImgId = obj.category_data?.image_ids?.[0];
        const imageUrl =
          (catImgId && images.get(catImgId)) || fallbackItemImages.get(obj.id) || undefined;
        return {
          id: obj.id,
          name: obj.category_data?.name ?? 'Other',
          imageUrl,
          itemCount: itemCounts.get(obj.id) ?? 0,
        };
      });
  },
  async getMenu(storeId: string): Promise<MenuItem[]> {
    const objects = await fetchAllCatalogObjects(storeId, 'ITEM,CATEGORY,IMAGE,MODIFIER_LIST');
    const categories = new Map<string, string>();
    const images = new Map<string, string>();
    const modifierLists = new Map<string, SquareCatalogObject['modifier_list_data']>();

    for (const obj of objects) {
      if (obj.type === 'CATEGORY' && obj.category_data?.name) {
        categories.set(obj.id, obj.category_data.name);
      } else if (obj.type === 'IMAGE' && obj.image_data?.url) {
        images.set(obj.id, obj.image_data.url);
      } else if (obj.type === 'MODIFIER_LIST' && obj.modifier_list_data) {
        modifierLists.set(obj.id, obj.modifier_list_data);
      }
    }

    return objects
      .filter((obj) => obj.type === 'ITEM' && obj.item_data)
      .map((obj) => {
        const firstVar = obj.item_data?.variations?.[0];
        const money = firstVar?.item_variation_data?.price_money;
        const firstImageId = obj.item_data?.image_ids?.[0];
        const catIds = getItemCategoryIds(obj.item_data);
        const categoryName =
          catIds.map((id) => categories.get(id)).find(Boolean) || 'Other';

        const modifiers = (obj.item_data?.modifier_list_info ?? [])
          .map((info) => {
            const list = modifierLists.get(info.modifier_list_id);
            if (!list) return null;
            return {
              id: info.modifier_list_id,
              name: list.name ?? 'Options',
              required: (info.min_selected_modifiers ?? 0) > 0,
              multiSelect: list.selection_type === 'MULTIPLE',
              options: (list.modifiers ?? []).map((m) => ({
                id: m.id,
                name: m.modifier_data?.name ?? 'Option',
                priceDeltaMinor: m.modifier_data?.price_money?.amount ?? 0,
              })),
            };
          })
          .filter((m): m is NonNullable<typeof m> => m !== null);

        return {
          id: obj.id,
          variationId: firstVar?.id,
          name: obj.item_data?.name ?? 'Untitled item',
          description: obj.item_data?.description,
          category: categoryName,
          priceMinor: money?.amount ?? 0,
          currency: money?.currency ?? env.STORE_CURRENCY,
          imageUrl: firstImageId ? images.get(firstImageId) : undefined,
          available: true,
          inStock: true,
          modifiers,
        };
      });
  },
};

export const squareInventoryProvider: InventoryProvider = {
  name: 'square',
  async getStockLevels(storeId: string, externalItemIds?: string[]): Promise<StockLevel[]> {
    const { data, creds } = await squareRequest<{
      counts?: { catalog_object_id: string; quantity?: string; calculated_at?: string }[];
    }>(storeId, '/v2/inventory/counts/batch-retrieve', {
      method: 'POST',
      body: {
        catalog_object_ids: externalItemIds && externalItemIds.length > 0 ? externalItemIds : undefined,
        location_ids: env.SQUARE_LOCATION_ID ? [env.SQUARE_LOCATION_ID] : undefined,
      },
    });
    void creds;

    return (data.counts ?? []).map((c) => ({
      externalItemId: c.catalog_object_id,
      quantity: Number(c.quantity ?? 0),
      updatedAt: c.calculated_at ? new Date(c.calculated_at) : new Date(),
    }));
  },

  async setStockLevel(storeId: string, externalItemId: string, quantity: number): Promise<void> {
    await squareRequest(storeId, '/v2/inventory/changes/batch-create', {
      method: 'POST',
      body: {
        idempotency_key: crypto.randomUUID(),
        changes: [
          {
            type: 'PHYSICAL_COUNT',
            physical_count: {
              catalog_object_id: externalItemId,
              state: 'IN_STOCK',
              location_id: env.SQUARE_LOCATION_ID,
              quantity: String(quantity),
              occurred_at: new Date().toISOString(),
            },
          },
        ],
      },
    });
  },
};

export const squarePosProvider: PosProvider = {
  name: 'square',
  async createOrder(order: CanonicalOrder, idempotencyKey: string): Promise<{ externalOrderId: string }> {
    const { data, creds } = await squareRequest<{ order?: { id: string } }>(
      order.storeId,
      '/v2/orders',
      {
        method: 'POST',
        body: {
          idempotency_key: idempotencyKey,
          order: {
            location_id: env.SQUARE_LOCATION_ID,
            reference_id: order.orderNumber,
            customer_id: order.customerExternalId,
            line_items: order.items.map((item) => ({
              catalog_object_id: item.variationId,
              name: item.name,
              quantity: String(item.quantity),
              base_price_money: {
                amount: item.isReward ? 0 : item.unitPriceMinor,
                currency: order.currency,
              },
              note: item.modifiers.map((m) => `${m.groupName}: ${m.optionName}`).join(', ') || undefined,
            })),
            service_charges:
              order.deliveryFeeMinor > 0
                ? [
                    {
                      name: 'Delivery fee',
                      amount_money: { amount: order.deliveryFeeMinor, currency: order.currency },
                      calculation_phase: 'TOTAL_PHASE',
                    },
                  ]
                : undefined,
            metadata: {
              fulfillment_type: order.fulfillmentType,
              ...(order.tableNumber ? { table_number: order.tableNumber } : {}),
            },
          },
        },
      }
    );
    void creds;

    return { externalOrderId: data.order?.id ?? '' };
  },

  async updateOrderStatus(_storeId: string, externalOrderId: string, status: OrderStatus): Promise<void> {
    // Square order state transitions map via fulfillment updates (ready for business logic phase).
    console.log(`[square:pos] updateOrderStatus ${externalOrderId} -> ${status}`);
  },
};

export const squarePaymentProvider: PaymentProvider = {
  name: 'square',
  async charge(storeId: string, input: PaymentChargeInput): Promise<PaymentResult> {
    const { data } = await squareRequest<{
      payment?: { id: string; status?: string; receipt_url?: string };
    }>(storeId, '/v2/payments', {
      method: 'POST',
      body: {
        idempotency_key: input.idempotencyKey,
        source_id: input.sourceToken,
        amount_money: {
          amount: input.amountMinor,
          currency: input.currency,
        },
        order_id: input.externalOrderId,
        customer_id: input.customerExternalId,
        note: input.note,
        location_id: env.SQUARE_LOCATION_ID || undefined,
      },
    });

    const p = data.payment;
    return {
      externalPaymentId: p?.id ?? '',
      status: p?.status === 'COMPLETED' ? 'completed' : p?.status === 'FAILED' ? 'failed' : 'pending',
      receiptUrl: p?.receipt_url,
      raw: p,
    };
  },

  async refund(storeId: string, input: RefundInput): Promise<RefundResult> {
    const { data } = await squareRequest<{ refund?: { id: string; status?: string } }>(
      storeId,
      '/v2/refunds',
      {
        method: 'POST',
        body: {
          idempotency_key: input.idempotencyKey,
          payment_id: input.externalPaymentId,
          amount_money: {
            amount: input.amountMinor,
            currency: input.currency,
          },
          reason: input.reason,
        },
      }
    );

    const r = data.refund;
    return {
      externalRefundId: r?.id ?? '',
      status: r?.status === 'COMPLETED' ? 'completed' : r?.status === 'FAILED' ? 'failed' : 'pending',
      raw: r,
    };
  },
};
