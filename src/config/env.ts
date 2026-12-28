import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  STORE_ID: z.string().min(1).default('thoughtfully-liverpool'),
  STORE_CURRENCY: z.string().length(3).default('GBP'),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:5173'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://cafe_user:cafe_dev_password@localhost:5432/cafe_db'),
  DATABASE_SSL: booleanString,

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)')
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  JWT_SECRET: z.string().min(16).default('change-me-in-production-min-32-characters'),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().default(60),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  APPLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_IDS: z.string().optional().default(''),
  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional().default(''),

  // Pluggable provider selectors
  POS_PROVIDER: z.enum(['square', 'mock']).default('mock'),
  CATALOG_PROVIDER: z.enum(['square', 'mock']).default('mock'),
  INVENTORY_PROVIDER: z.enum(['square', 'mock']).default('mock'),
  PAYMENT_PROVIDER: z.enum(['square', 'mock']).default('mock'),
  DELIVERY_PROVIDER: z.enum(['uber_direct', 'mock']).default('mock'),
  WALLET_PROVIDER: z.enum(['internal_ledger', 'mock']).default('internal_ledger'),
  LOYALTY_PROVIDER: z.enum(['internal_ledger', 'mock']).default('internal_ledger'),

  // Square (supports both PAT and OAuth modes)
  SQUARE_ENVIRONMENT: z.enum(['sandbox', 'production']).default('sandbox'),
  SQUARE_AUTH_MODE: z.enum(['pat', 'oauth']).default('pat'),
  SQUARE_API_VERSION: z.string().default('2025-01-23'),
  SQUARE_APPLICATION_ID: z.string().optional().default(''),
  SQUARE_LOCATION_ID: z.string().optional().default(''),

  // Square PAT mode
  SQUARE_ACCESS_TOKEN: z.string().optional().default(''),

  // Square OAuth mode
  SQUARE_OAUTH_CLIENT_ID: z.string().optional().default(''),
  SQUARE_OAUTH_CLIENT_SECRET: z.string().optional().default(''),
  SQUARE_OAUTH_REDIRECT_URI: z
    .string()
    .optional()
    .default('http://localhost:4000/api/v1/integrations/square/callback'),
  SQUARE_OAUTH_SCOPES: z
    .string()
    .optional()
    .default(
      'ITEMS_READ ITEMS_WRITE ORDERS_READ ORDERS_WRITE PAYMENTS_READ PAYMENTS_WRITE CUSTOMERS_READ CUSTOMERS_WRITE INVENTORY_READ INVENTORY_WRITE MERCHANT_PROFILE_READ'
    ),

  // Square Webhooks
  SQUARE_WEBHOOK_SIGNATURE_KEY: z.string().optional().default(''),
  SQUARE_WEBHOOK_NOTIFICATION_URL: z
    .string()
    .optional()
    .default('http://localhost:4000/api/v1/webhooks/square'),

  // Uber Direct
  UBER_DIRECT_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  UBER_DIRECT_CLIENT_ID: z.string().optional().default(''),
  UBER_DIRECT_CLIENT_SECRET: z.string().optional().default(''),
  UBER_DIRECT_CUSTOMER_ID: z.string().optional().default(''),
  UBER_DIRECT_WEBHOOK_SECRET: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type AppEnv = typeof env;
