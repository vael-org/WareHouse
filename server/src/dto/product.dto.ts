import type { Product } from "../generated/prisma/client.js";
import { toMoney } from "../lib/money.js";

/**
 * Shopkeeper-safe product. Built from an explicit WHITELIST: adding a new
 * column to Product can never leak it to shopkeepers by accident.
 */
export function toPublicProduct(p: Product) {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    description: p.description,
    unit: p.unit,
    stockQuantity: p.stockQuantity,
    lowStockThreshold: p.lowStockThreshold,
    sellingPrice: toMoney(p.sellingPrice),
  };
}

/** Full admin view, including cost price and per-unit margin. */
export function toAdminProduct(p: Product) {
  const cost = toMoney(p.costPrice);
  const sell = toMoney(p.sellingPrice);
  return {
    ...toPublicProduct(p),
    isActive: p.isActive,
    costPrice: cost,
    unitProfit: toMoney(sell - cost),
    marginPercent: sell > 0 ? Math.round(((sell - cost) / sell) * 10000) / 100 : 0,
    inventoryValue: toMoney(p.costPrice.mul(p.stockQuantity)),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
