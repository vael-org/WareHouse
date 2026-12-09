import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { toPublicProduct } from "../dto/product.dto.js";
import type { Prisma } from "../generated/prisma/client.js";

/**
 * Storefront catalog - used by the POS for BOTH roles, so it ALWAYS returns
 * the public (cost-free) DTO. Admins use /api/admin/products for cost data.
 */
const router = Router();

const querySchema = z.object({
  search: z.string().trim().max(100).optional(),
  category: z.string().trim().max(100).optional(),
  inStockOnly: z.enum(["true", "false"]).optional(),
});

router.get("/", async (req, res) => {
  const q = querySchema.parse(req.query);
  const where: Prisma.ProductWhereInput = { isActive: true };
  if (q.category) where.category = q.category;
  if (q.inStockOnly === "true") where.stockQuantity = { gt: 0 };
  if (q.search) {
    where.OR = [
      { name: { contains: q.search, mode: "insensitive" } },
      { sku: { contains: q.search, mode: "insensitive" } },
      { category: { contains: q.search, mode: "insensitive" } },
    ];
  }
  const products = await prisma.product.findMany({ where, orderBy: { name: "asc" }, take: 500 });
  res.json({ products: products.map(toPublicProduct) });
});

router.get("/categories", async (_req, res) => {
  const rows = await prisma.product.findMany({
    where: { isActive: true },
    distinct: ["category"],
    select: { category: true },
    orderBy: { category: "asc" },
  });
  res.json({ categories: rows.map((r) => r.category) });
});

// Exact SKU/barcode lookup for barcode scanners.
router.get("/sku/:sku", async (req, res) => {
  const p = await prisma.product.findFirst({ where: { sku: req.params.sku, isActive: true } });
  if (!p) return res.status(404).json({ error: "No product with that SKU" });
  res.json({ product: toPublicProduct(p) });
});

export default router;
