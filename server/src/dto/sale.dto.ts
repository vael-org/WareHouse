import type { Prisma } from "../generated/prisma/client.js";
import { toMoney } from "../lib/money.js";

export const saleInclude = {
  items: { include: { product: { select: { id: true, sku: true, name: true, unit: true } } }, orderBy: { id: "asc" } },
  shopkeeper: { select: { id: true, name: true } },
} satisfies Prisma.SaleInclude;

export type SaleWithItems = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/** Receipt view - safe for shopkeepers (whitelist, no cost/profit). */
export function toPublicSale(s: SaleWithItems) {
  return {
    id: s.id,
    invoiceNumber: s.invoiceNumber,
    createdAt: s.createdAt,
    paymentMethod: s.paymentMethod,
    cashier: s.shopkeeper.name,
    subtotal: toMoney(s.subtotal),
    discountAmount: toMoney(s.discountAmount),
    taxAmount: toMoney(s.taxAmount),
    totalSellingAmount: toMoney(s.totalSellingAmount),
    amountTendered: s.amountTendered == null ? null : toMoney(s.amountTendered),
    changeDue: s.amountTendered == null ? null : toMoney(s.amountTendered.sub(s.totalSellingAmount)),
    items: s.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      sku: i.product.sku,
      name: i.product.name,
      unit: i.product.unit,
      quantitySold: i.quantitySold,
      unitSellingPrice: toMoney(i.unitSellingPrice),
      lineTotal: toMoney(i.unitSellingPrice.mul(i.quantitySold)),
    })),
  };
}

export function toAdminSale(s: SaleWithItems) {
  const pub = toPublicSale(s);
  return {
    ...pub,
    shopkeeperId: s.shopkeeperId,
    totalCostAmount: toMoney(s.totalCostAmount),
    totalProfit: toMoney(s.totalProfit),
    items: pub.items.map((item, idx) => {
      const raw = s.items[idx];
      return {
        ...item,
        unitCostPrice: toMoney(raw.unitCostPrice),
        lineProfit: toMoney(raw.unitSellingPrice.sub(raw.unitCostPrice).mul(raw.quantitySold)),
      };
    }),
  };
}
