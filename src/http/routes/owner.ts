import { Router } from 'express';
import { env } from '../../config/env';
import { providers } from '../../config/providers';
import { asyncHandler } from '../../lib/errors';

export const ownerRouter = Router();

// TODO: Add staff auth + role middleware ('owner' | 'manager' | 'staff')

ownerRouter.get(
  '/orders',
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: list live orders filtered by status',
      status: req.query.status ?? 'all',
    });
  })
);

ownerRouter.post(
  '/orders/:id/status',
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: update order status (and book DeliveryProvider on ready for delivery orders)',
      orderId: req.params.id,
    });
  })
);

ownerRouter.post(
  '/pause',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: toggle stores.accepting_orders / paused_until' });
  })
);

ownerRouter.get(
  '/deliveries',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: list active & completed deliveries today' });
  })
);

ownerRouter.get(
  '/stock',
  asyncHandler(async (_req, res) => {
    const levels = await providers.inventory.getStockLevels(env.STORE_ID);
    res.json({
      provider: providers.inventory.name,
      levels,
      note: 'TODO: merge POS inventory counts with local stock_items thresholds & consumables',
    });
  })
);

ownerRouter.patch(
  '/stock/:id',
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: adjust stock count in local DB and sync to InventoryProvider if linked',
      stockItemId: req.params.id,
    });
  })
);

ownerRouter.get(
  '/club/settings',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: read club_settings from DB' });
  })
);

ownerRouter.patch(
  '/club/settings',
  asyncHandler(async (_req, res) => {
    res.status(501).json({ message: 'TODO: update bonus_pct, min/max top-up, and reward tiers' });
  })
);

ownerRouter.get(
  '/insights',
  asyncHandler(async (req, res) => {
    res.status(501).json({
      message: 'TODO: aggregate sales, channels, payment mix, refunds, fees & club KPIs',
      range: req.query.range ?? 'today',
    });
  })
);
