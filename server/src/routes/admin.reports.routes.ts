import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { toMoney } from "../lib/money.js";

/** ADMIN ONLY. Financial & profit analytics. */
const router = Router();

const isValidTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const summarySchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  groupBy: z.enum(["hour", "day", "week", "month"]).default("day"),
  tz: z.string().default("UTC").refine(isValidTz, "Invalid time zone"),
});

type Num = string | number | null;

/**
 * GET /api/admin/reports/summary?from=ISO&to=ISO&groupBy=day&tz=Asia/Bangkok
 *  - Revenue = net sales (subtotal - discount), EXCLUDING tax collected
 *  - COGS    = sum of unit_cost_price snapshots at time of sale
 *  - Profit  = Revenue - COGS
 *  - Inventory value is a point-in-time figure (current stock x current cost)
 */
router.get("/summary", async (req, res) => {
  const { from, to, groupBy, tz } = summarySchema.parse(req.query);

  const [totals] = await prisma.$queryRaw<
    { sales_count: bigint; revenue: Num; tax: Num; discounts: Num; gross: Num; cogs: Num; profit: Num }[]
  >`
    SELECT COUNT(*)                                   AS sales_count,
           COALESCE(SUM(subtotal - discount_amount),0) AS revenue,
           COALESCE(SUM(tax_amount),0)                 AS tax,
           COALESCE(SUM(discount_amount),0)            AS discounts,
           COALESCE(SUM(total_selling_amount),0)       AS gross,
           COALESCE(SUM(total_cost_amount),0)          AS cogs,
           COALESCE(SUM(total_profit),0)               AS profit
    FROM sales WHERE created_at >= ${from} AND created_at < ${to}`;

  const [inventory] = await prisma.$queryRaw<
    { cost_value: Num; retail_value: Num; units: bigint | null; sku_count: bigint; low_stock: bigint; out_of_stock: bigint }[]
  >`
    SELECT COALESCE(SUM(stock_quantity * cost_price),0)    AS cost_value,
           COALESCE(SUM(stock_quantity * selling_price),0) AS retail_value,
           COALESCE(SUM(stock_quantity),0)                 AS units,
           COUNT(*)                                        AS sku_count,
           COUNT(*) FILTER (WHERE stock_quantity <= low_stock_threshold) AS low_stock,
           COUNT(*) FILTER (WHERE stock_quantity = 0)      AS out_of_stock
    FROM products WHERE is_active = true`;

  const series = await prisma.$queryRaw<{ bucket: Date; revenue: Num; cogs: Num; profit: Num; sales_count: bigint }[]>`
    SELECT date_trunc(${groupBy}, (created_at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) AS bucket,
           SUM(subtotal - discount_amount) AS revenue,
           SUM(total_cost_amount)          AS cogs,
           SUM(total_profit)               AS profit,
           COUNT(*)                        AS sales_count
    FROM sales WHERE created_at >= ${from} AND created_at < ${to}
    GROUP BY 1 ORDER BY 1`;

  const topProducts = await prisma.$queryRaw<
    { product_id: number; name: string; sku: string; qty: bigint; revenue: Num; profit: Num }[]
  >`
    SELECT p.id AS product_id, p.name, p.sku,
           SUM(si.quantity_sold) AS qty,
           SUM(si.quantity_sold * si.unit_selling_price) AS revenue,
           SUM(si.quantity_sold * (si.unit_selling_price - si.unit_cost_price)) AS profit
    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    JOIN products p ON p.id = si.product_id
    WHERE s.created_at >= ${from} AND s.created_at < ${to}
    GROUP BY p.id ORDER BY revenue DESC LIMIT 10`;

  const byPayment = await prisma.$queryRaw<{ payment_method: string; count: bigint; amount: Num }[]>`
    SELECT payment_method::text, COUNT(*) AS count, SUM(total_selling_amount) AS amount
    FROM sales WHERE created_at >= ${from} AND created_at < ${to}
    GROUP BY 1 ORDER BY 3 DESC`;

  const revenue = toMoney(totals.revenue);
  const salesCount = Number(totals.sales_count);
  res.json({
    range: { from, to, groupBy, tz },
    totals: {
      salesCount,
      revenue,
      cogs: toMoney(totals.cogs),
      netProfit: toMoney(totals.profit),
      marginPercent: revenue > 0 ? Math.round((toMoney(totals.profit) / revenue) * 10000) / 100 : 0,
      taxCollected: toMoney(totals.tax),
      discountsGiven: toMoney(totals.discounts),
      grossTakings: toMoney(totals.gross),
      averageSale: salesCount ? toMoney(toMoney(totals.gross) / salesCount) : 0,
    },
    inventory: {
      costValue: toMoney(inventory.cost_value),
      retailValue: toMoney(inventory.retail_value),
      units: Number(inventory.units ?? 0),
      skuCount: Number(inventory.sku_count),
      lowStockCount: Number(inventory.low_stock),
      outOfStockCount: Number(inventory.out_of_stock),
    },
    // bucket is a wall-clock time in `tz`; serialise without a zone suffix.
    series: series.map((r) => ({
      bucket: r.bucket.toISOString().slice(0, 19),
      revenue: toMoney(r.revenue),
      cogs: toMoney(r.cogs),
      profit: toMoney(r.profit),
      salesCount: Number(r.sales_count),
    })),
    topProducts: topProducts.map((r) => ({
      productId: r.product_id,
      name: r.name,
      sku: r.sku,
      quantity: Number(r.qty),
      revenue: toMoney(r.revenue),
      profit: toMoney(r.profit),
    })),
    byPaymentMethod: byPayment.map((r) => ({ method: r.payment_method, count: Number(r.count), amount: toMoney(r.amount) })),
  });
});

export default router;
