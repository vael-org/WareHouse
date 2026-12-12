import express, { Router } from "express";
import { z } from "zod";
import { onlySent } from "../lib/patch.js";
import { prisma } from "../lib/prisma.js";
import { toAdminProduct } from "../dto/product.dto.js";
import { badRequest, notFound } from "../lib/errors.js";
import { broadcastCatalogChanged, broadcastStock } from "../lib/events.js";
import { Decimal, toCost } from "../lib/money.js";
import { logPriceChange, receiveStock, removeStock } from "../services/stock.service.js";
import type { Prisma, Product } from "../generated/prisma/client.js";

/** ADMIN ONLY (guarded in app.ts). Inventory CRUD, restock, adjustments, images, price history. */
const router = Router();

const money = z.number().min(0).max(9_999_999_999);

const baseFields = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).optional().nullable(),
  unit: z.string().trim().min(1).max(20).default("pcs"),
  purchaseUnit: z.string().trim().max(20).optional().nullable().transform((v) => v || null),
  unitsPerPurchaseUnit: z.number().int().min(1).max(100_000).default(1),
  lowStockThreshold: z.number().int().min(0).default(10),
  costPrice: money,
  sellingPrice: money,
  supplierId: z.number().int().positive().optional().nullable(),
});
const createSchema = baseFields.extend({ initialQuantity: z.number().int().min(0).default(0) });

// stock_quantity is deliberately NOT editable here: it may only change through
// restock / adjustment / count / sale / refund so every unit is in Stock_Logs.
const updateSchema = baseFields.partial().extend({ isActive: z.boolean().optional() });

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  supplierId: z.coerce.number().int().positive().optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  lowStockOnly: z.enum(["true", "false"]).optional(),
});

const idParam = (v: unknown) => z.coerce.number().int().positive().parse(v);
const withSupplier = { supplier: { select: { id: true, name: true } } } as const;

/** Units still expected on open purchase orders, per product. */
export async function onOrderMap(productIds?: number[]) {
  const rows = await prisma.$queryRaw<{ product_id: number; qty: bigint }[]>`
    SELECT l.product_id, SUM(l.quantity_ordered - l.quantity_received) AS qty
    FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.purchase_order_id
    WHERE o.status IN ('ORDERED', 'PARTIALLY_RECEIVED')
    GROUP BY l.product_id`;
  const m = new Map(rows.map((r) => [r.product_id, Number(r.qty)]));
  return productIds ? new Map(productIds.map((id) => [id, m.get(id) ?? 0])) : m;
}

router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const where: Prisma.ProductWhereInput = {};
  if (q.status !== "all") where.isActive = q.status === "active";
  if (q.category) where.category = q.category;
  if (q.supplierId) where.supplierId = q.supplierId;
  if (q.lowStockOnly === "true") where.stockQuantity = { lte: prisma.product.fields.lowStockThreshold };
  if (q.search) {
    where.OR = [
      { name: { contains: q.search, mode: "insensitive" } },
      { sku: { contains: q.search, mode: "insensitive" } },
    ];
  }
  const [products, onOrder] = await Promise.all([
    prisma.product.findMany({ where, include: withSupplier, orderBy: { name: "asc" } }),
    onOrderMap(),
  ]);
  res.json({ products: products.map((p) => toAdminProduct(p, { onOrder: onOrder.get(p.id) ?? 0 })) });
});

router.get("/low-stock", async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { isActive: true, stockQuantity: { lte: prisma.product.fields.lowStockThreshold } },
    include: withSupplier,
    orderBy: { stockQuantity: "asc" },
  });
  const onOrder = await onOrderMap();
  res.json({ count: products.length, products: products.map((p) => toAdminProduct(p, { onOrder: onOrder.get(p.id) ?? 0 })) });
});

router.get("/:id", async (req, res) => {
  const p = await prisma.product.findUnique({ where: { id: idParam(req.params.id) }, include: withSupplier });
  if (!p) throw notFound("Product not found");
  res.json({ product: toAdminProduct(p) });
});

router.post("/", async (req, res) => {
  const { initialQuantity, ...data } = createSchema.parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.create({ data: { ...data, stockQuantity: initialQuantity } });
    if (initialQuantity > 0) {
      await tx.stockLog.create({
        data: {
          productId: p.id, actionType: "PURCHASE_ADD", quantityChanged: initialQuantity, stockAfter: initialQuantity,
          costPriceAtTime: p.costPrice, performedByUserId: req.user!.id, note: "Initial stock",
        },
      });
    }
    return tx.product.findUniqueOrThrow({ where: { id: p.id }, include: withSupplier });
  });
  broadcastCatalogChanged();
  res.status(201).json({ product: toAdminProduct(product) });
});

/** Logs any cost/selling price difference between two product states. */
async function logEdits(tx: Prisma.TransactionClient, before: Product, after: Product, userId: number, source: "PRODUCT_EDIT" | "RESTOCK" | "IMPORT", note?: string) {
  await logPriceChange(tx, { productId: after.id, field: "COST", oldValue: before.costPrice, newValue: after.costPrice, source, userId, note });
  await logPriceChange(tx, { productId: after.id, field: "SELLING", oldValue: before.sellingPrice, newValue: after.sellingPrice, source, userId, note });
}
export { logEdits };

router.put("/:id", async (req, res) => {
  const id = idParam(req.params.id);
  const data = onlySent(updateSchema.parse(req.body), req.body);
  const product = await prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id } });
    if (!before) throw notFound("Product not found");
    const after = await tx.product.update({ where: { id }, data });
    await logEdits(tx, before, after, req.user!.id, "PRODUCT_EDIT", "Product edited");
    return tx.product.findUniqueOrThrow({ where: { id }, include: withSupplier });
  });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

/** Products are archived, never hard-deleted: sales history references them. */
router.delete("/:id", async (req, res) => {
  const product = await prisma.product.update({ where: { id: idParam(req.params.id) }, data: { isActive: false }, include: withSupplier });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

const restockSchema = z.object({
  quantity: z.number().int().positive().max(1_000_000), // base units
  unitCostPrice: money.optional(), // purchase cost per base unit; omitted = current average cost
  sellingPrice: money.optional(),
  note: z.string().trim().max(500).optional(),
});

/**
 * Quick purchase / restock entry (without a PO): +stock at the purchase cost,
 * cost price becomes the weighted average, PURCHASE_ADD log + price logs.
 */
router.post("/:id/restock", async (req, res) => {
  const id = idParam(req.params.id);
  const body = restockSchema.parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    const before = await tx.product.findUnique({ where: { id } });
    if (!before) throw notFound("Product not found");
    await receiveStock(tx, {
      productId: id,
      quantity: body.quantity,
      unitCost: body.unitCostPrice ?? before.costPrice,
      userId: req.user!.id,
      action: "PURCHASE_ADD",
      priceSource: "RESTOCK",
      note: body.note || null,
    });
    if (body.sellingPrice != null && !before.sellingPrice.eq(body.sellingPrice)) {
      await tx.product.update({ where: { id }, data: { sellingPrice: body.sellingPrice } });
      await logPriceChange(tx, {
        productId: id, field: "SELLING", oldValue: before.sellingPrice, newValue: new Decimal(body.sellingPrice),
        source: "RESTOCK", userId: req.user!.id, note: body.note,
      });
    }
    return tx.product.findUniqueOrThrow({ where: { id }, include: withSupplier });
  });
  broadcastStock([{ id: product.id, stockQuantity: product.stockQuantity }]);
  if (body.sellingPrice != null) broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

const adjustSchema = z.object({
  type: z.enum(["DAMAGE_ADJUSTMENT", "RETURN"]),
  quantity: z.number().int().positive().max(1_000_000),
  note: z.string().trim().min(3, "A reason is required for stock adjustments").max(500),
});

/** Damaged / expired / lost goods (-) or a manual return to stock (+). Reason is mandatory. */
router.post("/:id/adjust", async (req, res) => {
  const id = idParam(req.params.id);
  const body = adjustSchema.parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    if (body.type === "DAMAGE_ADJUSTMENT") {
      await removeStock(tx, { productId: id, quantity: body.quantity, userId: req.user!.id, action: "DAMAGE_ADJUSTMENT", note: body.note });
    } else {
      await receiveStock(tx, {
        productId: id, quantity: body.quantity, unitCost: 0, userId: req.user!.id, action: "RETURN",
        priceSource: "STOCK_RETURN", note: body.note, averageCost: false,
      });
    }
    return tx.product.findUniqueOrThrow({ where: { id }, include: withSupplier });
  });
  broadcastStock([{ id: product.id, stockQuantity: product.stockQuantity }]);
  res.json({ product: toAdminProduct(product) });
});

const logInclude = {
  performedBy: { select: { name: true } },
  sale: { select: { invoiceNumber: true } },
  refund: { select: { refundNumber: true } },
  purchaseOrder: { select: { poNumber: true } },
} as const;

router.get("/:id/logs", async (req, res) => {
  const id = idParam(req.params.id);
  if (!(await prisma.product.count({ where: { id } }))) throw badRequest("Product not found");
  const logs = await prisma.stockLog.findMany({ where: { productId: id }, include: logInclude, orderBy: { timestamp: "desc" }, take: 200 });
  res.json({ logs: logs.map(formatLog) });
});

router.get("/:id/price-logs", async (req, res) => {
  const id = idParam(req.params.id);
  const logs = await prisma.priceLog.findMany({
    where: { productId: id },
    include: { changedBy: { select: { name: true } } },
    orderBy: { timestamp: "desc" },
    take: 200,
  });
  res.json({ logs: logs.map(formatPriceLog) });
});

export function formatPriceLog(l: Prisma.PriceLogGetPayload<{ include: { changedBy: { select: { name: true } } } }> & { product?: { name: string; sku: string } }) {
  return {
    id: l.id,
    productId: l.productId,
    product: l.product,
    field: l.field,
    oldValue: toCost(l.oldValue),
    newValue: toCost(l.newValue),
    source: l.source,
    note: l.note,
    changedBy: l.changedBy.name,
    timestamp: l.timestamp,
  };
}

export function formatLog(
  l: Prisma.StockLogGetPayload<{ include: typeof logInclude }> & { product?: { name: string; sku: string } },
) {
  return {
    id: l.id,
    productId: l.productId,
    product: l.product,
    actionType: l.actionType,
    quantityChanged: l.quantityChanged,
    stockAfter: l.stockAfter,
    costPriceAtTime: toCost(l.costPriceAtTime),
    performedBy: l.performedBy.name,
    invoiceNumber: l.sale?.invoiceNumber ?? null,
    refundNumber: l.refund?.refundNumber ?? null,
    poNumber: l.purchaseOrder?.poNumber ?? null,
    note: l.note,
    timestamp: l.timestamp,
  };
}
export { logInclude };

const imageSchema = z.object({
  dataUrl: z.string().regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "Image must be a JPEG, PNG or WebP data URL"),
});

/** Upload / replace a product image (client resizes it first). Max 1 MB. */
router.put("/:id/image", express.json({ limit: "1.5mb" }), async (req, res) => {
  const id = idParam(req.params.id);
  const { dataUrl } = imageSchema.parse(req.body);
  const [meta, b64] = dataUrl.split(",");
  const data = Buffer.from(b64, "base64");
  if (data.length > 1024 * 1024) throw badRequest("Image is larger than 1 MB");
  const mime = meta.slice(5, meta.indexOf(";"));
  const product = await prisma.$transaction(async (tx) => {
    await tx.productImage.upsert({ where: { productId: id }, create: { productId: id, mime, data }, update: { mime, data } });
    return tx.product.update({ where: { id }, data: { imageVersion: new Date() }, include: withSupplier });
  });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

router.delete("/:id/image", async (req, res) => {
  const id = idParam(req.params.id);
  await prisma.productImage.deleteMany({ where: { productId: id } });
  const product = await prisma.product.update({ where: { id }, data: { imageVersion: null }, include: withSupplier });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

export default router;
