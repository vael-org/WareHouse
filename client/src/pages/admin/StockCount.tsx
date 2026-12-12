import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, Download, Printer, Search } from "lucide-react";
import { api, errorMessage, saveCsv } from "../../lib/api";
import { dateTime, money, num } from "../../lib/format";
import { useAuth } from "../../lib/auth";
import { Badge, Button, Card, ErrorBanner, Input, Modal, PageHeader, Select, cx } from "../../components/ui";
import type { AdminProduct, StockCount as Count } from "../../types";

/**
 * Stock-take: count what is on the shelf; the counted figure becomes the stock
 * level and each difference is logged against the count. Products left blank are not changed.
 */
export default function StockCount() {
  const { settings } = useAuth();
  const [tab, setTab] = useState<"count" | "history">("count");
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [counted, setCounted] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [counts, setCounts] = useState<Count[]>([]);
  const [result, setResult] = useState<Count | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadProducts = () => api<{ products: AdminProduct[] }>("/admin/products").then((r) => setProducts(r.products)).catch((e) => setError(errorMessage(e)));
  const loadCounts = () => api<{ counts: Count[] }>("/admin/stock-counts").then((r) => setCounts(r.counts));
  useEffect(() => { loadProducts(); loadCounts(); }, []);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category))].sort(), [products]);
  const inScope = products.filter((p) => !category || p.category === category);
  const visible = inScope.filter((p) => !search || `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase()));
  const entered = inScope.filter((p) => counted[p.id] !== undefined && counted[p.id] !== "");
  const diffs = entered.map((p) => ({ p, diff: Number(counted[p.id]) - p.stockQuantity })).filter((d) => d.diff !== 0);
  const valueChange = diffs.reduce((a, d) => a + d.diff * d.p.costPrice, 0);

  const apply = async () => {
    setBusy(true);
    try {
      const r = await api<{ count: Count }>("/admin/stock-counts", {
        method: "POST",
        body: { category: category || null, note: note || null, lines: entered.map((p) => ({ productId: p.id, countedQuantity: Math.floor(Number(counted[p.id])) })) },
      });
      setResult(r.count);
      setCounted({});
      setNote("");
      setConfirming(false);
      loadProducts();
      loadCounts();
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const sheetCsv = () =>
    saveCsv(`count-sheet-${category || "all"}-${new Date().toISOString().slice(0, 10)}.csv`, ["sku", "name", "category", "unit", "counted"],
      inScope.map((p) => [p.sku, p.name, p.category, p.unit, ""]));

  return (
    <div>
      <PageHeader title="Stock-take" subtitle="Count the shelves and correct the system to match" />
      <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-1 text-sm">
        <button onClick={() => setTab("count")} className={cx("rounded-md px-4 py-1.5 font-medium", tab === "count" ? "bg-white shadow-sm" : "text-slate-600")}>New count</button>
        <button onClick={() => setTab("history")} className={cx("rounded-md px-4 py-1.5 font-medium", tab === "history" ? "bg-white shadow-sm" : "text-slate-600")}>Past counts ({counts.length})</button>
      </div>
      <ErrorBanner message={error} />

      {tab === "count" ? (
        <>
          <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
            <Select className="w-48" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
              <option value="">All categories</option>
              {categories.map((c) => <option key={c}>{c}</option>)}
            </Select>
            <div className="relative min-w-48 flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="Find product…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={() => window.print()}><Printer size={16} /> Print sheet</Button>
            <Button variant="secondary" onClick={sheetCsv}><Download size={16} /> Sheet CSV</Button>
          </Card>
          <p className="mb-3 text-sm text-slate-600">
            Type the quantity you count for each product. Leave a row blank to skip it. Expected figures are hidden on the printed sheet so the count is blind.
          </p>

          <div id="print-area">
            <div className="mb-3 hidden print:block">
              <div className="text-lg font-bold">{settings.shopName}: count sheet</div>
              <div>{category || "All categories"} · {new Date().toLocaleDateString()} · Counted by: ____________</div>
            </div>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-3">Product</th><th className="px-4 py-3">Category</th><th className="no-print px-4 py-3 text-right">Expected</th><th className="px-4 py-3 text-right">Counted</th><th className="no-print px-4 py-3 text-right">Difference</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {visible.map((p) => {
                    const v = counted[p.id];
                    const diff = v === undefined || v === "" ? null : Number(v) - p.stockQuantity;
                    return (
                      <tr key={p.id} className={diff ? "bg-amber-50/60" : ""}>
                        <td className="px-4 py-2"><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.sku} · {p.unit}</div></td>
                        <td className="px-4 py-2 text-slate-600">{p.category}</td>
                        <td className="no-print px-4 py-2 text-right text-slate-600">{num(p.stockQuantity)}</td>
                        <td className="px-4 py-2 text-right">
                          <Input type="number" min={0} step={1} className="no-print ml-auto w-24 text-right" value={v ?? ""} placeholder="-"
                            onChange={(e) => setCounted({ ...counted, [p.id]: e.target.value })} aria-label={`Counted ${p.name}`} />
                          <span className="hidden print:inline-block print:w-24 print:border-b print:border-slate-400">&nbsp;</span>
                        </td>
                        <td className={cx("no-print px-4 py-2 text-right font-medium", diff == null ? "text-slate-300" : diff < 0 ? "text-rose-600" : diff > 0 ? "text-emerald-700" : "text-slate-500")}>
                          {diff == null ? "-" : diff === 0 ? "✓" : `${diff > 0 ? "+" : ""}${num(diff)}`}
                        </td>
                      </tr>
                    );
                  })}
                  {!visible.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No products</td></tr>}
                </tbody>
              </table>
            </Card>
          </div>

          <Card className="sticky bottom-4 mt-4 flex flex-wrap items-center gap-4 p-4 shadow-lg">
            <div className="text-sm text-slate-600">
              <strong className="text-slate-900">{entered.length}</strong> counted · <strong className="text-slate-900">{diffs.length}</strong> differ ·
              value change <strong className={valueChange < 0 ? "text-rose-600" : "text-emerald-700"}>{money(valueChange)}</strong> at cost
            </div>
            <Input className="min-w-48 flex-1" placeholder="Note (optional), e.g. Monthly count, aisle 3" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button disabled={!entered.length || busy} onClick={() => setConfirming(true)}><ClipboardCheck size={16} /> Apply count</Button>
          </Card>
        </>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Count</th><th className="px-4 py-3">When</th><th className="px-4 py-3">By</th><th className="px-4 py-3">Scope</th><th className="px-4 py-3 text-right">Counted</th><th className="px-4 py-3 text-right">Changed</th><th className="px-4 py-3 text-right">Net units</th><th className="px-4 py-3 text-right">Value change</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {counts.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setResult(c)}>
                  <td className="px-4 py-3 font-medium text-indigo-600">#{c.id}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dateTime(c.createdAt)}</td>
                  <td className="px-4 py-3">{c.performedBy}</td>
                  <td className="px-4 py-3">{c.category ?? "All"}{c.note && <div className="text-xs text-slate-500">{c.note}</div>}</td>
                  <td className="px-4 py-3 text-right">{c.linesCounted}</td>
                  <td className="px-4 py-3 text-right">{c.linesChanged}</td>
                  <td className={`px-4 py-3 text-right ${c.netUnits < 0 ? "text-rose-600" : ""}`}>{c.netUnits > 0 ? "+" : ""}{num(c.netUnits)}</td>
                  <td className={`px-4 py-3 text-right ${c.valueChange < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money(c.valueChange)}</td>
                </tr>
              ))}
              {!counts.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No counts yet</td></tr>}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={confirming} title="Apply this count?" onClose={() => setConfirming(false)}>
        <div className="space-y-3 text-sm">
          <p>Stock for <strong>{entered.length}</strong> products will be set to the counted figures. <strong>{diffs.length}</strong> of them change:</p>
          <ul className="max-h-60 divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200">
            {diffs.map(({ p, diff }) => (
              <li key={p.id} className="flex justify-between px-3 py-1.5 tabular-nums">
                <span>{p.name}</span>
                <span>{num(p.stockQuantity)} → {counted[p.id]} <span className={diff < 0 ? "text-rose-600" : "text-emerald-700"}>({diff > 0 ? "+" : ""}{diff})</span></span>
              </li>
            ))}
            {!diffs.length && <li className="px-3 py-2 text-slate-500">Everything matches. The count is still recorded.</li>}
          </ul>
          <p className="text-slate-600">Sales made since you counted will make the shelf differ slightly; apply soon after counting.</p>
          <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setConfirming(false)}>Back</Button><Button onClick={apply} disabled={busy}>Apply count</Button></div>
        </div>
      </Modal>

      {result && (
        <Modal open wide title={`Stock count #${result.id}`} onClose={() => setResult(null)}>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <Badge>{result.linesCounted} counted</Badge>
            <Badge tone="amber">{result.linesChanged} changed</Badge>
            <Badge tone={result.valueChange < 0 ? "red" : "green"}>{money(result.valueChange)} at cost</Badge>
            <span className="text-slate-500">{dateTime(result.createdAt)} · {result.performedBy}</span>
          </div>
          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-white text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Product</th><th className="py-2 text-right">Expected</th><th className="py-2 text-right">Counted</th><th className="py-2 text-right">Difference</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {[...result.lines].sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference)).map((l) => (
                  <tr key={l.productId}>
                    <td className="py-1.5">{l.name} <span className="text-xs text-slate-500">{l.sku}</span></td>
                    <td className="py-1.5 text-right">{num(l.expectedQuantity)}</td>
                    <td className="py-1.5 text-right">{num(l.countedQuantity)}</td>
                    <td className={`py-1.5 text-right font-medium ${l.difference < 0 ? "text-rose-600" : l.difference > 0 ? "text-emerald-700" : "text-slate-400"}`}>{l.difference > 0 ? "+" : ""}{l.difference}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}
