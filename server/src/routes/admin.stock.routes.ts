import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { formatLog } from "./admin.products.routes.js";
import type { Prisma } from "../generated/prisma/client.js";

/** ADMIN ONLY. Global warehouse audit trail. */
const router = Router();

const listSchema = z.object({
  productId: z.coerce.number().int().positive().optional(),
  actionType: z.enum(["PURCHASE_ADD", "SALE_DEDUCT", "DAMAGE_ADJUSTMENT", "RETURN"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const where: Prisma.StockLogWhereInput = {};
  if (q.productId) where.productId = q.productId;
  if (q.actionType) where.actionType = q.actionType;
  if (q.from || q.to) where.timestamp = { gte: q.from, lte: q.to };
  const [total, logs] = await Promise.all([
    prisma.stockLog.count({ where }),
    prisma.stockLog.findMany({
      where,
      include: {
        performedBy: { select: { name: true } },
        sale: { select: { invoiceNumber: true } },
        product: { select: { name: true, sku: true } },
      },
      orderBy: { timestamp: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({ total, page: q.page, pageSize: q.pageSize, logs: logs.map(formatLog) });
});

export default router;
