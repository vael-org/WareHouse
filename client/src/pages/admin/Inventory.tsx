import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Archive, ArchiveRestore, History, PackageMinus, PackagePlus, Pencil, Plus, Search } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { dateTime, money, num, pct } from "../../lib/format";
import { useLiveStock } from "../../lib/live";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader, Select, StockBadge, Textarea } from "../../components/ui";
import type { AdminProduct, StockLog } from "../../types";

const ACTION_LABEL: Record<StockLog["actionType"], { label: string; tone: "green" | "blue" | "red" | "indigo" }> = {
  PURCHASE_ADD: { label: "Purchase", tone: "green" },
  SALE_DEDUCT: { label: "Sale", tone: "blue" },
  DAMAGE_ADJUSTMENT: { label: "Damage / loss", tone: "red" },
  RETURN: { label: "Return", tone: "indigo" },
};
export { ACTION_LABEL };

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const lowStockOnly = params.get("lowStock") === "1";
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"active" | "archived" | "all">("active");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminProduct | "new" | null>(null);
  const [restocking, setRestocking] = useState<AdminProduct | null>(null);
  const [adjusting, setAdjusting] = useState<AdminProduct | null>(null);
  const [history, setHistory] = useState<AdminProduct | null>(null);

  const load = useCallback(() => {
    api<{ products: AdminProduct[] }>("/admin/products", { query: { search, status, lowStockOnly: lowStockOnly || undefined } })
      .then((r) => { setProducts(r.products); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [search, status, lowStockOnly]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  useLiveStock({
    onStock: (updates) =>
      setProducts((ps) => ps.map((p) => {
        const u = updates.find((x) => x.id === p.id);
        return u ? { ...p, stockQuantity: u.stockQuantity, inventoryValue: Math.round(u.stockQuantity * p.costPrice * 100) / 100 } : p;
      })),
    onCatalog: load,
  });

  const categories = useMemo(() => [...new Set(products.map((p) => p.category))].sort(), [products]);
  const visible = category ? products.filter((p) => p.category === category) : products;
  const totalValue = visible.reduce((a, p) => a + p.inventoryValue, 0);

  const replace = (p: AdminProduct) => setProducts((ps) => ps.map((x) => (x.id === p.id ? p : x)));

  const toggleArchive = async (p: AdminProduct) => {
    if (p.isActive && !confirm(`Archive "${p.name}"? It will be hidden from the POS. Sales history is kept.`)) return;
    try {
      const r = p.isActive
        ? await api<{ product: AdminProduct }>(`/admin/products/${p.id}`, { method: "DELETE" })
        : await api<{ product: AdminProduct }>(`/admin/products/${p.id}`, { method: "PUT", body: { isActive: true } });
      load();
      replace(r.product);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div>
      <PageHeader
        title="Inventory"
        subtitle={`${num(visible.length)} products · ${money(totalValue)} at cost`}
        actions={<Button onClick={() => setEditing("new")}><Plus size={16} /> New product</Button>}
      />

      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search name or SKU…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select className="w-44" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </Select>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={lowStockOnly} onChange={(e) => setParams(e.target.checked ? { lowStock: "1" } : {})} />
          Low stock only
        </label>
      </Card>
      <ErrorBanner message={error} />

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Stock</th>
              <th className="px-4 py-3 text-right">Cost</th>
              <th className="px-4 py-3 text-right">Selling</th>
              <th className="px-4 py-3 text-right">Margin</th>
              <th className="px-4 py-3 text-right">Value</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {visible.map((p) => (
              <tr key={p.id} className={p.isActive ? "" : "bg-slate-50 text-slate-400"}>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{p.name} {!p.isActive && <Badge>Archived</Badge>}</div>
                  <div className="text-xs text-slate-500">{p.sku}</div>
                </td>
                <td className="px-4 py-3 text-slate-600">{p.category}</td>
                <td className="px-4 py-3"><StockBadge qty={p.stockQuantity} threshold={p.lowStockThreshold} unit={p.unit} /></td>
                <td className="px-4 py-3 text-right">{money(p.costPrice)}</td>
                <td className="px-4 py-3 text-right">{money(p.sellingPrice)}</td>
                <td className={`px-4 py-3 text-right ${p.marginPercent < 0 ? "text-rose-600" : ""}`}>{pct(p.marginPercent)}</td>
                <td className="px-4 py-3 text-right">{money(p.inventoryValue)}</td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    <IconBtn title="Restock / purchase" onClick={() => setRestocking(p)} disabled={!p.isActive}><PackagePlus size={16} /></IconBtn>
                    <IconBtn title="Adjust (damage / return)" onClick={() => setAdjusting(p)} disabled={!p.isActive}><PackageMinus size={16} /></IconBtn>
                    <IconBtn title="Stock history" onClick={() => setHistory(p)}><History size={16} /></IconBtn>
                    <IconBtn title="Edit" onClick={() => setEditing(p)}><Pencil size={16} /></IconBtn>
                    <IconBtn title={p.isActive ? "Archive" : "Restore"} onClick={() => toggleArchive(p)}>
                      {p.isActive ? <Archive size={16} /> : <ArchiveRestore size={16} />}
                    </IconBtn>
                  </div>
                </td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No products found</td></tr>}
          </tbody>
        </table>
      </Card>

      {editing && <ProductFormModal product={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {restocking && <RestockModal product={restocking} onClose={() => setRestocking(null)} onSaved={(p) => { replace(p); setRestocking(null); }} />}
      {adjusting && <AdjustModal product={adjusting} onClose={() => setAdjusting(null)} onSaved={(p) => { replace(p); setAdjusting(null); }} />}
      {history && <HistoryModal product={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function IconBtn(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} aria-label={props.title} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-30 disabled:hover:bg-transparent" />;
}

function useSubmit<T>(fn: () => Promise<T>, onDone: (r: T) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function ProductFormModal({ product, onClose, onSaved }: { product: AdminProduct | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    sku: product?.sku ?? "",
    name: product?.name ?? "",
    category: product?.category ?? "",
    description: product?.description ?? "",
    unit: product?.unit ?? "pcs",
    initialQuantity: "0",
    lowStockThreshold: String(product?.lowStockThreshold ?? 10),
    costPrice: product ? String(product.costPrice) : "",
    sellingPrice: product ? String(product.sellingPrice) : "",
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const cost = Number(f.costPrice), sell = Number(f.sellingPrice);
  const margin = sell > 0 ? ((sell - cost) / sell) * 100 : 0;

  const { busy, error, submit } = useSubmit(async () => {
    const body = {
      sku: f.sku, name: f.name, category: f.category, description: f.description || null, unit: f.unit,
      lowStockThreshold: Number(f.lowStockThreshold), costPrice: cost, sellingPrice: sell,
      ...(!product && { initialQuantity: Number(f.initialQuantity) }),
    };
    return product
      ? api(`/admin/products/${product.id}`, { method: "PUT", body })
      : api("/admin/products", { method: "POST", body });
  }, onSaved);

  return (
    <Modal open title={product ? `Edit ${product.name}` : "New product"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="SKU / Barcode"><Input required value={f.sku} onChange={set("sku")} /></Field>
          <Field label="Name"><Input required value={f.name} onChange={set("name")} /></Field>
          <Field label="Category"><Input required value={f.category} onChange={set("category")} list="categories" placeholder="e.g. Electronics" /></Field>
          <Field label="Unit"><Input required value={f.unit} onChange={set("unit")} placeholder="pcs, box, kg…" /></Field>
          <Field label="Cost price (real amount)" hint="Admin-only. Never shown to shopkeepers.">
            <Input required type="number" min="0" step="0.01" value={f.costPrice} onChange={set("costPrice")} />
          </Field>
          <Field label="Selling price" hint={sell > 0 ? `Margin ${margin.toFixed(1)}% · ${money(sell - cost)} per unit` : undefined}>
            <Input required type="number" min="0" step="0.01" value={f.sellingPrice} onChange={set("sellingPrice")} />
          </Field>
          {!product && (
            <Field label="Initial quantity" hint="Logged as a PURCHASE_ADD entry.">
              <Input type="number" min="0" step="1" value={f.initialQuantity} onChange={set("initialQuantity")} />
            </Field>
          )}
          <Field label="Low-stock alert threshold"><Input type="number" min="0" step="1" value={f.lowStockThreshold} onChange={set("lowStockThreshold")} /></Field>
        </div>
        <Field label="Description (optional)"><Textarea rows={2} value={f.description} onChange={set("description")} /></Field>
        {product && <p className="text-xs text-slate-500">Stock quantity can only change through Restock, Adjust, or Sales so every unit is audited.</p>}
        {sell > 0 && sell < cost && <p className="text-sm text-amber-700">⚠ Selling price is below cost.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save product"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function RestockModal({ product, onClose, onSaved }: { product: AdminProduct; onClose: () => void; onSaved: (p: AdminProduct) => void }) {
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState(String(product.costPrice));
  const [sell, setSell] = useState(String(product.sellingPrice));
  const [note, setNote] = useState("");
  const costChanged = Number(cost) !== product.costPrice;
  const sellChanged = Number(sell) !== product.sellingPrice;

  const { busy, error, submit } = useSubmit(
    () => api<{ product: AdminProduct }>(`/admin/products/${product.id}/restock`, {
      method: "POST",
      body: {
        quantity: Number(qty),
        ...(costChanged && { unitCostPrice: Number(cost) }),
        ...(sellChanged && { sellingPrice: Number(sell) }),
        note: note || undefined,
      },
    }),
    (r) => onSaved(r.product),
  );

  return (
    <Modal open title={`Restock · ${product.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Current stock: <strong>{num(product.stockQuantity)} {product.unit}</strong>
          {Number(qty) > 0 && <> → <strong className="text-emerald-700">{num(product.stockQuantity + Number(qty))}</strong></>}
        </div>
        <Field label="Quantity purchased"><Input required type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Unit cost price" hint={costChanged ? `Was ${money(product.costPrice)} - will update` : "Unchanged"}>
            <Input required type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          <Field label="Selling price" hint={sellChanged ? `Was ${money(product.sellingPrice)} - will update` : "Unchanged"}>
            <Input required type="number" min="0" step="0.01" value={sell} onChange={(e) => setSell(e.target.value)} />
          </Field>
        </div>
        <Field label="Note (supplier, PO number…)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {Number(qty) > 0 && <p className="text-sm text-slate-600">Purchase total: <strong>{money(Number(qty) * Number(cost))}</strong></p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add stock"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function AdjustModal({ product, onClose, onSaved }: { product: AdminProduct; onClose: () => void; onSaved: (p: AdminProduct) => void }) {
  const [type, setType] = useState<"DAMAGE_ADJUSTMENT" | "RETURN">("DAMAGE_ADJUSTMENT");
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  const delta = (type === "RETURN" ? 1 : -1) * Number(qty || 0);
  const { busy, error, submit } = useSubmit(
    () => api<{ product: AdminProduct }>(`/admin/products/${product.id}/adjust`, { method: "POST", body: { type, quantity: Number(qty), note } }),
    (r) => onSaved(r.product),
  );
  return (
    <Modal open title={`Adjust stock · ${product.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="Adjustment type">
          <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="DAMAGE_ADJUSTMENT">Damaged / expired / lost (remove stock)</option>
            <option value="RETURN">Customer return (add back to stock)</option>
          </Select>
        </Field>
        <Field label="Quantity">
          <Input required type="number" min="1" max={type === "DAMAGE_ADJUSTMENT" ? product.stockQuantity : undefined} step="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Reason (required)"><Textarea required minLength={3} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Water damage in aisle 4" /></Field>
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          {num(product.stockQuantity)} → <strong className={delta < 0 ? "text-rose-700" : "text-emerald-700"}>{num(product.stockQuantity + delta)}</strong> {product.unit}
          {type === "DAMAGE_ADJUSTMENT" && Number(qty) > 0 && <> · write-off {money(Number(qty) * product.costPrice)} at cost</>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={type === "DAMAGE_ADJUSTMENT" ? "danger" : "primary"} disabled={busy}>{busy ? "Saving…" : "Record adjustment"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function HistoryModal({ product, onClose }: { product: AdminProduct; onClose: () => void }) {
  const [logs, setLogs] = useState<StockLog[] | null>(null);
  useEffect(() => { api<{ logs: StockLog[] }>(`/admin/products/${product.id}/logs`).then((r) => setLogs(r.logs)); }, [product.id]);
  return (
    <Modal open wide title={`Stock history · ${product.name}`} onClose={onClose}>
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white text-left text-xs text-slate-500">
            <tr><th className="py-2 pr-3">When</th><th className="py-2 pr-3">Action</th><th className="py-2 pr-3 text-right">Change</th><th className="py-2 pr-3 text-right">After</th><th className="py-2 pr-3 text-right">Unit cost</th><th className="py-2 pr-3">By</th><th className="py-2">Note</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {logs?.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{dateTime(l.timestamp)}</td>
                <td className="py-2 pr-3"><Badge tone={ACTION_LABEL[l.actionType].tone}>{ACTION_LABEL[l.actionType].label}</Badge></td>
                <td className={`py-2 pr-3 text-right font-medium ${l.quantityChanged < 0 ? "text-rose-600" : "text-emerald-700"}`}>{l.quantityChanged > 0 ? "+" : ""}{num(l.quantityChanged)}</td>
                <td className="py-2 pr-3 text-right">{num(l.stockAfter)}</td>
                <td className="py-2 pr-3 text-right">{money(l.costPriceAtTime)}</td>
                <td className="py-2 pr-3">{l.performedBy}</td>
                <td className="py-2 text-slate-600">{l.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {logs && !logs.length && <p className="py-6 text-center text-slate-400">No movements yet</p>}
      </div>
    </Modal>
  );
}
