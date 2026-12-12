import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createSale, createSaleSchema, refundSale, refundSchema, voidSale, voidSchema } from "../services/sale.service.js";
import { saleInclude, toAdminSale, toPublicSale } from "../dto/sale.dto.js";
import { notFound } from "../lib/errors.js";
import { requireRole } from "../middleware/auth.js";
import type { Prisma } from "../generated/prisma/client.js";

const router = Router();
const idParam = (v: unknown) => z.coerce.number().int().positive().parse(v);

/** POST /api/sales - checkout (SHOPKEEPER or ADMIN, with an open shift). */
router.post("/", async (req, res) => {
  const input = createSaleSchema.parse(req.body);
  const sale = await createSale(input, req.user!);
  res.status(201).json({ sale: req.user!.role === "ADMIN" ? toAdminSale(sale) : toPublicSale(sale) });
});

const listSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().max(50).optional(),
  status: z.enum(["COMPLETED", "VOIDED"]).optional(),
  shiftId: z.coerce.number().int().positive().optional(),
  customerId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Admins see every sale with cost/profit; shopkeepers only their own, receipt view only. */
router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const isAdmin = req.user!.role === "ADMIN";
  const where: Prisma.SaleWhereInput = {};
  if (!isAdmin) where.shopkeeperId = req.user!.id;
  if (q.from || q.to) where.createdAt = { gte: q.from, lte: q.to };
  if (q.search) where.invoiceNumber = { contains: q.search, mode: "insensitive" };
  if (q.status) where.status = q.status;
  if (q.shiftId) where.shiftId = q.shiftId;
  if (q.customerId) where.customerId = q.customerId;

  const [total, sales] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({ where, include: saleInclude, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  res.json({ total, page: q.page, pageSize: q.pageSize, sales: sales.map(isAdmin ? toAdminSale : toPublicSale) });
});

router.get("/:id", async (req, res) => {
  const sale = await prisma.sale.findUnique({ where: { id: idParam(req.params.id) }, include: saleInclude });
  const isAdmin = req.user!.role === "ADMIN";
  if (!sale || (!isAdmin && sale.shopkeeperId !== req.user!.id)) throw notFound("Sale not found");
  res.json({ sale: isAdmin ? toAdminSale(sale) : toPublicSale(sale) });
});

/** Void: admins any time; shopkeepers their own sale during the same open shift. */
router.post("/:id/void", async (req, res) => {
  const { reason } = voidSchema.parse(req.body);
  const sale = await voidSale(idParam(req.params.id), reason, req.user!);
  res.json({ sale: req.user!.role === "ADMIN" ? toAdminSale(sale) : toPublicSale(sale) });
});

/** Refund (credit note) against a sale - admins only. */
router.post("/:id/refunds", requireRole("ADMIN"), async (req, res) => {
  const input = refundSchema.parse(req.body);
  const { saved, refundId } = await refundSale(idParam(req.params.id), input, req.user!);
  res.status(201).json({ refundId, sale: toAdminSale(saved) });
});

export default router;
