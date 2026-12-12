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
 *  Money movements = completed sales (on their sale date) MINUS refunds (on
 *  their refund date). Voided sales are excluded entirely.
 *  - Revenue = net sales (subtotal - discount), EXCLUDING tax collected
 *  - COGS    = cost snapshots of items sold, less cost of items refunded
 *  - Profit  = Revenue - COGS
 *  - Inventory value is a point-in-time figure (current stock x average cost)
 */
router.get("/summary", async (req, res) => {
  const { from, to, groupBy, tz } = summarySchema.parse(req.query);

  const [totals] = await prisma.$queryRaw<
    {
      sales_count: bigint; refunds_count: bigint; revenue: Num; tax: Num; discounts: Num; sales_gross: Num;
      refunds_total: Num; cogs: Num; profit: Num; voided_count: bigint; voided_amount: Num;
    }[]
  >`
    WITH m AS (
      SELECT 1 AS is_sale, (subtotal - discount_amount) AS revenue, tax_amount AS tax, discount_amount AS discounts,
             total_selling_amount AS gross, total_cost_amount AS cogs, total_profit AS profit
      FROM sales WHERE status = 'COMPLETED' AND created_at >= ${from} AND created_at < ${to}
      UNION ALL
      SELECT 0, -net_amount, -tax_amount, 0, -total_amount, -cost_amount, -profit_amount
      FROM refunds WHERE created_at >= ${from} AND created_at < ${to}
    )
    SELECT COALESCE(SUM(is_sale), 0)                                   AS sales_count,
           COUNT(*) FILTER (WHERE is_sale = 0)                         AS refunds_count,
           COALESCE(SUM(revenue), 0)                                   AS revenue,
           COALESCE(SUM(tax), 0)                                       AS tax,
           COALESCE(SUM(discounts), 0)                                 AS discounts,
           COALESCE(SUM(gross) FILTER (WHERE is_sale = 1), 0)          AS sales_gross,
           COALESCE(-SUM(gross) FILTER (WHERE is_sale = 0), 0)         AS refunds_total,
           COALESCE(SUM(cogs), 0)                                      AS cogs,
           COALESCE(SUM(profit), 0)                                    AS profit,
           (SELECT COUNT(*) FROM sales WHERE status = 'VOIDED' AND created_at >= ${from} AND created_at < ${to}) AS voided_count,
           (SELECT COALESCE(SUM(total_selling_amount), 0) FROM sales WHERE status = 'VOIDED' AND created_at >= ${from} AND created_at < ${to}) AS voided_amount
    FROM m`;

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
    WITH m AS (
      SELECT created_at AS at, 1 AS is_sale, (subtotal - discount_amount) AS revenue, total_cost_amount AS cogs, total_profit AS profit
      FROM sales WHERE status = 'COMPLETED' AND created_at >= ${from} AND created_at < ${to}
      UNION ALL
      SELECT created_at, 0, -net_amount, -cost_amount, -profit_amount
      FROM refunds WHERE created_at >= ${from} AND created_at < ${to}
    )
    SELECT date_trunc(${groupBy}, (at AT TIME ZONE 'UTC') AT TIME ZONE ${tz}) AS bucket,
           SUM(revenue) AS revenue, SUM(cogs) AS cogs, SUM(profit) AS profit, SUM(is_sale) AS sales_count
    FROM m GROUP BY 1 ORDER BY 1`;

  const topProducts = await prisma.$queryRaw<
    { product_id: number; name: string; sku: string; qty: bigint; revenue: Num; profit: Num }[]
  >`
    WITH lines AS (
      SELECT si.product_id, si.quantity_sold AS qty, si.quantity_sold * si.unit_selling_price AS revenue,
             si.quantity_sold * (si.unit_selling_price - si.unit_cost_price) AS profit
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.status = 'COMPLETED' AND s.created_at >= ${from} AND s.created_at < ${to}
      UNION ALL
      SELECT ri.product_id, -ri.quantity, -ri.quantity * ri.unit_selling_price,
             -ri.quantity * (ri.unit_selling_price - ri.unit_cost_price)
      FROM refund_items ri JOIN refunds r ON r.id = ri.refund_id
      WHERE r.created_at >= ${from} AND r.created_at < ${to}
    )
    SELECT p.id AS product_id, p.name, p.sku, SUM(l.qty) AS qty, SUM(l.revenue) AS revenue, SUM(l.profit) AS profit
    FROM lines l JOIN products p ON p.id = l.product_id
    GROUP BY p.id ORDER BY revenue DESC LIMIT 10`;

  const byPayment = await prisma.$queryRaw<{ payment_method: string; count: bigint; amount: Num }[]>`
    WITH m AS (
      SELECT payment_method, 1 AS is_sale, total_selling_amount AS amount FROM sales
      WHERE status = 'COMPLETED' AND created_at >= ${from} AND created_at < ${to}
      UNION ALL
      SELECT payment_method, 0, -total_amount FROM refunds WHERE created_at >= ${from} AND created_at < ${to}
    )
    SELECT payment_method::text, SUM(is_sale) AS count, SUM(amount) AS amount FROM m GROUP BY 1 ORDER BY 3 DESC`;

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
      grossTakings: toMoney(totals.sales_gross),
      refundsCount: Number(totals.refunds_count),
      refundsTotal: toMoney(totals.refunds_total),
      voidedCount: Number(totals.voided_count),
      voidedAmount: toMoney(totals.voided_amount),
      averageSale: salesCount ? toMoney(toMoney(totals.sales_gross) / salesCount) : 0,
    },
    inventory: {
      costValue: toMoney(inventory.cost_value),
      retailValue: toMoney(inventory.retail_value),
      units: Number(inventory.units ?? 0),
      skuCount: Number(inventory.sku_count),
      lowStockCount: Number(inventory.low_stock),
      outOfStockCount: Number(inventory.out_of_stock),
    },
    series: series.map((r) => ({
      bucket: r.bucket.toISOString().slice(0, 19),
      revenue: toMoney(r.revenue),
      cogs: toMoney(r.cogs),
      profit: toMoney(r.profit),
      salesCount: Number(r.sales_count),
    })),
    topProducts: topProducts.map((r) => ({
      productId: r.product_id, name: r.name, sku: r.sku, quantity: Number(r.qty), revenue: toMoney(r.revenue), profit: toMoney(r.profit),
    })),
    byPaymentMethod: byPayment.map((r) => ({ method: r.payment_method, count: Number(r.count), amount: toMoney(r.amount) })),
  });
});

export default router;
