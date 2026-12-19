import crypto from 'crypto';
import type { IncomingHttpHeaders } from 'http';
import { env } from '../../config/env';
import { timingSafeEqualStrings } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import type { DeliveryProvider } from '../../ports/providers';
import type {
  CreateDeliveryInput,
  DeliveryQuote,
  DeliveryQuoteInput,
  DeliveryResult,
  DeliveryStatus,
  ParsedWebhookEvent,
} from '../../ports/types';

let cachedToken: { value: string; expiresAtMs: number } | null = null;

function getUberApiBase(): string {
  return 'https://api.uber.com';
}

function mapUberStatus(status?: string): DeliveryStatus {
  switch (status) {
    case 'pending':
      return 'pending';
    case 'pickup':
      return 'arriving_at_pickup';
    case 'pickup_complete':
      return 'picked_up';
    case 'dropoff':
      return 'on_the_way';
    case 'delivered':
      return 'delivered';
    case 'canceled':
      return 'cancelled';
    case 'returned':
      return 'returned';
    default:
      return 'courier_assigned';
  }
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAtMs - Date.now() > 60 * 60 * 1000) {
    return cachedToken.value;
  }

  if (!env.UBER_DIRECT_CLIENT_ID || !env.UBER_DIRECT_CLIENT_SECRET) {
    throw new AppError(
      500,
      'UBER_NOT_CONFIGURED',
      'UBER_DIRECT_CLIENT_ID and UBER_DIRECT_CLIENT_SECRET must be set.'
    );
  }

  const body = new URLSearchParams({
    client_id: env.UBER_DIRECT_CLIENT_ID,
    client_secret: env.UBER_DIRECT_CLIENT_SECRET,
    grant_type: 'client_credentials',
    scope: 'eats.deliveries',
  });

  const res = await fetch('https://auth.uber.com/oauth/v2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new AppError(502, 'UBER_AUTH_FAILED', 'Failed to obtain Uber Direct token.', errText);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = {
    value: data.access_token,
    expiresAtMs: Date.now() + data.expires_in * 1000,
  };
  return cachedToken.value;
}

function formatUberAddress(addr: DeliveryQuoteInput['pickup']): string {
  return JSON.stringify({
    street_address: addr.streetAddress,
    city: addr.city,
    zip_code: addr.postcode,
    country: addr.country,
  });
}

export const uberDirectDeliveryProvider: DeliveryProvider = {
  name: 'uber_direct',

  async getQuote(input: DeliveryQuoteInput): Promise<DeliveryQuote> {
    const token = await getAccessToken();
    const customerId = env.UBER_DIRECT_CUSTOMER_ID;
    if (!customerId) {
      throw new AppError(500, 'UBER_NOT_CONFIGURED', 'UBER_DIRECT_CUSTOMER_ID is required.');
    }

    const res = await fetch(`${getUberApiBase()}/v1/customers/${customerId}/delivery_quotes`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        pickup_address: formatUberAddress(input.pickup),
        dropoff_address: formatUberAddress(input.dropoff),
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(502, 'UBER_QUOTE_FAILED', 'Failed to get Uber Direct quote.', errText);
    }

    const data = (await res.json()) as {
      id: string;
      fee: number;
      currency: string;
      duration: number;
      expires: string;
    };

    return {
      provider: 'uber_direct',
      quoteId: data.id,
      feeMinor: data.fee,
      currency: data.currency?.toUpperCase() || env.STORE_CURRENCY,
      etaMinutes: data.duration,
      expiresAt: new Date(data.expires),
    };
  },

  async createDelivery(input: CreateDeliveryInput): Promise<DeliveryResult> {
    const token = await getAccessToken();
    const customerId = env.UBER_DIRECT_CUSTOMER_ID;

    const res = await fetch(`${getUberApiBase()}/v1/customers/${customerId}/deliveries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        quote_id: input.quoteId,
        pickup_name: input.pickupContact.name,
        pickup_address: formatUberAddress(input.pickup),
        pickup_phone_number: input.pickupContact.phone,
        dropoff_name: input.dropoffContact.name,
        dropoff_address: formatUberAddress(input.dropoff),
        dropoff_phone_number: input.dropoffContact.phone,
        dropoff_notes: input.notes,
        external_id: input.orderNumber,
        manifest_items: input.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
        })),
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(502, 'UBER_DELIVERY_CREATE_FAILED', 'Failed to create Uber Direct delivery.', errText);
    }

    const data = (await res.json()) as {
      id: string;
      status?: string;
      tracking_url?: string;
      dropoff_eta?: string;
    };

    return {
      provider: 'uber_direct',
      externalDeliveryId: data.id,
      status: mapUberStatus(data.status),
      trackingUrl: data.tracking_url,
      raw: data,
    };
  },

  async cancelDelivery(externalDeliveryId: string): Promise<void> {
    const token = await getAccessToken();
    const customerId = env.UBER_DIRECT_CUSTOMER_ID;

    const res = await fetch(
      `${getUberApiBase()}/v1/customers/${customerId}/deliveries/${externalDeliveryId}/cancel`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(502, 'UBER_DELIVERY_CANCEL_FAILED', 'Failed to cancel Uber delivery.', errText);
    }
  },

  async getDelivery(externalDeliveryId: string): Promise<DeliveryResult> {
    const token = await getAccessToken();
    const customerId = env.UBER_DIRECT_CUSTOMER_ID;

    const res = await fetch(
      `${getUberApiBase()}/v1/customers/${customerId}/deliveries/${externalDeliveryId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      throw new AppError(502, 'UBER_DELIVERY_GET_FAILED', 'Failed to fetch Uber delivery.', errText);
    }

    const data = (await res.json()) as {
      id: string;
      status?: string;
      tracking_url?: string;
    };

    return {
      provider: 'uber_direct',
      externalDeliveryId: data.id,
      status: mapUberStatus(data.status),
      trackingUrl: data.tracking_url,
      raw: data,
    };
  },

  verifyAndParseWebhook(headers: IncomingHttpHeaders, rawBody: Buffer): ParsedWebhookEvent | null {
    const secret = env.UBER_DIRECT_WEBHOOK_SECRET;
    const signature = headers['x-uber-signature'];
    const sigStr = Array.isArray(signature) ? signature[0] : signature;

    if (secret) {
      if (!sigStr) return null;
      const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      if (!timingSafeEqualStrings(sigStr, expected)) return null;
    }

    const parsed = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    return {
      externalEventId: String(parsed.id ?? parsed.event_id ?? crypto.randomUUID()),
      eventType: String(parsed.kind ?? parsed.event_type ?? 'uber.delivery.updated'),
      provider: 'uber_direct',
      payload: parsed,
    };
  },
};
