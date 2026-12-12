import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import JsBarcode from "jsbarcode";
import { Printer, Search, X } from "lucide-react";
import { api } from "../../lib/api";
import { money } from "../../lib/format";
import { useAuth } from "../../lib/auth";
import { Button, Card, Input, PageHeader } from "../../components/ui";
import type { AdminProduct } from "../../types";

/** Shelf / product labels: name, price and a CODE128 barcode of the SKU, three across on A4. */
export default function Labels() {
  const [params] = useSearchParams();
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [copies, setCopies] = useState<Record<number, number>>({});
  const [search, setSearch] = useState("");
  const [showPrice, setShowPrice] = useState(true);

  useEffect(() => {
    api<{ products: AdminProduct[] }>("/admin/products").then((r) => {
      setProducts(r.products);
      const ids = (params.get("ids") ?? "").split(",").map(Number).filter(Boolean);
      setCopies(Object.fromEntries(ids.map((id) => [id, 1])));
    });
  }, [params]);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const chosen = Object.entries(copies).map(([id, n]) => ({ p: byId.get(Number(id))!, n })).filter((x) => x.p);
  const matches = search ? products.filter((p) => !(p.id in copies) && `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase())).slice(0, 8) : [];
  const labels = chosen.flatMap(({ p, n }) => Array.from({ length: n }, (_, i) => ({ p, key: `${p.id}-${i}` })));

  return (
    <div>
      <PageHeader title="Barcode labels" subtitle="Print SKU barcodes for shelves and products; the POS scanner reads them"
        actions={<Button disabled={!labels.length} onClick={() => window.print()}><Printer size={16} /> Print {labels.length} labels</Button>} />
      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <Card className="no-print h-fit space-y-3 p-4">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Add product…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {matches.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                {matches.map((p) => (
                  <li key={p.id}><button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => { setCopies({ ...copies, [p.id]: 1 }); setSearch(""); }}>{p.name} <span className="text-slate-500">{p.sku}</span></button></li>
                ))}
              </ul>
            )}
          </div>
          <ul className="divide-y divide-slate-100">
            {chosen.map(({ p, n }) => (
              <li key={p.id} className="flex items-center gap-2 py-2 text-sm">
                <span className="flex-1">{p.name}<div className="text-xs text-slate-500">{p.sku}</div></span>
                <Input type="number" min={1} max={500} className="w-16 text-right" value={n} aria-label={`Copies of ${p.name}`}
                  onChange={(e) => setCopies({ ...copies, [p.id]: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} />
                <button onClick={() => { const c = { ...copies }; delete c[p.id]; setCopies(c); }} className="p-1 text-slate-400 hover:text-rose-600" aria-label={`Remove ${p.name}`}><X size={16} /></button>
              </li>
            ))}
            {!chosen.length && <li className="py-6 text-center text-sm text-slate-400">Search above, or tick products in Inventory and choose "Print barcode labels".</li>}
          </ul>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> Show selling price
          </label>
        </Card>
        <div id="print-area" className="label-sheet grid grid-cols-2 gap-2 md:grid-cols-3">
          {labels.map(({ p, key }) => <Label key={key} product={p} showPrice={showPrice} />)}
        </div>
      </div>
    </div>
  );
}

function Label({ product, showPrice }: { product: AdminProduct; showPrice: boolean }) {
  const { settings } = useAuth();
  const ref = useRef<SVGSVGElement>(null);
  const [valid, setValid] = useState(true);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, product.sku, { format: "CODE128", height: 42, width: 1.6, fontSize: 12, margin: 0 });
      setValid(true);
    } catch {
      setValid(false); // characters CODE128 cannot encode
    }
  }, [product.sku]);
  return (
    <div className="label flex flex-col items-center rounded-md border border-slate-200 bg-white px-2 py-3 text-center">
      <div className="text-[10px] uppercase tracking-wide text-slate-500">{settings.shopName}</div>
      <div className="line-clamp-2 text-sm font-medium leading-tight">{product.name}</div>
      {showPrice && <div className="text-lg font-bold">{money(product.sellingPrice)}</div>}
      {valid ? <svg ref={ref} className="mt-1 max-w-full" /> : <div className="mt-1 text-xs text-rose-600">SKU cannot be encoded</div>}
    </div>
  );
}
