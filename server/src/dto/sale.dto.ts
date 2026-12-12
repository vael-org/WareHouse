import type { Prisma } from "../generated/prisma/client.js";
import { toCost, toMoney } from "../lib/money.js";

export const saleInclude = {
  items: { include: { product: { select: { id: true, sku: true, name: true, unit: true } } }, orderBy: { id: "asc" } },
  shopkeeper: { select: { id: true, name: true } },
  voidedBy: { select: { name: true } },
  customer: { select: { id: true, name: true, phone: true } },
  refunds: {
    include: { items: true, processedBy: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.SaleInclude;

export type SaleWithItems = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/** Receipt view - safe for shopkeepers (whitelist, no cost/profit). */
export function toPublicSale(s: SaleWithItems) {
  const refunded = new Map<number, number>();
  for (const r of s.refunds) for (const i of r.items) refunded.set(i.saleItemId, (refunded.get(i.saleItemId) ?? 0) + i.quantity);
  const refundTotal = s.refunds.reduce((a, r) => a + toMoney(r.totalAmount), 0);
  return {
    id: s.id,
    invoiceNumber: s.invoiceNumber,
    createdAt: s.createdAt,
    status: s.status,
    paymentMethod: s.paymentMethod,
    cashier: s.shopkeeper.name,
    shopkeeperId: s.shopkeeperId,
    shiftId: s.shiftId,
    customer: s.customer,
    subtotal: toMoney(s.subtotal),
    discountAmount: toMoney(s.discountAmount),
    taxAmount: toMoney(s.taxAmount),
    totalSellingAmount: toMoney(s.totalSellingAmount),
    amountTendered: s.amountTendered == null ? null : toMoney(s.amountTendered),
    changeDue: s.amountTendered == null ? null : toMoney(s.amountTendered.sub(s.totalSellingAmount)),
    voidedAt: s.voidedAt,
    voidedBy: s.voidedBy?.name ?? null,
    voidReason: s.voidReason,
    refundedAmount: toMoney(refundTotal),
    items: s.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      sku: i.product.sku,
      name: i.product.name,
      unit: i.product.unit,
      quantitySold: i.quantitySold,
      quantityRefunded: refunded.get(i.id) ?? 0,
      unitSellingPrice: toMoney(i.unitSellingPrice),
      lineTotal: toMoney(i.unitSellingPrice.mul(i.quantitySold)),
    })),
    refunds: s.refunds.map((r) => ({
      id: r.id,
      refundNumber: r.refundNumber,
      createdAt: r.createdAt,
      processedBy: r.processedBy.name,
      reason: r.reason,
      paymentMethod: r.paymentMethod,
      netAmount: toMoney(r.netAmount),
      taxAmount: toMoney(r.taxAmount),
      totalAmount: toMoney(r.totalAmount),
      items: r.items.map((i) => ({ saleItemId: i.saleItemId, quantity: i.quantity, restocked: i.restocked })),
    })),
  };
}

export function toAdminSale(s: SaleWithItems) {
  const pub = toPublicSale(s);
  return {
    ...pub,
    totalCostAmount: toMoney(s.totalCostAmount),
    totalProfit: toMoney(s.totalProfit),
    items: pub.items.map((item, idx) => {
      const raw = s.items[idx];
      return {
        ...item,
        unitCostPrice: toCost(raw.unitCostPrice),
        lineProfit: toMoney(raw.unitSellingPrice.sub(raw.unitCostPrice).mul(raw.quantitySold)),
      };
    }),
    refunds: pub.refunds.map((r, idx) => ({
      ...r,
      costAmount: toMoney(s.refunds[idx].costAmount),
      profitAmount: toMoney(s.refunds[idx].profitAmount),
    })),
  };
}
