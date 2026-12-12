import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { money, num, pct } from "../../lib/format";
import { useLiveStock } from "../../lib/live";
import { Card, ErrorBanner, PageHeader, StockBadge, cx } from "../../components/ui";
import { ProfitChart, type SeriesPoint } from "../../components/ProfitChart";
import type { AdminProduct } from "../../types";

type Summary = {
  totals: { salesCount: number; revenue: number; cogs: number; netProfit: number; marginPercent: number; taxCollected: number; discountsGiven: number; grossTakings: number; averageSale: number; refundsCount: number; refundsTotal: number; voidedCount: number; voidedAmount: number };
  inventory: { costValue: number; retailValue: number; units: number; skuCount: number; lowStockCount: number; outOfStockCount: number };
  series: SeriesPoint[];
  topProducts: { productId: number; name: string; sku: string; quantity: number; revenue: number; profit: number }[];
  byPaymentMethod: { method: string; count: number; amount: number }[];
};

type PresetKey = "today" | "7d" | "month" | "30d" | "12m";
const PRESETS: { key: PresetKey; label: string; groupBy: "hour" | "day" | "month" }[] = [
  { key: "today", label: "Today", groupBy: "hour" },
  { key: "7d", label: "Last 7 days", groupBy: "day" },
  { key: "month", label: "This month", groupBy: "day" },
  { key: "30d", label: "Last 30 days", groupBy: "day" },
  { key: "12m", label: "Last 12 months", groupBy: "month" },
];

function rangeFor(key: PresetKey) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(startOfToday.getTime() + 86400_000);
  const from = {
    today: startOfToday,
    "7d": new Date(startOfToday.getTime() - 6 * 86400_000),
    month: new Date(now.getFullYear(), now.getMonth(), 1),
    "30d": new Date(startOfToday.getTime() - 29 * 86400_000),
    "12m": new Date(now.getFullYear() - 1, now.getMonth() + 1, 1),
  }[key];
  return { from, to };
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "bad" }) {
  return (
    <Card className="p-5">
      <div className="text-sm text-slate-500">{label}</div>
      <div className={cx("mt-1 text-2xl font-semibold tabular-nums tracking-tight", tone === "bad" ? "text-rose-600" : "text-slate-900")}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </Card>
  );
}

export default function Dashboard() {
  const [preset, setPreset] = useState<PresetKey>("30d");
  const [data, setData] = useState<Summary | null>(null);
  const [lowStock, setLowStock] = useState<AdminProduct[]>([]);
  const [error, setError] = useState<string | null>(null);
  const groupBy = PRESETS.find((p) => p.key === preset)!.groupBy;

  const load = useCallback(async () => {
    const { from, to } = rangeFor(preset);
    try {
      const [s, ls] = await Promise.all([
        api<Summary>("/admin/reports/summary", {
          query: { from: from.toISOString(), to: to.toISOString(), groupBy, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
        }),
        api<{ products: AdminProduct[] }>("/admin/products/low-stock"),
      ]);
      setData(s);
      setLowStock(ls.products);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [preset, groupBy]);

  useEffect(() => { load(); }, [load]);
  // New sales / restocks elsewhere refresh the dashboard live.
  useLiveStock({ onStock: load, onCatalog: load, onSales: load });

  const bucketLabel = useMemo(() => {
    const fmt =
      groupBy === "hour" ? new Intl.DateTimeFormat(undefined, { hour: "numeric" })
      : groupBy === "month" ? new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" })
      : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    return (b: string) => fmt.format(new Date(b)); // bucket is local wall-clock time without zone
  }, [groupBy]);

  const t = data?.totals;
  const inv = data?.inventory;
  const payTotal = data?.byPaymentMethod.reduce((a, b) => a + b.amount, 0) ?? 0;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle="Financial performance and warehouse health"
        actions={
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Date range">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPreset(p.key)}
                aria-pressed={preset === p.key}
                className={cx("rounded-md px-3 py-1.5 text-sm", preset === p.key ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100")}
              >
                {p.label}
              </button>
            ))}
          </div>
        }
      />
      <ErrorBanner message={error} />

      {t && inv && data && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi label="Revenue (net of discounts and refunds)" value={money(t.revenue)} sub={`${num(t.salesCount)} sales · avg ${money(t.averageSale)}`} />
            <Kpi label="Cost of goods sold" value={money(t.cogs)} sub={`Tax collected ${money(t.taxCollected)}`} />
            <Kpi label="Net profit" value={money(t.netProfit)} sub={`${pct(t.marginPercent)} margin · discounts ${money(t.discountsGiven)}`} tone={t.netProfit < 0 ? "bad" : undefined} />
            <Kpi label="Inventory value (at cost)" value={money(inv.costValue)} sub={`${num(inv.units)} units · retail ${money(inv.retailValue)}`} />
            {(t.refundsCount > 0 || t.voidedCount > 0) && (
              <div className="col-span-full flex flex-wrap gap-x-6 gap-y-1 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">
                <span><strong>{num(t.refundsCount)}</strong> refunds · {money(t.refundsTotal)} returned to customers</span>
                <span><strong>{num(t.voidedCount)}</strong> voided sales · {money(t.voidedAmount)} (excluded from figures)</span>
                <Link to="/admin/sales" className="ml-auto font-medium text-amber-800 hover:underline">Review sales →</Link>
              </div>
            )}
          </div>

          <Card className="p-5">
            <h2 className="mb-1 text-base font-semibold">Revenue, cost &amp; profit</h2>
            <p className="mb-4 text-sm text-slate-500">Revenue excludes tax collected. Profit = revenue − COGS at the cost price when each item was sold.</p>
            <ProfitChart data={data.series} label={bucketLabel} />
          </Card>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="p-5 xl:col-span-2">
              <h2 className="mb-3 text-base font-semibold">Top products</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-slate-500">
                    <tr><th className="py-2 pr-3">Product</th><th className="py-2 pr-3 text-right">Qty</th><th className="py-2 pr-3 text-right">Revenue</th><th className="py-2 text-right">Profit</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data.topProducts.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-2 pr-3"><div className="font-medium text-slate-900">{p.name}</div><div className="text-xs text-slate-500">{p.sku}</div></td>
                        <td className="py-2 pr-3 text-right">{num(p.quantity)}</td>
                        <td className="py-2 pr-3 text-right">{money(p.revenue)}</td>
                        <td className="py-2 text-right">{money(p.profit)}</td>
                      </tr>
                    ))}
                    {!data.topProducts.length && <tr><td colSpan={4} className="py-6 text-center text-slate-400">No sales in this period</td></tr>}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="space-y-6">
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-base font-semibold"><AlertTriangle size={18} className="text-amber-500" /> Low stock</h2>
                  <span className="text-xs text-slate-500">{inv.lowStockCount} items · {inv.outOfStockCount} out</span>
                </div>
                <ul className="divide-y divide-slate-100">
                  {lowStock.slice(0, 6).map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span className="truncate">{p.name}</span>
                      <StockBadge qty={p.stockQuantity} threshold={p.lowStockThreshold} unit={p.unit} />
                    </li>
                  ))}
                  {!lowStock.length && <li className="py-3 text-sm text-slate-400">All stock levels healthy</li>}
                </ul>
                {lowStock.length > 0 && (
                  <Link to="/admin/inventory?lowStock=1" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:underline">
                    Restock items <ArrowRight size={14} />
                  </Link>
                )}
              </Card>

              <Card className="p-5">
                <h2 className="mb-3 text-base font-semibold">Payment methods</h2>
                <ul className="space-y-3 text-sm">
                  {data.byPaymentMethod.map((m) => (
                    <li key={m.method}>
                      <div className="mb-1 flex justify-between"><span className="font-medium">{m.method}</span><span className="tabular-nums text-slate-600">{money(m.amount)} · {num(m.count)}</span></div>
                      <div className="h-2 rounded-full bg-slate-100">
                        <div className="h-2 rounded-full" style={{ width: `${payTotal ? (m.amount / payTotal) * 100 : 0}%`, background: "var(--series-1, #257de0)" }} />
                      </div>
                    </li>
                  ))}
                  {!data.byPaymentMethod.length && <li className="text-slate-400">No sales in this period</li>}
                </ul>
              </Card>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
