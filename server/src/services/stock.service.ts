import type { Prisma, PriceChangeSource, StockActionType } from "../generated/prisma/client.js";
import { conflict, notFound } from "../lib/errors.js";
import { Decimal, round4 } from "../lib/money.js";

type Tx = Prisma.TransactionClient;
type Links = { saleId?: number; refundId?: number; purchaseOrderId?: number; stockCountId?: number };

/** Locks a product row for the rest of the transaction and returns its stock and cost. */
export async function lockProduct(tx: Tx, productId: number) {
  const rows = await tx.$queryRaw<{ id: number; stock_quantity: number; cost_price: Prisma.Decimal; name: string }[]>`
    SELECT id, stock_quantity, cost_price, name FROM products WHERE id = ${productId} FOR UPDATE`;
  if (!rows[0]) throw notFound(`Product #${productId} not found`);
  return { id: rows[0].id, stock: rows[0].stock_quantity, cost: new Decimal(rows[0].cost_price), name: rows[0].name };
}

export async function logPriceChange(
  tx: Tx,
  p: { productId: number; field: "COST" | "SELLING"; oldValue: Prisma.Decimal; newValue: Prisma.Decimal; source: PriceChangeSource; userId: number; note?: string },
) {
  if (round4(p.oldValue).eq(round4(p.newValue))) return;
  await tx.priceLog.create({
    data: {
      productId: p.productId,
      field: p.field,
      oldValue: p.oldValue,
      newValue: p.newValue,
      source: p.source,
      changedById: p.userId,
      note: p.note ?? null,
    },
  });
}

/**
 * Every inflow of stock goes through here. The product's cost becomes the
 * weighted (moving) average:
 *     (stock x currentCost + qty x unitCost) / (stock + qty)
 * so inventory value stays true when suppliers change prices. Writes the stock
 * log and, if the average moved, a price log.
 */
export async function receiveStock(
  tx: Tx,
  a: {
    productId: number;
    quantity: number;
    unitCost: Prisma.Decimal | number;
    userId: number;
    action: Extract<StockActionType, "PURCHASE_ADD" | "RETURN" | "COUNT_ADJUSTMENT" | "REFUND_RESTOCK" | "VOID_RESTOCK">;
    priceSource: PriceChangeSource;
    note?: string | null;
    links?: Links;
    averageCost?: boolean; // false for zero-cost corrections such as a manual RETURN or a count surplus
  },
) {
  const p = await lockProduct(tx, a.productId);
  const unitCost = new Decimal(a.unitCost);
  const newStock = p.stock + a.quantity;
  const newCost =
    a.averageCost === false ? p.cost
    : p.stock <= 0 ? round4(unitCost)
    : round4(p.cost.mul(p.stock).add(unitCost.mul(a.quantity)).div(newStock));

  const product = await tx.product.update({
    where: { id: a.productId },
    data: { stockQuantity: newStock, costPrice: newCost },
  });
  await tx.stockLog.create({
    data: {
      productId: a.productId,
      actionType: a.action,
      quantityChanged: a.quantity,
      stockAfter: newStock,
      costPriceAtTime: a.averageCost === false ? p.cost : unitCost,
      performedByUserId: a.userId,
      note: a.note ?? null,
      ...a.links,
    },
  });
  await logPriceChange(tx, {
    productId: a.productId, field: "COST", oldValue: p.cost, newValue: newCost, source: a.priceSource, userId: a.userId,
    note: a.note ?? undefined,
  });
  return product;
}

/** Removes stock (damage, count shortfall). Refuses to go below zero. Cost is unchanged. */
export async function removeStock(
  tx: Tx,
  a: { productId: number; quantity: number; userId: number; action: "DAMAGE_ADJUSTMENT" | "COUNT_ADJUSTMENT"; note?: string | null; links?: Links },
) {
  const p = await lockProduct(tx, a.productId);
  if (p.stock < a.quantity) throw conflict(`Cannot remove ${a.quantity} of "${p.name}"; only ${p.stock} in stock`);
  const product = await tx.product.update({ where: { id: a.productId }, data: { stockQuantity: p.stock - a.quantity } });
  await tx.stockLog.create({
    data: {
      productId: a.productId,
      actionType: a.action,
      quantityChanged: -a.quantity,
      stockAfter: product.stockQuantity,
      costPriceAtTime: p.cost,
      performedByUserId: a.userId,
      note: a.note ?? null,
      ...a.links,
    },
  });
  return product;
}
