import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createSale, createSaleSchema } from "../services/sale.service.js";
import { saleInclude, toAdminSale, toPublicSale } from "../dto/sale.dto.js";
import { notFound } from "../lib/errors.js";
import type { Prisma } from "../generated/prisma/client.js";

const router = Router();

/** POST /api/sales - checkout (SHOPKEEPER or ADMIN). */
router.post("/", async (req, res) => {
  const input = createSaleSchema.parse(req.body);
  const sale = await createSale(input, req.user!.id);
  res.status(201).json({ sale: req.user!.role === "ADMIN" ? toAdminSale(sale) : toPublicSale(sale) });
});

const listSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().max(50).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/**
 * GET /api/sales - admins see every sale with cost/profit; shopkeepers see only
 * their own sales, receipt view only.
 */
router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const isAdmin = req.user!.role === "ADMIN";
  const where: Prisma.SaleWhereInput = {};
  if (!isAdmin) where.shopkeeperId = req.user!.id;
  if (q.from || q.to) where.createdAt = { gte: q.from, lte: q.to };
  if (q.search) where.invoiceNumber = { contains: q.search, mode: "insensitive" };

  const [total, sales] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      include: saleInclude,
      orderBy: { createdAt: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  res.json({ total, page: q.page, pageSize: q.pageSize, sales: sales.map(isAdmin ? toAdminSale : toPublicSale) });
});

router.get("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const sale = await prisma.sale.findUnique({ where: { id }, include: saleInclude });
  const isAdmin = req.user!.role === "ADMIN";
  // Shopkeepers may only open their own receipts (404, not 403, to avoid id probing).
  if (!sale || (!isAdmin && sale.shopkeeperId !== req.user!.id)) throw notFound("Sale not found");
  res.json({ sale: isAdmin ? toAdminSale(sale) : toPublicSale(sale) });
});

export default router;
