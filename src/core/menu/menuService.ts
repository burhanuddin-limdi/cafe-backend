import { providers } from '../../config/providers';
import { prisma } from '../../db/prisma';
import type { MenuItem } from '../../ports/types';

export interface MenuQueryOptions {
  category?: string;
  q?: string;
  includeOutOfStock?: boolean;
}

/**
 * Fetches menu from the active CatalogProvider (Square or Mock) and overlays
 * local stock zero-hiding rules from `stock_items`.
 */
export async function getCustomerMenu(
  storeId: string,
  options: MenuQueryOptions = {}
): Promise<{ provider: string; items: MenuItem[]; categories: { name: string; count: number }[] }> {
  const [rawItems, hiddenStock] = await Promise.all([
    providers.catalog.getMenu(storeId),
    prisma.stockItem.findMany({
      where: {
        storeId,
        hideInAppAtZero: true,
        onHand: { lte: 0 },
        externalCatalogId: { not: null },
      },
      select: { externalCatalogId: true },
    }),
  ]);

  const outOfStockIds = new Set(
    hiddenStock.map((s) => s.externalCatalogId).filter((id): id is string => Boolean(id))
  );

  const enriched = rawItems.map((item) => {
    const inStock = item.inStock && !outOfStockIds.has(item.id);
    return { ...item, inStock };
  });

  const visible = options.includeOutOfStock
    ? enriched
    : enriched.filter((item) => item.available && item.inStock);

  const categoryCounts = new Map<string, number>();
  for (const item of visible) {
    categoryCounts.set(item.category, (categoryCounts.get(item.category) ?? 0) + 1);
  }

  let filtered = visible;
  if (options.category && options.category.toLowerCase() !== 'all') {
    const cat = options.category.toLowerCase();
    filtered = filtered.filter((item) => item.category.toLowerCase() === cat);
  }

  if (options.q && options.q.trim()) {
    const query = options.q.trim().toLowerCase();
    filtered = filtered.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        (item.description?.toLowerCase().includes(query) ?? false) ||
        item.category.toLowerCase().includes(query)
    );
  }

  return {
    provider: providers.catalog.name,
    items: filtered,
    categories: Array.from(categoryCounts.entries()).map(([name, count]) => ({ name, count })),
  };
}
