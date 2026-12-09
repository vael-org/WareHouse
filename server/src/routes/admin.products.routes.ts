import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { toAdminProduct } from "../dto/product.dto.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { broadcastCatalogChanged, broadcastStock } from "../lib/events.js";
import { Decimal } from "../lib/money.js";
import type { Prisma } from "../generated/prisma/client.js";

/** ADMIN ONLY (guarded in app.ts). Inventory CRUD, restock, adjustments, low-stock alerts. */
const router = Router();

const money = z.number().min(0).max(9_999_999_999);

const createSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(100),
  description: z.string().trim().max(2000).optional().nullable(),
  unit: z.string().trim().min(1).max(20).default("pcs"),
  initialQuantity: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).default(10),
  costPrice: money,
  sellingPrice: money,
});

// stock_quantity is deliberately NOT editable here: it may only change through
// restock / adjustment / sale so that every unit is accounted for in Stock_Logs.
const updateSchema = createSchema
  .omit({ initialQuantity: true })
  .partial()
  .extend({ isActive: z.boolean().optional() });

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  lowStockOnly: z.enum(["true", "false"]).optional(),
});

const idParam = (v: unknown) => z.coerce.number().int().positive().parse(v);

router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const where: Prisma.ProductWhereInput = {};
  if (q.status !== "all") where.isActive = q.status === "active";
  if (q.category) where.category = q.category;
  if (q.lowStockOnly === "true") where.stockQuantity = { lte: prisma.product.fields.lowStockThreshold };
  if (q.search) {
    where.OR = [
      { name: { contains: q.search, mode: "insensitive" } },
      { sku: { contains: q.search, mode: "insensitive" } },
    ];
  }
  const products = await prisma.product.findMany({ where, orderBy: { name: "asc" } });
  res.json({ products: products.map(toAdminProduct) });
});

router.get("/low-stock", async (_req, res) => {
  const products = await prisma.product.findMany({
    where: { isActive: true, stockQuantity: { lte: prisma.product.fields.lowStockThreshold } },
    orderBy: { stockQuantity: "asc" },
  });
  res.json({ count: products.length, products: products.map(toAdminProduct) });
});

router.get("/:id", async (req, res) => {
  const p = await prisma.product.findUnique({ where: { id: idParam(req.params.id) } });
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
          productId: p.id,
          actionType: "PURCHASE_ADD",
          quantityChanged: initialQuantity,
          stockAfter: initialQuantity,
          costPriceAtTime: p.costPrice,
          performedByUserId: req.user!.id,
          note: "Initial stock",
        },
      });
    }
    return p;
  });
  broadcastCatalogChanged();
  res.status(201).json({ product: toAdminProduct(product) });
});

router.put("/:id", async (req, res) => {
  const data = updateSchema.parse(req.body);
  const product = await prisma.product.update({ where: { id: idParam(req.params.id) }, data });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

/** Products are archived, never hard-deleted: sales history references them. */
router.delete("/:id", async (req, res) => {
  const product = await prisma.product.update({ where: { id: idParam(req.params.id) }, data: { isActive: false } });
  broadcastCatalogChanged();
  res.json({ product: toAdminProduct(product) });
});

const restockSchema = z.object({
  quantity: z.number().int().positive().max(1_000_000),
  unitCostPrice: money.optional(), // new supplier price, if it changed
  sellingPrice: money.optional(),
  note: z.string().trim().max(500).optional(),
});

/** Purchase / restock entry: +stock, optionally update cost (and selling) price, write PURCHASE_ADD log. */
router.post("/:id/restock", async (req, res) => {
  const id = idParam(req.params.id);
  const body = restockSchema.parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.update({
      where: { id },
      data: {
        stockQuantity: { increment: body.quantity },
        ...(body.unitCostPrice != null && { costPrice: body.unitCostPrice }),
        ...(body.sellingPrice != null && { sellingPrice: body.sellingPrice }),
      },
    });
    await tx.stockLog.create({
      data: {
        productId: id,
        actionType: "PURCHASE_ADD",
        quantityChanged: body.quantity,
        stockAfter: p.stockQuantity,
        costPriceAtTime: body.unitCostPrice != null ? new Decimal(body.unitCostPrice) : p.costPrice,
        performedByUserId: req.user!.id,
        note: body.note || null,
      },
    });
    return p;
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

/** Damaged / expired / lost goods (-) or customer returns (+). Reason is mandatory. */
router.post("/:id/adjust", async (req, res) => {
  const id = idParam(req.params.id);
  const body = adjustSchema.parse(req.body);
  const product = await prisma.$transaction(async (tx) => {
    if (body.type === "DAMAGE_ADJUSTMENT") {
      const r = await tx.product.updateMany({
        where: { id, stockQuantity: { gte: body.quantity } },
        data: { stockQuantity: { decrement: body.quantity } },
      });
      if (r.count === 0) {
        const p = await tx.product.findUnique({ where: { id } });
        if (!p) throw notFound("Product not found");
        throw conflict(`Cannot remove ${body.quantity}; only ${p.stockQuantity} in stock`);
      }
    } else {
      await tx.product.update({ where: { id }, data: { stockQuantity: { increment: body.quantity } } });
    }
    const p = await tx.product.findUniqueOrThrow({ where: { id } });
    await tx.stockLog.create({
      data: {
        productId: id,
        actionType: body.type,
        quantityChanged: body.type === "RETURN" ? body.quantity : -body.quantity,
        stockAfter: p.stockQuantity,
        costPriceAtTime: p.costPrice,
        performedByUserId: req.user!.id,
        note: body.note,
      },
    });
    return p;
  });
  broadcastStock([{ id: product.id, stockQuantity: product.stockQuantity }]);
  res.json({ product: toAdminProduct(product) });
});

router.get("/:id/logs", async (req, res) => {
  const id = idParam(req.params.id);
  const exists = await prisma.product.count({ where: { id } });
  if (!exists) throw badRequest("Product not found");
  const logs = await prisma.stockLog.findMany({
    where: { productId: id },
    include: { performedBy: { select: { name: true } }, sale: { select: { invoiceNumber: true } } },
    orderBy: { timestamp: "desc" },
    take: 200,
  });
  res.json({ logs: logs.map(formatLog) });
});

export function formatLog(l: Prisma.StockLogGetPayload<{ include: { performedBy: { select: { name: true } }; sale: { select: { invoiceNumber: true } } } }> & { product?: { name: string; sku: string } }) {
  return {
    id: l.id,
    productId: l.productId,
    product: l.product,
    actionType: l.actionType,
    quantityChanged: l.quantityChanged,
    stockAfter: l.stockAfter,
    costPriceAtTime: Number(l.costPriceAtTime),
    performedBy: l.performedBy.name,
    invoiceNumber: l.sale?.invoiceNumber ?? null,
    note: l.note,
    timestamp: l.timestamp,
  };
}

export default router;
