import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { config } from "../config.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { Decimal, round2 } from "../lib/money.js";
import { docNumber } from "../lib/numbering.js";
import { getSettings } from "../lib/settings.js";
import { broadcastSalesChanged, broadcastStock } from "../lib/events.js";
import { saleInclude } from "../dto/sale.dto.js";
import { receiveStock } from "./stock.service.js";
import type { AuthUser } from "../middleware/auth.js";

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
  customerId: z.number().int().positive().optional(),
});

export type CreateSaleInput = z.infer<typeof createSaleSchema>;

/**
 * Atomic checkout. In ONE database transaction:
 *   0. Require the cashier's open shift (cash drawer) and apply the role's discount ceiling.
 *   1. Decrement stock with a conditional UPDATE (`... WHERE stock_quantity >= qty`).
 *      Postgres row locks make this race-free; rows are locked in ascending id order
 *      so concurrent carts cannot deadlock.
 *   2. Re-read the locked products for authoritative prices (client prices are ignored).
 *   3. Insert Sale + Sale_Items (cost and selling price snapshots).
 *   4. Insert one SALE_DEDUCT Stock_Log per product.
 * Any failure rolls back everything. After commit, live stock is pushed to all screens.
 */
export async function createSale(input: CreateSaleInput, user: AuthUser) {
  if (input.discountAmount != null && input.discountPercent != null) {
    throw badRequest("Provide either discountAmount or discountPercent, not both");
  }

  const qtyById = new Map<number, number>();
  for (const { productId, quantity } of input.items) {
    qtyById.set(productId, (qtyById.get(productId) ?? 0) + quantity);
  }
  const lines = [...qtyById.entries()].sort(([a], [b]) => a - b);
  const ids = lines.map(([id]) => id);
  const settings = await getSettings();

  const sale = await prisma.$transaction(async (tx) => {
    const shift = await tx.shift.findFirst({ where: { userId: user.id, status: "OPEN" } });
    if (!shift) throw conflict("Open a shift (cash drawer) before making sales");

    if (input.customerId != null && !(await tx.customer.count({ where: { id: input.customerId } }))) {
      throw badRequest("Customer not found");
    }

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

    const products = await tx.product.findMany({ where: { id: { in: ids } } });
    const byId = new Map(products.map((p) => [p.id, p]));

    let subtotal = new Decimal(0);
    let totalCost = new Decimal(0);
    for (const [productId, quantity] of lines) {
      const p = byId.get(productId)!;
      subtotal = subtotal.add(p.sellingPrice.mul(quantity));
      totalCost = totalCost.add(p.costPrice.mul(quantity));
    }
    totalCost = round2(totalCost);

    let discount = new Decimal(0);
    if (input.discountPercent != null) {
      discount = round2(subtotal.mul(input.discountPercent).div(100));
    } else if (input.discountAmount != null) {
      discount = round2(new Decimal(input.discountAmount));
    }
    if (discount.gt(subtotal)) throw badRequest("Discount cannot exceed the subtotal");

    // Per-role ceiling: shopkeepers are capped by the admin setting; admins are not.
    if (user.role === "SHOPKEEPER" && discount.gt(0)) {
      const max = settings.shopkeeperMaxDiscountPercent;
      const allowed = round2(subtotal.mul(max).div(100));
      if (discount.gt(allowed)) throw forbidden(`Discount is above your limit of ${max.toString()}% (max ${allowed.toFixed(2)})`);
    }

    const netSales = subtotal.sub(discount);
    const tax = round2(netSales.mul(config.taxRate));
    const total = netSales.add(tax);
    const profit = netSales.sub(totalCost);

    let tendered: Decimal | null = null;
    if (input.amountTendered != null) {
      tendered = round2(new Decimal(input.amountTendered));
      if (tendered.lt(total)) throw badRequest("Amount tendered is less than the total due");
    }

    const created = await tx.sale.create({
      data: {
        invoiceNumber: `PENDING-${crypto.randomUUID()}`,
        shopkeeperId: user.id,
        shiftId: shift.id,
        customerId: input.customerId ?? null,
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
            return { productId, quantitySold: quantity, unitSellingPrice: p.sellingPrice, unitCostPrice: p.costPrice };
          }),
        },
      },
    });

    const invoiceNumber = docNumber("INV", created.createdAt, created.id);

    await tx.stockLog.createMany({
      data: lines.map(([productId, quantity]) => {
        const p = byId.get(productId)!;
        return {
          productId,
          actionType: "SALE_DEDUCT" as const,
          quantityChanged: -quantity,
          stockAfter: p.stockQuantity,
          costPriceAtTime: p.costPrice,
          performedByUserId: user.id,
          saleId: created.id,
          note: `Sale ${invoiceNumber}`,
        };
      }),
    });

    const saved = await tx.sale.update({ where: { id: created.id }, data: { invoiceNumber }, include: saleInclude });
    return { saved, stock: products.map((p) => ({ id: p.id, stockQuantity: p.stockQuantity })) };
  });

  broadcastStock(sale.stock);
  broadcastSalesChanged();
  return sale.saved;
}

/** Locks the sale row so concurrent voids/refunds of the same sale are serialised. */
async function lockSale(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], saleId: number) {
  await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId} FOR UPDATE`;
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true, refunds: { include: { items: true } } } });
  if (!sale) throw notFound("Sale not found");
  return sale;
}

export const voidSchema = z.object({ reason: z.string().trim().min(3, "A reason is required").max(500) });

/**
 * Void (cancel) a sale made by mistake: every item goes back to stock at its
 * sale-time cost and the sale drops out of revenue. Admins can void any sale
 * that has no refunds; a shopkeeper can void only their own sale, and only
 * while the shift it was made in is still open.
 */
export async function voidSale(saleId: number, reason: string, user: AuthUser) {
  const result = await prisma.$transaction(async (tx) => {
    const sale = await lockSale(tx, saleId);
    if (user.role !== "ADMIN") {
      if (sale.shopkeeperId !== user.id) throw notFound("Sale not found");
      const open = await tx.shift.findFirst({ where: { userId: user.id, status: "OPEN" } });
      if (!open || sale.shiftId !== open.id) throw forbidden("You can only void sales from your current open shift");
    }
    if (sale.status === "VOIDED") throw conflict("Sale is already voided");
    if (sale.refunds.length) throw conflict("This sale has refunds; refund the remaining items instead of voiding");

    const stock: { id: number; stockQuantity: number }[] = [];
    for (const item of [...sale.items].sort((a, b) => a.productId - b.productId)) {
      const p = await receiveStock(tx, {
        productId: item.productId,
        quantity: item.quantitySold,
        unitCost: item.unitCostPrice,
        userId: user.id,
        action: "VOID_RESTOCK",
        priceSource: "STOCK_RETURN",
        note: `Void ${sale.invoiceNumber}: ${reason}`,
        links: { saleId: sale.id },
      });
      stock.push({ id: p.id, stockQuantity: p.stockQuantity });
    }
    const saved = await tx.sale.update({
      where: { id: sale.id },
      data: { status: "VOIDED", voidedAt: new Date(), voidedById: user.id, voidReason: reason },
      include: saleInclude,
    });
    return { saved, stock };
  });
  broadcastStock(result.stock);
  broadcastSalesChanged();
  return result.saved;
}

export const refundSchema = z.object({
  reason: z.string().trim().min(3, "A reason is required").max(500),
  items: z
    .array(
      z.object({
        saleItemId: z.number().int().positive(),
        quantity: z.number().int().positive(),
        restock: z.boolean().default(true), // false = damaged, do not return to shelf
      }),
    )
    .min(1),
});

/**
 * Refund (credit note) against a sale, full or partial. Reverses revenue, tax
 * and COGS in proportion to the items returned, sharing out the sale's
 * discount and tax rate. The refund that returns the last item takes exactly
 * the remainder, so refunds always sum to the original sale to the cent.
 * Restocked items come back at their sale-time cost (re-averaged).
 */
export async function refundSale(saleId: number, input: z.infer<typeof refundSchema>, user: AuthUser) {
  const result = await prisma.$transaction(async (tx) => {
    const sale = await lockSale(tx, saleId);
    if (sale.status === "VOIDED") throw conflict("A voided sale cannot be refunded");

    const refundedBefore = new Map<number, number>();
    for (const r of sale.refunds) for (const i of r.items) refundedBefore.set(i.saleItemId, (refundedBefore.get(i.saleItemId) ?? 0) + i.quantity);

    const merged = new Map<number, { quantity: number; restock: boolean }>();
    for (const l of input.items) {
      const prev = merged.get(l.saleItemId);
      merged.set(l.saleItemId, { quantity: (prev?.quantity ?? 0) + l.quantity, restock: prev ? prev.restock && l.restock : l.restock });
    }

    let gross = new Decimal(0);
    let cost = new Decimal(0);
    const lines = [...merged].map(([saleItemId, l]) => {
      const item = sale.items.find((i) => i.id === saleItemId);
      if (!item) throw badRequest(`Item #${saleItemId} is not on this sale`);
      const remaining = item.quantitySold - (refundedBefore.get(saleItemId) ?? 0);
      if (l.quantity > remaining) throw conflict(`Only ${remaining} of item #${saleItemId} can still be refunded`, { saleItemId, remaining });
      gross = gross.add(item.unitSellingPrice.mul(l.quantity));
      cost = cost.add(item.unitCostPrice.mul(l.quantity));
      return { item, ...l };
    });

    const saleNet = sale.subtotal.sub(sale.discountAmount);
    const completesSale = sale.items.every(
      (i) => i.quantitySold === (refundedBefore.get(i.id) ?? 0) + (merged.get(i.id)?.quantity ?? 0),
    );

    let net: Decimal, tax: Decimal;
    if (completesSale) {
      const sum = (k: "netAmount" | "taxAmount" | "costAmount") => sale.refunds.reduce((a, r) => a.add(r[k]), new Decimal(0));
      net = saleNet.sub(sum("netAmount"));
      tax = sale.taxAmount.sub(sum("taxAmount"));
      cost = sale.totalCostAmount.sub(sum("costAmount"));
    } else {
      net = sale.subtotal.gt(0) ? round2(gross.mul(saleNet).div(sale.subtotal)) : new Decimal(0);
      tax = saleNet.gt(0) ? round2(net.mul(sale.taxAmount).div(saleNet)) : new Decimal(0);
      cost = round2(cost);
    }
    const total = net.add(tax);

    // Cash refunds come out of the processing user's open drawer, if they have one.
    const shift = sale.paymentMethod === "CASH" ? await tx.shift.findFirst({ where: { userId: user.id, status: "OPEN" } }) : null;

    const created = await tx.refund.create({
      data: {
        refundNumber: `PENDING-${crypto.randomUUID()}`,
        saleId: sale.id,
        processedById: user.id,
        shiftId: shift?.id ?? null,
        reason: input.reason,
        paymentMethod: sale.paymentMethod,
        netAmount: net,
        taxAmount: tax,
        totalAmount: total,
        costAmount: cost,
        profitAmount: net.sub(cost),
        items: {
          create: lines.map((l) => ({
            saleItemId: l.item.id,
            productId: l.item.productId,
            quantity: l.quantity,
            unitSellingPrice: l.item.unitSellingPrice,
            unitCostPrice: l.item.unitCostPrice,
            restocked: l.restock,
          })),
        },
      },
    });
    const refundNumber = docNumber("RF", created.createdAt, created.id);
    await tx.refund.update({ where: { id: created.id }, data: { refundNumber } });

    const stock: { id: number; stockQuantity: number }[] = [];
    for (const l of lines.filter((x) => x.restock).sort((a, b) => a.item.productId - b.item.productId)) {
      const p = await receiveStock(tx, {
        productId: l.item.productId,
        quantity: l.quantity,
        unitCost: l.item.unitCostPrice,
        userId: user.id,
        action: "REFUND_RESTOCK",
        priceSource: "STOCK_RETURN",
        note: `Refund ${refundNumber} for ${sale.invoiceNumber}`,
        links: { refundId: created.id, saleId: sale.id },
      });
      stock.push({ id: p.id, stockQuantity: p.stockQuantity });
    }

    const saved = await tx.sale.findUniqueOrThrow({ where: { id: sale.id }, include: saleInclude });
    return { saved, stock, refundId: created.id };
  });
  broadcastStock(result.stock);
  broadcastSalesChanged();
  return result;
}
