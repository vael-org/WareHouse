import express, { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { sendCsv } from "../lib/csv.js";
import { toCost, toMoney } from "../lib/money.js";
import { broadcastCatalogChanged } from "../lib/events.js";
import { logEdits } from "./admin.products.routes.js";
import { stockLogQuery, stockLogWhere } from "./admin.stock.routes.js";

/** ADMIN ONLY. Bulk product import (rows parsed from CSV/Excel in the browser) and CSV exports. */
const router = Router();

const num = (min = 0) =>
  z.preprocess((v) => {
    if (v == null || (typeof v === "string" && v.trim() === "")) return undefined;
    if (typeof v !== "string") return v;
    // Allow currency symbols and thousands separators ("$1,299.00"), but not words ("abc" is an error, not 0).
    const cleaned = v.replace(/[\s,$€£¥฿]/g, "");
    return /^-?\d*\.?\d+$/.test(cleaned) ? Number(cleaned) : NaN;
  }, z.number({ error: "must be a number" }).min(min).finite());
const optNum = (min = 0) => num(min).optional();
const optStr = (max: number) =>
  z.preprocess((v) => (v == null || v === "" ? undefined : String(v).trim()), z.string().max(max).optional());

const rowSchema = z.object({
  sku: z.preprocess((v) => String(v ?? "").trim(), z.string().min(1, "SKU is required").max(64)),
  name: z.preprocess((v) => String(v ?? "").trim(), z.string().min(1, "Name is required").max(200)),
  category: z.preprocess((v) => String(v ?? "").trim(), z.string().min(1, "Category is required").max(100)),
  unit: optStr(20),
  costPrice: num(),
  sellingPrice: num(),
  quantity: optNum().pipe(z.number().int("Quantity must be a whole number").optional()),
  lowStockThreshold: optNum().pipe(z.number().int().optional()),
  description: optStr(2000),
  supplier: optStr(150),
  purchaseUnit: optStr(20),
  unitsPerPurchaseUnit: optNum(1).pipe(z.number().int().optional()),
});

const importSchema = z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(5000), dryRun: z.boolean().default(true) });

/**
 * Upsert by SKU. New SKUs are created (quantity becomes opening stock, logged
 * as PURCHASE_ADD). Existing SKUs get their details and prices updated (logged
 * in price history); their stock is NOT changed - use a stock count for that.
 * All-or-nothing: if any row is invalid, nothing is written.
 */
router.post("/import/products", express.json({ limit: "5mb" }), async (req, res) => {
  const { rows, dryRun } = importSchema.parse(req.body);
  const parsed = rows.map((r, i) => ({ line: i + 2, result: rowSchema.safeParse(r) }));
  const errors = parsed
    .filter((p) => !p.result.success)
    .map((p) => ({ line: p.line, message: p.result.error!.issues.map((x) => `${x.path.join(".") || "row"}: ${x.message}`).join("; ") }));
  const valid = parsed.filter((p) => p.result.success).map((p) => ({ line: p.line, row: p.result.data! }));

  const seen = new Map<string, number>();
  for (const v of valid) {
    const key = v.row.sku.toLowerCase();
    if (seen.has(key)) errors.push({ line: v.line, message: `Duplicate SKU "${v.row.sku}" (also on line ${seen.get(key)})` });
    else seen.set(key, v.line);
  }

  const existing = await prisma.product.findMany({ where: { sku: { in: valid.map((v) => v.row.sku) } } });
  const bySku = new Map(existing.map((p) => [p.sku, p]));
  const plan = valid.map((v) => ({ ...v, action: bySku.has(v.row.sku) ? ("update" as const) : ("create" as const) }));
  const summary = {
    create: plan.filter((p) => p.action === "create").length,
    update: plan.filter((p) => p.action === "update").length,
    stockIgnored: plan.filter((p) => p.action === "update" && p.row.quantity != null).length,
    errors: errors.sort((a, b) => a.line - b.line),
  };
  if (dryRun || errors.length) return res.status(errors.length && !dryRun ? 400 : 200).json({ applied: false, ...summary });

  await prisma.$transaction(
    async (tx) => {
      const supplierIds = new Map<string, number>();
      for (const name of new Set(plan.map((p) => p.row.supplier).filter(Boolean) as string[])) {
        const found = await tx.supplier.findFirst({ where: { name: { equals: name, mode: "insensitive" } } });
        supplierIds.set(name, found ? found.id : (await tx.supplier.create({ data: { name } })).id);
      }
      for (const p of plan) {
        const r = p.row;
        const data = {
          name: r.name,
          category: r.category,
          costPrice: r.costPrice,
          sellingPrice: r.sellingPrice,
          ...(r.unit && { unit: r.unit }),
          ...(r.lowStockThreshold != null && { lowStockThreshold: r.lowStockThreshold }),
          ...(r.description && { description: r.description }),
          ...(r.supplier && { supplierId: supplierIds.get(r.supplier) }),
          ...(r.purchaseUnit && { purchaseUnit: r.purchaseUnit }),
          ...(r.unitsPerPurchaseUnit && { unitsPerPurchaseUnit: r.unitsPerPurchaseUnit }),
        };
        if (p.action === "update") {
          const before = bySku.get(r.sku)!;
          const after = await tx.product.update({ where: { id: before.id }, data });
          await logEdits(tx, before, after, req.user!.id, "IMPORT", "Bulk import");
        } else {
          const qty = r.quantity ?? 0;
          const created = await tx.product.create({ data: { sku: r.sku, ...data, stockQuantity: qty } });
          if (qty > 0) {
            await tx.stockLog.create({
              data: {
                productId: created.id, actionType: "PURCHASE_ADD", quantityChanged: qty, stockAfter: qty,
                costPriceAtTime: created.costPrice, performedByUserId: req.user!.id, note: "Bulk import - opening stock",
              },
            });
          }
        }
      }
    },
    { timeout: 120_000 },
  );
  broadcastCatalogChanged();
  res.json({ applied: true, ...summary });
});

const stamp = () => new Date().toISOString().slice(0, 10);
const range = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

router.get("/export/products.csv", async (_req, res) => {
  const products = await prisma.product.findMany({ include: { supplier: { select: { name: true } } }, orderBy: { name: "asc" } });
  sendCsv(
    res,
    `products-${stamp()}.csv`,
    ["sku", "name", "category", "unit", "costPrice", "sellingPrice", "quantity", "lowStockThreshold", "inventoryValue", "supplier", "purchaseUnit", "unitsPerPurchaseUnit", "active", "description"],
    products.map((p) => [
      p.sku, p.name, p.category, p.unit, toCost(p.costPrice), toMoney(p.sellingPrice), p.stockQuantity, p.lowStockThreshold,
      toMoney(p.costPrice.mul(p.stockQuantity)), p.supplier?.name, p.purchaseUnit, p.unitsPerPurchaseUnit, p.isActive, p.description,
    ]),
  );
});

router.get("/export/stock-logs.csv", async (req, res) => {
  const q = stockLogQuery.parse(req.query);
  const logs = await prisma.stockLog.findMany({
    where: stockLogWhere(q),
    include: {
      product: { select: { sku: true, name: true } }, performedBy: { select: { name: true } },
      sale: { select: { invoiceNumber: true } }, refund: { select: { refundNumber: true } }, purchaseOrder: { select: { poNumber: true } },
    },
    orderBy: { timestamp: "desc" },
    take: 100_000,
  });
  sendCsv(
    res,
    `stock-audit-${stamp()}.csv`,
    ["timestamp", "sku", "product", "action", "quantityChanged", "stockAfter", "unitCost", "performedBy", "reference", "note"],
    logs.map((l) => [
      l.timestamp, l.product.sku, l.product.name, l.actionType, l.quantityChanged, l.stockAfter, toCost(l.costPriceAtTime),
      l.performedBy.name, l.sale?.invoiceNumber ?? l.refund?.refundNumber ?? l.purchaseOrder?.poNumber ?? (l.stockCountId ? `COUNT-${l.stockCountId}` : ""), l.note,
    ]),
  );
});

router.get("/export/sales.csv", async (req, res) => {
  const { from, to } = range.parse(req.query);
  const sales = await prisma.sale.findMany({
    where: from || to ? { createdAt: { gte: from, lte: to } } : {},
    include: { shopkeeper: { select: { name: true } }, customer: { select: { name: true } }, refunds: { select: { totalAmount: true, netAmount: true, costAmount: true } } },
    orderBy: { createdAt: "desc" },
    take: 100_000,
  });
  sendCsv(
    res,
    `sales-${stamp()}.csv`,
    ["date", "invoice", "status", "cashier", "customer", "payment", "subtotal", "discount", "tax", "total", "cost", "profit", "refunded", "netRevenueAfterRefunds"],
    sales.map((s) => {
      const refunded = s.refunds.reduce((a, r) => a + toMoney(r.totalAmount), 0);
      const refundNet = s.refunds.reduce((a, r) => a + toMoney(r.netAmount), 0);
      return [
        s.createdAt, s.invoiceNumber, s.status, s.shopkeeper.name, s.customer?.name, s.paymentMethod, toMoney(s.subtotal),
        toMoney(s.discountAmount), toMoney(s.taxAmount), toMoney(s.totalSellingAmount), toMoney(s.totalCostAmount), toMoney(s.totalProfit),
        toMoney(refunded), s.status === "VOIDED" ? 0 : toMoney(toMoney(s.subtotal) - toMoney(s.discountAmount) - refundNet),
      ];
    }),
  );
});

router.get("/export/price-logs.csv", async (req, res) => {
  const { from, to } = range.parse(req.query);
  const logs = await prisma.priceLog.findMany({
    where: from || to ? { timestamp: { gte: from, lte: to } } : {},
    include: { product: { select: { sku: true, name: true } }, changedBy: { select: { name: true } } },
    orderBy: { timestamp: "desc" },
    take: 100_000,
  });
  sendCsv(
    res,
    `price-history-${stamp()}.csv`,
    ["timestamp", "sku", "product", "field", "oldValue", "newValue", "source", "changedBy", "note"],
    logs.map((l) => [l.timestamp, l.product.sku, l.product.name, l.field, toCost(l.oldValue), toCost(l.newValue), l.source, l.changedBy.name, l.note]),
  );
});

export default router;
