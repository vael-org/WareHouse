import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { notFound } from "../lib/errors.js";
import { toMoney } from "../lib/money.js";
import { saleInclude, toAdminSale, toPublicSale } from "../dto/sale.dto.js";
import type { Prisma } from "../generated/prisma/client.js";

/** Customers: both roles can look up and register customers at the till. */
const router = Router();

const fields = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional().nullable().transform((v) => (v ? v.replace(/[^\d+]/g, "") || null : null)),
  email: z.string().trim().toLowerCase().email().max(200).optional().nullable().or(z.literal("").transform(() => null)),
  notes: z.string().trim().max(1000).optional().nullable(),
});

router.get("/", async (req, res) => {
  const { search } = z.object({ search: z.string().trim().max(100).optional() }).parse(req.query);
  const where: Prisma.CustomerWhereInput = {};
  if (search) {
    const digits = search.replace(/[^\d]/g, "");
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      ...(digits ? [{ phone: { contains: digits } }] : []),
      { email: { contains: search, mode: "insensitive" } },
    ];
  }
  const customers = await prisma.customer.findMany({ where, orderBy: { name: "asc" }, take: 100 });
  const ids = customers.map((c) => c.id);
  // Visits and spend net of refunds (voided sales excluded).
  const stats = ids.length
    ? await prisma.$queryRaw<{ customer_id: number; visits: number; spent: string; last_visit: Date }[]>`
        SELECT s.customer_id, COUNT(*)::int AS visits, MAX(s.created_at) AS last_visit,
               SUM(s.total_selling_amount - COALESCE((SELECT SUM(r.total_amount) FROM refunds r WHERE r.sale_id = s.id), 0)) AS spent
        FROM sales s
        WHERE s.status = 'COMPLETED' AND s.customer_id = ANY(${ids}::int[])
        GROUP BY s.customer_id`
    : [];
  const byId = new Map(stats.map((s) => [s.customer_id, s]));
  res.json({
    customers: customers.map((c) => ({
      ...c,
      visits: byId.get(c.id)?.visits ?? 0,
      totalSpent: toMoney(byId.get(c.id)?.spent ?? 0),
      lastVisit: byId.get(c.id)?.last_visit ?? null,
    })),
  });
});

router.post("/", async (req, res) => {
  const customer = await prisma.customer.create({ data: fields.parse(req.body) });
  res.status(201).json({ customer });
});

router.put("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const customer = await prisma.customer.update({ where: { id }, data: fields.partial().parse(req.body) });
  res.json({ customer });
});

/** Customer profile with purchase history (receipt view for shopkeepers). */
router.get("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) throw notFound("Customer not found");
  const sales = await prisma.sale.findMany({ where: { customerId: id }, include: saleInclude, orderBy: { createdAt: "desc" }, take: 100 });
  const isAdmin = req.user!.role === "ADMIN";
  const completed = sales.filter((s) => s.status === "COMPLETED");
  res.json({
    customer,
    visits: completed.length,
    totalSpent: toMoney(completed.reduce((a, s) => a + toMoney(s.totalSellingAmount) - s.refunds.reduce((b, r) => b + toMoney(r.totalAmount), 0), 0)),
    sales: sales.map(isAdmin ? toAdminSale : toPublicSale),
  });
});

export default router;
