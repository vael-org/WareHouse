import type { Product } from "../generated/prisma/client.js";
import { toCost, toMoney } from "../lib/money.js";

export const imageUrl = (p: Pick<Product, "id" | "imageVersion">) =>
  p.imageVersion ? `/api/product-images/${p.id}?v=${p.imageVersion.getTime()}` : null;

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
    imageUrl: imageUrl(p),
  };
}

type AdminExtras = { supplier?: { id: number; name: string } | null; onOrder?: number };

/** Full admin view, including (weighted-average) cost price and margin. */
export function toAdminProduct(p: Product & { supplier?: { id: number; name: string } | null }, extras: AdminExtras = {}) {
  const cost = toCost(p.costPrice);
  const sell = toMoney(p.sellingPrice);
  return {
    ...toPublicProduct(p),
    isActive: p.isActive,
    costPrice: cost,
    unitProfit: toMoney(sell - cost),
    marginPercent: sell > 0 ? Math.round(((sell - cost) / sell) * 10000) / 100 : 0,
    inventoryValue: toMoney(p.costPrice.mul(p.stockQuantity)),
    purchaseUnit: p.purchaseUnit,
    unitsPerPurchaseUnit: p.unitsPerPurchaseUnit,
    supplierId: p.supplierId,
    supplier: extras.supplier ?? p.supplier ?? null,
    onOrder: extras.onOrder ?? 0,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
