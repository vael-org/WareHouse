import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { formatLog, formatPriceLog, logInclude } from "./admin.products.routes.js";
import type { Prisma } from "../generated/prisma/client.js";

/** ADMIN ONLY. Global warehouse audit trail and price history. */
const router = Router();

const ACTIONS = ["PURCHASE_ADD", "SALE_DEDUCT", "DAMAGE_ADJUSTMENT", "RETURN", "COUNT_ADJUSTMENT", "REFUND_RESTOCK", "VOID_RESTOCK"] as const;

export const stockLogQuery = z.object({
  productId: z.coerce.number().int().positive().optional(),
  actionType: z.enum(ACTIONS).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

export function stockLogWhere(q: z.infer<typeof stockLogQuery>): Prisma.StockLogWhereInput {
  const where: Prisma.StockLogWhereInput = {};
  if (q.productId) where.productId = q.productId;
  if (q.actionType) where.actionType = q.actionType;
  if (q.from || q.to) where.timestamp = { gte: q.from, lte: q.to };
  return where;
}

router.get("/", async (req, res) => {
  const q = stockLogQuery.parse(req.query);
  const where = stockLogWhere(q);
  const [total, logs] = await Promise.all([
    prisma.stockLog.count({ where }),
    prisma.stockLog.findMany({
      where,
      include: { ...logInclude, product: { select: { name: true, sku: true } } },
      orderBy: { timestamp: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({ total, page: q.page, pageSize: q.pageSize, logs: logs.map(formatLog) });
});

export const priceLogRouter = Router();

priceLogRouter.get("/", async (req, res) => {
  const q = z
    .object({
      productId: z.coerce.number().int().positive().optional(),
      field: z.enum(["COST", "SELLING"]).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(200).default(50),
    })
    .parse(req.query);
  const where: Prisma.PriceLogWhereInput = {};
  if (q.productId) where.productId = q.productId;
  if (q.field) where.field = q.field;
  if (q.from || q.to) where.timestamp = { gte: q.from, lte: q.to };
  const [total, logs] = await Promise.all([
    prisma.priceLog.count({ where }),
    prisma.priceLog.findMany({
      where,
      include: { changedBy: { select: { name: true } }, product: { select: { name: true, sku: true } } },
      orderBy: { timestamp: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({ total, logs: logs.map(formatPriceLog) });
});

export default router;
