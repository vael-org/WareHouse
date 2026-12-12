import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { badRequest, notFound } from "../lib/errors.js";
import { broadcastStock } from "../lib/events.js";
import { lockProduct, receiveStock, removeStock } from "../services/stock.service.js";

/**
 * ADMIN ONLY. Stock-take (cycle count). The admin enters what is physically on
 * the shelf; the counted figure becomes the stock level, and each difference
 * is logged as a COUNT_ADJUSTMENT linked to the count.
 */
const router = Router();

const countSchema = z.object({
  category: z.string().trim().max(100).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
  lines: z
    .array(z.object({ productId: z.number().int().positive(), countedQuantity: z.number().int().min(0).max(10_000_000) }))
    .min(1)
    .max(2000),
});

router.post("/", async (req, res) => {
  const body = countSchema.parse(req.body);
  if (new Set(body.lines.map((l) => l.productId)).size !== body.lines.length) throw badRequest("Each product may be counted only once per count");
  const result = await prisma.$transaction(
    async (tx) => {
      const count = await tx.stockCount.create({ data: { performedById: req.user!.id, category: body.category || null, note: body.note || null } });
      const stock: { id: number; stockQuantity: number }[] = [];
      for (const line of [...body.lines].sort((a, b) => a.productId - b.productId)) {
        const p = await lockProduct(tx, line.productId);
        const diff = line.countedQuantity - p.stock;
        const note = `Stock count #${count.id}${body.note ? ` - ${body.note}` : ""}`;
        if (diff > 0) {
          await receiveStock(tx, {
            productId: p.id, quantity: diff, unitCost: 0, userId: req.user!.id, action: "COUNT_ADJUSTMENT",
            priceSource: "STOCK_RETURN", note, links: { stockCountId: count.id }, averageCost: false,
          });
        } else if (diff < 0) {
          await removeStock(tx, { productId: p.id, quantity: -diff, userId: req.user!.id, action: "COUNT_ADJUSTMENT", note, links: { stockCountId: count.id } });
        }
        await tx.stockCountLine.create({
          data: { stockCountId: count.id, productId: p.id, expectedQuantity: p.stock, countedQuantity: line.countedQuantity, difference: diff, stockAfter: line.countedQuantity },
        });
        if (diff !== 0) stock.push({ id: p.id, stockQuantity: line.countedQuantity });
      }
      return { id: count.id, stock };
    },
    { timeout: 60_000 },
  );
  broadcastStock(result.stock);
  res.status(201).json({ count: await getCount(result.id) });
});

async function getCount(id: number) {
  const c = await prisma.stockCount.findUnique({
    where: { id },
    include: {
      performedBy: { select: { name: true } },
      lines: { include: { product: { select: { sku: true, name: true, unit: true, costPrice: true } } }, orderBy: { product: { name: "asc" } } },
    },
  });
  if (!c) throw notFound("Stock count not found");
  return {
    id: c.id,
    category: c.category,
    note: c.note,
    createdAt: c.createdAt,
    performedBy: c.performedBy.name,
    linesCounted: c.lines.length,
    linesChanged: c.lines.filter((l) => l.difference !== 0).length,
    netUnits: c.lines.reduce((a, l) => a + l.difference, 0),
    valueChange: Math.round(c.lines.reduce((a, l) => a + l.difference * Number(l.product.costPrice), 0) * 100) / 100,
    lines: c.lines.map((l) => ({
      productId: l.productId, sku: l.product.sku, name: l.product.name, unit: l.product.unit,
      expectedQuantity: l.expectedQuantity, countedQuantity: l.countedQuantity, difference: l.difference,
    })),
  };
}

router.get("/", async (_req, res) => {
  const counts = await prisma.stockCount.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true } });
  res.json({ counts: await Promise.all(counts.map((c) => getCount(c.id))) });
});

router.get("/:id", async (req, res) => {
  res.json({ count: await getCount(z.coerce.number().int().positive().parse(req.params.id)) });
});

export default router;
