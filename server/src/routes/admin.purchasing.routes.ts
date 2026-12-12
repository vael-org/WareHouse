import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { Decimal, toCost, toMoney } from "../lib/money.js";
import { docNumber } from "../lib/numbering.js";
import { broadcastStock } from "../lib/events.js";
import { receiveStock } from "../services/stock.service.js";
import { onOrderMap } from "./admin.products.routes.js";
import type { Prisma } from "../generated/prisma/client.js";

/**
 * ADMIN ONLY. Purchase orders: Draft -> Ordered -> Partly received -> Closed
 * (or Cancelled). Receiving writes PURCHASE_ADD logs and re-averages cost.
 */
const router = Router();
const idParam = (v: unknown) => z.coerce.number().int().positive().parse(v);

const poInclude = {
  supplier: { select: { id: true, name: true, leadTimeDays: true } },
  createdBy: { select: { name: true } },
  lines: {
    include: { product: { select: { id: true, sku: true, name: true, unit: true, purchaseUnit: true, unitsPerPurchaseUnit: true, stockQuantity: true } } },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.PurchaseOrderInclude;

function toPO(po: Prisma.PurchaseOrderGetPayload<{ include: typeof poInclude }>) {
  const total = po.lines.reduce((a, l) => a.add(l.unitCost.mul(l.quantityOrdered)), new Decimal(0));
  const received = po.lines.reduce((a, l) => a.add(l.unitCost.mul(l.quantityReceived)), new Decimal(0));
  return {
    id: po.id,
    poNumber: po.poNumber,
    status: po.status,
    supplier: po.supplier,
    expectedDate: po.expectedDate,
    notes: po.notes,
    createdBy: po.createdBy.name,
    createdAt: po.createdAt,
    orderedAt: po.orderedAt,
    closedAt: po.closedAt,
    totalCost: toMoney(total),
    receivedCost: toMoney(received),
    lines: po.lines.map((l) => ({
      id: l.id,
      productId: l.productId,
      product: l.product,
      quantityOrdered: l.quantityOrdered,
      quantityReceived: l.quantityReceived,
      quantityOutstanding: l.quantityOrdered - l.quantityReceived,
      unitCost: toCost(l.unitCost),
      lineTotal: toMoney(l.unitCost.mul(l.quantityOrdered)),
    })),
  };
}

const lineSchema = z.object({
  productId: z.number().int().positive(),
  quantityOrdered: z.number().int().positive().max(10_000_000), // base units
  unitCost: z.number().min(0).max(9_999_999), // per base unit
});
const poSchema = z.object({
  supplierId: z.number().int().positive(),
  expectedDate: z.coerce.date().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  lines: z.array(lineSchema).min(1).max(500),
});

function checkUniqueLines(lines: { productId: number }[]) {
  if (new Set(lines.map((l) => l.productId)).size !== lines.length) throw badRequest("Each product may appear only once on a purchase order");
}

router.get("/", async (req, res) => {
  const q = z
    .object({
      status: z.enum(["DRAFT", "ORDERED", "PARTIALLY_RECEIVED", "CLOSED", "CANCELLED", "OPEN"]).optional(),
      supplierId: z.coerce.number().int().positive().optional(),
    })
    .parse(req.query);
  const where: Prisma.PurchaseOrderWhereInput = {};
  if (q.status === "OPEN") where.status = { in: ["DRAFT", "ORDERED", "PARTIALLY_RECEIVED"] };
  else if (q.status) where.status = q.status;
  if (q.supplierId) where.supplierId = q.supplierId;
  const pos = await prisma.purchaseOrder.findMany({ where, include: poInclude, orderBy: { createdAt: "desc" }, take: 200 });
  res.json({ purchaseOrders: pos.map(toPO) });
});

router.get("/:id", async (req, res) => {
  const po = await prisma.purchaseOrder.findUnique({ where: { id: idParam(req.params.id) }, include: poInclude });
  if (!po) throw notFound("Purchase order not found");
  res.json({ purchaseOrder: toPO(po) });
});

router.post("/", async (req, res) => {
  const body = poSchema.parse(req.body);
  checkUniqueLines(body.lines);
  const po = await prisma.$transaction(async (tx) => {
    const created = await tx.purchaseOrder.create({
      data: {
        poNumber: `PENDING-${crypto.randomUUID()}`,
        supplierId: body.supplierId,
        expectedDate: body.expectedDate ?? null,
        notes: body.notes ?? null,
        createdById: req.user!.id,
        lines: { create: body.lines },
      },
    });
    return tx.purchaseOrder.update({
      where: { id: created.id },
      data: { poNumber: docNumber("PO", created.createdAt, created.id) },
      include: poInclude,
    });
  });
  res.status(201).json({ purchaseOrder: toPO(po) });
});

/** Edit a draft (lines are replaced wholesale). */
router.put("/:id", async (req, res) => {
  const id = idParam(req.params.id);
  const body = poSchema.parse(req.body);
  checkUniqueLines(body.lines);
  const po = await prisma.$transaction(async (tx) => {
    const current = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!current) throw notFound("Purchase order not found");
    if (current.status !== "DRAFT") throw conflict("Only draft purchase orders can be edited");
    await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: id } });
    return tx.purchaseOrder.update({
      where: { id },
      data: { supplierId: body.supplierId, expectedDate: body.expectedDate ?? null, notes: body.notes ?? null, lines: { create: body.lines } },
      include: poInclude,
    });
  });
  res.json({ purchaseOrder: toPO(po) });
});

async function transition(id: number, from: string[], data: Prisma.PurchaseOrderUpdateInput, message: string) {
  const r = await prisma.purchaseOrder.updateMany({ where: { id, status: { in: from as never } }, data: data as never });
  if (!r.count) {
    if (!(await prisma.purchaseOrder.count({ where: { id } }))) throw notFound("Purchase order not found");
    throw conflict(message);
  }
  return toPO(await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include: poInclude }));
}

router.post("/:id/order", async (req, res) => {
  res.json({ purchaseOrder: await transition(idParam(req.params.id), ["DRAFT"], { status: "ORDERED", orderedAt: new Date() }, "Only drafts can be marked as ordered") });
});

/** Close short: accept that the rest won't arrive. */
router.post("/:id/close", async (req, res) => {
  res.json({
    purchaseOrder: await transition(idParam(req.params.id), ["ORDERED", "PARTIALLY_RECEIVED"], { status: "CLOSED", closedAt: new Date() }, "Only ordered purchase orders can be closed"),
  });
});

router.post("/:id/cancel", async (req, res) => {
  const id = idParam(req.params.id);
  const received = await prisma.purchaseOrderLine.aggregate({ where: { purchaseOrderId: id }, _sum: { quantityReceived: true } });
  if ((received._sum.quantityReceived ?? 0) > 0) throw conflict("Goods have been received against this order; close it instead of cancelling");
  res.json({ purchaseOrder: await transition(id, ["DRAFT", "ORDERED"], { status: "CANCELLED", closedAt: new Date() }, "This purchase order can no longer be cancelled") });
});

const receiveSchema = z.object({
  lines: z.array(z.object({ lineId: z.number().int().positive(), quantity: z.number().int().min(0).max(10_000_000) })).min(1),
  note: z.string().trim().max(500).optional(),
});

/**
 * Receive a delivery (full or partial). Each line received adds stock at the
 * PO line's unit cost (cost price re-averaged) and writes a PURCHASE_ADD log
 * linked to the PO. The PO moves to PARTIALLY_RECEIVED or CLOSED automatically.
 */
router.post("/:id/receive", async (req, res) => {
  const id = idParam(req.params.id);
  const body = receiveSchema.parse(req.body);
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) throw notFound("Purchase order not found");
    if (po.status !== "ORDERED" && po.status !== "PARTIALLY_RECEIVED") throw conflict("Only ordered purchase orders can be received");

    const stock: { id: number; stockQuantity: number }[] = [];
    const wanted = body.lines.filter((l) => l.quantity > 0);
    if (!wanted.length) throw badRequest("Enter at least one received quantity");
    const sorted = wanted
      .map((l) => ({ ...l, line: po.lines.find((x) => x.id === l.lineId) }))
      .sort((a, b) => (a.line?.productId ?? 0) - (b.line?.productId ?? 0));

    for (const r of sorted) {
      if (!r.line) throw badRequest(`Line #${r.lineId} is not on this purchase order`);
      const outstanding = r.line.quantityOrdered - r.line.quantityReceived;
      if (r.quantity > outstanding) throw conflict(`Only ${outstanding} still outstanding on line #${r.lineId}`, { lineId: r.lineId, outstanding });
      await tx.purchaseOrderLine.update({ where: { id: r.line.id }, data: { quantityReceived: { increment: r.quantity } } });
      const p = await receiveStock(tx, {
        productId: r.line.productId,
        quantity: r.quantity,
        unitCost: r.line.unitCost,
        userId: req.user!.id,
        action: "PURCHASE_ADD",
        priceSource: "PO_RECEIPT",
        note: [`Received on ${po.poNumber}`, body.note].filter(Boolean).join(" - "),
        links: { purchaseOrderId: po.id },
      });
      stock.push({ id: p.id, stockQuantity: p.stockQuantity });
    }

    const lines = await tx.purchaseOrderLine.findMany({ where: { purchaseOrderId: id } });
    const complete = lines.every((l) => l.quantityReceived >= l.quantityOrdered);
    await tx.purchaseOrder.update({
      where: { id },
      data: complete ? { status: "CLOSED", closedAt: new Date() } : { status: "PARTIALLY_RECEIVED" },
    });
    return { stock, po: await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: poInclude }) };
  });
  broadcastStock(result.stock);
  res.json({ purchaseOrder: toPO(result.po) });
});

export default router;

// ---------------------------------------------------------------------------
// Reorder suggestions
// ---------------------------------------------------------------------------
export const reorderRouter = Router();

/**
 * For every active product at or below its low-stock threshold:
 *   target    = max(2 x threshold, threshold + avg daily sales (30 d) x (lead time + 14 days))
 *   suggested = target - stock - already on order, rounded up to whole purchase units
 * Grouped by primary supplier so each group can become one draft PO.
 */
reorderRouter.get("/", async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { isActive: true, stockQuantity: { lte: prisma.product.fields.lowStockThreshold } },
    include: { supplier: { select: { id: true, name: true, leadTimeDays: true } } },
    orderBy: { name: "asc" },
  });
  const since = new Date(Date.now() - 30 * 86400_000);
  const sold = products.length
    ? await prisma.$queryRaw<{ product_id: number; qty: bigint }[]>`
        SELECT si.product_id, SUM(si.quantity_sold) AS qty
        FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.status = 'COMPLETED' AND s.created_at >= ${since} AND si.product_id = ANY(${products.map((p) => p.id)}::int[])
        GROUP BY si.product_id`
    : [];
  const soldMap = new Map(sold.map((r) => [r.product_id, Number(r.qty)]));
  const onOrder = await onOrderMap(products.map((p) => p.id));

  const items = products.map((p) => {
    const lead = p.supplier?.leadTimeDays ?? 7;
    const avgDaily = (soldMap.get(p.id) ?? 0) / 30;
    const target = Math.max(2 * p.lowStockThreshold, p.lowStockThreshold + avgDaily * (lead + 14));
    let suggested = Math.max(0, Math.ceil(target - p.stockQuantity - (onOrder.get(p.id) ?? 0)));
    const pack = p.unitsPerPurchaseUnit;
    if (pack > 1 && suggested > 0) suggested = Math.ceil(suggested / pack) * pack;
    return {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      unit: p.unit,
      purchaseUnit: p.purchaseUnit,
      unitsPerPurchaseUnit: pack,
      stockQuantity: p.stockQuantity,
      lowStockThreshold: p.lowStockThreshold,
      onOrder: onOrder.get(p.id) ?? 0,
      avgDailySales: Math.round(avgDaily * 100) / 100,
      leadTimeDays: lead,
      suggestedQuantity: suggested,
      unitCost: toCost(p.costPrice),
      supplier: p.supplier ? { id: p.supplier.id, name: p.supplier.name } : null,
    };
  });

  const groups = new Map<string, { supplier: { id: number; name: string } | null; items: typeof items }>();
  for (const it of items) {
    const key = it.supplier ? String(it.supplier.id) : "none";
    if (!groups.has(key)) groups.set(key, { supplier: it.supplier, items: [] });
    groups.get(key)!.items.push(it);
  }
  res.json({ groups: [...groups.values()] });
});
