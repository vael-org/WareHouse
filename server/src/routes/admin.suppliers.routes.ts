import { Router } from "express";
import { z } from "zod";
import { onlySent } from "../lib/patch.js";
import { prisma } from "../lib/prisma.js";
import { notFound } from "../lib/errors.js";

/** ADMIN ONLY. Supplier directory. Suppliers are archived, never deleted. */
const router = Router();

const fields = z.object({
  name: z.string().trim().min(1).max(150),
  contactName: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().toLowerCase().email().max(200).optional().nullable().or(z.literal("").transform(() => null)),
  address: z.string().trim().max(500).optional().nullable(),
  leadTimeDays: z.number().int().min(0).max(365).default(7),
  notes: z.string().trim().max(1000).optional().nullable(),
});

router.get("/", async (req, res) => {
  const { status } = z.object({ status: z.enum(["active", "archived", "all"]).default("active") }).parse(req.query);
  const suppliers = await prisma.supplier.findMany({
    where: status === "all" ? {} : { isActive: status === "active" },
    include: {
      _count: { select: { products: { where: { isActive: true } } } },
      purchaseOrders: { where: { status: { in: ["ORDERED", "PARTIALLY_RECEIVED"] } }, select: { id: true } },
    },
    orderBy: { name: "asc" },
  });
  res.json({
    suppliers: suppliers.map(({ _count, purchaseOrders, ...s }) => ({ ...s, productCount: _count.products, openOrders: purchaseOrders.length })),
  });
});

router.get("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const supplier = await prisma.supplier.findUnique({
    where: { id },
    include: { products: { where: { isActive: true }, select: { id: true, sku: true, name: true, stockQuantity: true }, orderBy: { name: "asc" } } },
  });
  if (!supplier) throw notFound("Supplier not found");
  res.json({ supplier });
});

router.post("/", async (req, res) => {
  const supplier = await prisma.supplier.create({ data: fields.parse(req.body) });
  res.status(201).json({ supplier });
});

router.put("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const data = onlySent(fields.partial().extend({ isActive: z.boolean().optional() }).parse(req.body), req.body);
  const supplier = await prisma.supplier.update({ where: { id }, data });
  res.json({ supplier });
});

export default router;
