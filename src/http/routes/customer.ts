import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env';
import { providers } from '../../config/providers';
import { asyncHandler } from '../../lib/errors';

export const customerRouter = Router();

/**
 * GET /api/v1/menu
 * Reads menu from whichever CatalogProvider is configured ('square' or 'mock').
 */
customerRouter.get(
  '/menu',
  asyncHandler(async (_req, res) => {
    const items = await providers.catalog.getMenu(env.STORE_ID);
    res.json({
      provider: providers.catalog.name,
      items: items.filter((item) => item.available && item.inStock),
    });
  })
);

const quoteSchema = z.object({
  dropoff: z.object({
    streetAddress: z.array(z.string().min(1)).min(1),
    city: z.string().min(1).default('Liverpool'),
    postcode: z.string().min(3),
    country: z.string().length(2).default('GB'),
  }),
});

/**
 * POST /api/v1/delivery/quote
 * Gets a live delivery quote from the configured DeliveryProvider ('uber_direct' or 'mock').
 */
customerRouter.post(
  '/delivery/quote',
  asyncHandler(async (req, res) => {
    const parsed = quoteSchema.parse(req.body);
    const quote = await providers.delivery.getQuote({
      pickup: {
        streetAddress: ['15 Cleveland Square'],
        city: 'Liverpool',
        postcode: 'L1 5BE',
        country: 'GB',
      },
      dropoff: parsed.dropoff,
    });
    res.json(quote);
  })
);

// Placeholders ready for business logic implementation
customerRouter.post(
  '/orders',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: create order in DB + POS provider' });
  })
);

customerRouter.post(
  '/orders/:id/pay',
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: charge via PaymentProvider or internal wallet ledger, award stamps',
      orderId: req.params.id,
    });
  })
);

customerRouter.get(
  '/me/club',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: return wallet balance, recent ledger, stamps & tiers' });
  })
);

customerRouter.post(
  '/wallet/topup',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: charge top-up via PaymentProvider + append bonus credit' });
  })
);

customerRouter.post(
  '/rewards/claim',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: validate stamp tier & attach free item to cart/order' });
  })
);
