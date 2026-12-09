import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { config } from "../config.js";
import { badRequest, conflict } from "../lib/errors.js";
import { Decimal } from "../lib/money.js";
import { broadcastStock } from "../lib/events.js";
import { saleInclude } from "../dto/sale.dto.js";

export const createSaleSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantity: z.number().int().positive().max(100_000),
      }),
    )
    .min(1, "Cart is empty")
    .max(500),
  paymentMethod: z.enum(["CASH", "CARD", "DIGITAL"]),
  // Either a flat discount or a percentage (not both).
  discountAmount: z.number().min(0).optional(),
  discountPercent: z.number().min(0).max(100).optional(),
  amountTendered: z.number().min(0).optional(),
});

export type CreateSaleInput = z.infer<typeof createSaleSchema>;

/**
 * Atomic checkout. In ONE database transaction:
 *   1. Decrement stock for every line with a conditional UPDATE
 *      (`... WHERE stock_quantity >= qty`). Postgres row locks make this
 *      race-free: two cashiers selling the last unit simultaneously -> exactly one
 *      succeeds, the other gets 409. Rows are locked in ascending product id order
 *      to avoid deadlocks between concurrent carts.
 *   2. Re-read the (now locked) products to get the authoritative prices. Prices
 *      sent by the client are NEVER trusted.
 *   3. Insert Sale + Sale_Items (with cost/selling price snapshots).
 *   4. Insert one SALE_DEDUCT Stock_Log per product.
 * Any failure rolls back everything. After commit, live stock is pushed to all
 * connected screens over SSE.
 */
export async function createSale(input: CreateSaleInput, userId: number) {
  if (input.discountAmount != null && input.discountPercent != null) {
    throw badRequest("Provide either discountAmount or discountPercent, not both");
  }

  // Merge duplicate lines and sort by id (consistent lock order).
  const qtyById = new Map<number, number>();
  for (const { productId, quantity } of input.items) {
    qtyById.set(productId, (qtyById.get(productId) ?? 0) + quantity);
  }
  const lines = [...qtyById.entries()].sort(([a], [b]) => a - b);
  const ids = lines.map(([id]) => id);

  const sale = await prisma.$transaction(async (tx) => {
    // 1. Conditional decrement - the overselling guard.
    for (const [productId, quantity] of lines) {
      const res = await tx.product.updateMany({
        where: { id: productId, isActive: true, stockQuantity: { gte: quantity } },
        data: { stockQuantity: { decrement: quantity } },
      });
      if (res.count === 0) {
        const p = await tx.product.findUnique({
          where: { id: productId },
          select: { name: true, stockQuantity: true, isActive: true },
        });
        if (!p || !p.isActive) throw badRequest(`Product #${productId} is not available for sale`);
        throw conflict(`Insufficient stock for "${p.name}"`, {
          productId,
          requested: quantity,
          available: p.stockQuantity,
        });
      }
    }

    // 2. Authoritative prices from the locked rows.
    const products = await tx.product.findMany({ where: { id: { in: ids } } });
    const byId = new Map(products.map((p) => [p.id, p]));

    let subtotal = new Decimal(0);
    let totalCost = new Decimal(0);
    for (const [productId, quantity] of lines) {
      const p = byId.get(productId)!;
      subtotal = subtotal.add(p.sellingPrice.mul(quantity));
      totalCost = totalCost.add(p.costPrice.mul(quantity));
    }

    let discount = new Decimal(0);
    if (input.discountPercent != null) {
      discount = subtotal.mul(input.discountPercent).div(100).toDecimalPlaces(2);
    } else if (input.discountAmount != null) {
      discount = new Decimal(input.discountAmount).toDecimalPlaces(2);
    }
    if (discount.gt(subtotal)) throw badRequest("Discount cannot exceed the subtotal");

    const netSales = subtotal.sub(discount); // revenue (excludes tax collected)
    const tax = netSales.mul(config.taxRate).toDecimalPlaces(2);
    const total = netSales.add(tax);
    const profit = netSales.sub(totalCost);

    let tendered: Decimal | null = null;
    if (input.amountTendered != null) {
      tendered = new Decimal(input.amountTendered).toDecimalPlaces(2);
      if (tendered.lt(total)) throw badRequest("Amount tendered is less than the total due");
    }

    // 3. Sale + line items.
    const created = await tx.sale.create({
      data: {
        invoiceNumber: `PENDING-${crypto.randomUUID()}`,
        shopkeeperId: userId,
        subtotal,
        discountAmount: discount,
        taxAmount: tax,
        totalSellingAmount: total,
        totalCostAmount: totalCost,
        totalProfit: profit,
        paymentMethod: input.paymentMethod,
        amountTendered: tendered,
        items: {
          create: lines.map(([productId, quantity]) => {
            const p = byId.get(productId)!;
            return {
              productId,
              quantitySold: quantity,
              unitSellingPrice: p.sellingPrice,
              unitCostPrice: p.costPrice,
            };
          }),
        },
      },
    });

    const ymd = created.createdAt.toISOString().slice(0, 10).replaceAll("-", "");
    const invoiceNumber = `INV-${ymd}-${String(created.id).padStart(6, "0")}`;

    // 4. Audit trail.
    await tx.stockLog.createMany({
      data: lines.map(([productId, quantity]) => {
        const p = byId.get(productId)!;
        return {
          productId,
          actionType: "SALE_DEDUCT" as const,
          quantityChanged: -quantity,
          stockAfter: p.stockQuantity,
          costPriceAtTime: p.costPrice,
          performedByUserId: userId,
          saleId: created.id,
          note: `Sale ${invoiceNumber}`,
        };
      }),
    });

    const saved = await tx.sale.update({
      where: { id: created.id },
      data: { invoiceNumber },
      include: saleInclude,
    });
    return { saved, stock: products.map((p) => ({ id: p.id, stockQuantity: p.stockQuantity })) };
  });

  broadcastStock(sale.stock);
  return sale.saved;
}
