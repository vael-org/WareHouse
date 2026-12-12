import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Archive, ArchiveRestore, Download, FileUp, History, ImageOff, PackageMinus, PackagePlus, Pencil, Plus, Search, Tag, Trash2, Upload,
} from "lucide-react";
import { api, downloadFile, errorMessage, saveCsv } from "../../lib/api";
import { money, num, pct } from "../../lib/format";
import { useLiveStock } from "../../lib/live";
import { IMPORT_TEMPLATE, readProductSheet, resizeImage } from "../../lib/files";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader, Select, StockBadge, Textarea, cx } from "../../components/ui";
import { PriceLogTable, StockLogTable } from "../../components/LogTables";
import type { AdminProduct, PriceLog, StockLog, Supplier } from "../../types";

export default function Inventory() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const lowStockOnly = params.get("lowStock") === "1";
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [status, setStatus] = useState<"active" | "archived" | "all">("active");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminProduct | "new" | null>(null);
  const [restocking, setRestocking] = useState<AdminProduct | null>(null);
  const [adjusting, setAdjusting] = useState<AdminProduct | null>(null);
  const [history, setHistory] = useState<AdminProduct | null>(null);
  const [importing, setImporting] = useState(false);

  const load = useCallback(() => {
    api<{ products: AdminProduct[] }>("/admin/products", {
      query: { search, status, supplierId: supplierId || undefined, lowStockOnly: lowStockOnly || undefined },
    })
      .then((r) => { setProducts(r.products); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [search, status, supplierId, lowStockOnly]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  useEffect(() => { api<{ suppliers: Supplier[] }>("/admin/suppliers").then((r) => setSuppliers(r.suppliers)).catch(() => {}); }, []);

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
  const allSelected = visible.length > 0 && visible.every((p) => selected.has(p.id));

  const replace = (p: AdminProduct) => setProducts((ps) => ps.map((x) => (x.id === p.id ? p : x)));
  const toggle = (id: number) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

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
        subtitle={`${num(visible.length)} products · ${money(totalValue)} at average cost`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}><FileUp size={16} /> Import</Button>
            <Button variant="secondary" onClick={() => downloadFile("/admin/export/products.csv").catch((e) => setError(errorMessage(e)))}><Download size={16} /> Export</Button>
            <Button onClick={() => setEditing("new")}><Plus size={16} /> New product</Button>
          </>
        }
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
        <Select className="w-44" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label="Supplier">
          <option value="">All suppliers</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Select className="w-32" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">All</option>
        </Select>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={lowStockOnly} onChange={(e) => setParams(e.target.checked ? { lowStock: "1" } : {})} />
          Low stock only
        </label>
      </Card>
      {selected.size > 0 && (
        <div className="mb-4 flex items-center justify-between rounded-lg bg-indigo-50 px-4 py-2 text-sm text-indigo-900">
          <span>{selected.size} selected</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button onClick={() => navigate(`/admin/labels?ids=${[...selected].join(",")}`)}><Tag size={16} /> Print barcode labels</Button>
          </div>
        </div>
      )}
      <ErrorBanner message={error} />

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="w-10 px-4 py-3">
                <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={allSelected} aria-label="Select all"
                  onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map((p) => p.id)))} />
              </th>
              <th className="px-2 py-3">Product</th>
              <th className="px-4 py-3">Supplier</th>
              <th className="px-4 py-3">Stock</th>
              <th className="px-4 py-3 text-right">Avg cost</th>
              <th className="px-4 py-3 text-right">Selling</th>
              <th className="px-4 py-3 text-right">Margin</th>
              <th className="px-4 py-3 text-right">Value</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {visible.map((p) => (
              <tr key={p.id} className={p.isActive ? "" : "bg-slate-50 text-slate-400"}>
                <td className="px-4 py-3"><input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.name}`} /></td>
                <td className="px-2 py-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-100">
                      {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ImageOff size={16} className="text-slate-300" />}
                    </div>
                    <div>
                      <div className="font-medium text-slate-900">{p.name} {!p.isActive && <Badge>Archived</Badge>}</div>
                      <div className="text-xs text-slate-500">{p.sku} · {p.category}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-slate-600">{p.supplier?.name ?? <span className="text-slate-300">-</span>}</td>
                <td className="px-4 py-3">
                  <StockBadge qty={p.stockQuantity} threshold={p.lowStockThreshold} unit={p.unit} />
                  {p.onOrder > 0 && <div className="mt-1 text-xs text-indigo-600">+{num(p.onOrder)} on order</div>}
                </td>
                <td className="px-4 py-3 text-right">{money(p.costPrice)}</td>
                <td className="px-4 py-3 text-right">{money(p.sellingPrice)}</td>
                <td className={`px-4 py-3 text-right ${p.marginPercent < 0 ? "text-rose-600" : ""}`}>{pct(p.marginPercent)}</td>
                <td className="px-4 py-3 text-right">{money(p.inventoryValue)}</td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    <IconBtn title="Restock / purchase" onClick={() => setRestocking(p)} disabled={!p.isActive}><PackagePlus size={16} /></IconBtn>
                    <IconBtn title="Adjust (damage / return)" onClick={() => setAdjusting(p)} disabled={!p.isActive}><PackageMinus size={16} /></IconBtn>
                    <IconBtn title="Stock and price history" onClick={() => setHistory(p)}><History size={16} /></IconBtn>
                    <IconBtn title="Edit" onClick={() => setEditing(p)}><Pencil size={16} /></IconBtn>
                    <IconBtn title={p.isActive ? "Archive" : "Restore"} onClick={() => toggleArchive(p)}>
                      {p.isActive ? <Archive size={16} /> : <ArchiveRestore size={16} />}
                    </IconBtn>
                  </div>
                </td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No products found</td></tr>}
          </tbody>
        </table>
      </Card>

      {editing && (
        <ProductFormModal product={editing === "new" ? null : editing} suppliers={suppliers} categories={categories}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {restocking && <RestockModal product={restocking} onClose={() => setRestocking(null)} onSaved={(p) => { replace(p); setRestocking(null); }} />}
      {adjusting && <AdjustModal product={adjusting} onClose={() => setAdjusting(null)} onSaved={(p) => { replace(p); setAdjusting(null); }} />}
      {history && <HistoryModal product={history} onClose={() => setHistory(null)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} onApplied={() => { setImporting(false); load(); }} />}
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

function ProductFormModal({ product, suppliers, categories, onClose, onSaved }: {
  product: AdminProduct | null; suppliers: Supplier[]; categories: string[]; onClose: () => void; onSaved: () => void;
}) {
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
    supplierId: product?.supplierId ? String(product.supplierId) : "",
    purchaseUnit: product?.purchaseUnit ?? "",
    unitsPerPurchaseUnit: String(product?.unitsPerPurchaseUnit ?? 1),
  });
  const [image, setImage] = useState<string | null>(product?.imageUrl ?? null);
  const [imageChange, setImageChange] = useState<string | "remove" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const cost = Number(f.costPrice), sell = Number(f.sellingPrice);
  const margin = sell > 0 ? ((sell - cost) / sell) * 100 : 0;

  const pickImage = async (file?: File) => {
    if (!file) return;
    const dataUrl = await resizeImage(file);
    setImage(dataUrl);
    setImageChange(dataUrl);
  };

  const { busy, error, submit } = useSubmit(async () => {
    const body = {
      sku: f.sku, name: f.name, category: f.category, description: f.description || null, unit: f.unit,
      lowStockThreshold: Number(f.lowStockThreshold), costPrice: cost, sellingPrice: sell,
      supplierId: f.supplierId ? Number(f.supplierId) : null,
      purchaseUnit: f.purchaseUnit || null,
      unitsPerPurchaseUnit: f.purchaseUnit ? Math.max(1, Number(f.unitsPerPurchaseUnit) || 1) : 1,
      ...(!product && { initialQuantity: Number(f.initialQuantity) }),
    };
    const r = product
      ? await api<{ product: AdminProduct }>(`/admin/products/${product.id}`, { method: "PUT", body })
      : await api<{ product: AdminProduct }>("/admin/products", { method: "POST", body });
    if (imageChange === "remove") await api(`/admin/products/${r.product.id}/image`, { method: "DELETE" });
    else if (imageChange) await api(`/admin/products/${r.product.id}/image`, { method: "PUT", body: { dataUrl: imageChange } });
    return r;
  }, onSaved);

  return (
    <Modal open title={product ? `Edit ${product.name}` : "New product"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <div className="flex items-center gap-4">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
            {image ? <img src={image} alt="" className="h-full w-full object-cover" /> : <ImageOff size={24} className="text-slate-300" />}
          </div>
          <div className="space-y-2">
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}><Upload size={16} /> {image ? "Replace photo" : "Add photo"}</Button>
              {image && <Button type="button" variant="ghost" onClick={() => { setImage(null); setImageChange("remove"); }}><Trash2 size={16} /> Remove</Button>}
            </div>
            <p className="text-xs text-slate-500">Shown on the till. Resized in your browser before upload.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="SKU / Barcode"><Input required value={f.sku} onChange={set("sku")} /></Field>
          <Field label="Name"><Input required value={f.name} onChange={set("name")} /></Field>
          <Field label="Category">
            <Input required value={f.category} onChange={set("category")} list="categories" placeholder="e.g. Electronics" />
            <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Selling unit"><Input required value={f.unit} onChange={set("unit")} placeholder="pcs, bottle, kg…" /></Field>
          <Field label="Cost price per unit" hint={product ? "Weighted average. Restocks update it automatically." : "Admin-only. Never shown to shopkeepers."}>
            <Input required type="number" min="0" step="0.0001" value={f.costPrice} onChange={set("costPrice")} />
          </Field>
          <Field label="Selling price" hint={sell > 0 ? `Margin ${margin.toFixed(1)}% · ${money(sell - cost)} per unit` : undefined}>
            <Input required type="number" min="0" step="0.01" value={f.sellingPrice} onChange={set("sellingPrice")} />
          </Field>
          <Field label="Supplier">
            <Select value={f.supplierId} onChange={set("supplierId")}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="Low-stock alert threshold"><Input type="number" min="0" step="1" value={f.lowStockThreshold} onChange={set("lowStockThreshold")} /></Field>
          <Field label="Purchase unit (optional)" hint="How the supplier sells it, e.g. case or carton">
            <Input value={f.purchaseUnit} onChange={set("purchaseUnit")} placeholder="case" />
          </Field>
          <Field label={`${f.unit || "Units"} per ${f.purchaseUnit || "purchase unit"}`}>
            <Input type="number" min="1" step="1" disabled={!f.purchaseUnit} value={f.unitsPerPurchaseUnit} onChange={set("unitsPerPurchaseUnit")} />
          </Field>
          {!product && (
            <Field label="Initial quantity" hint="Logged as a purchase entry.">
              <Input type="number" min="0" step="1" value={f.initialQuantity} onChange={set("initialQuantity")} />
            </Field>
          )}
        </div>
        <Field label="Description (optional)"><Textarea rows={2} value={f.description} onChange={set("description")} /></Field>
        {product && <p className="text-xs text-slate-500">Stock quantity only changes through restocks, adjustments, stock-takes and sales, so every unit is audited. Price changes go to price history.</p>}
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
  const pack = product.purchaseUnit && product.unitsPerPurchaseUnit > 1 ? product.unitsPerPurchaseUnit : null;
  const [byPack, setByPack] = useState(!!pack);
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState(String(pack ? +(product.costPrice * pack).toFixed(2) : product.costPrice));
  const [sell, setSell] = useState(String(product.sellingPrice));
  const [note, setNote] = useState("");

  const factor = byPack && pack ? pack : 1;
  const units = Math.floor(Number(qty || 0)) * factor;
  const unitCost = Number(cost) / factor;
  const sellChanged = Number(sell) !== product.sellingPrice;
  const onHand = Math.max(0, product.stockQuantity);
  const newAvg = units > 0 ? (onHand > 0 ? (onHand * product.costPrice + units * unitCost) / (onHand + units) : unitCost) : product.costPrice;

  const switchMode = (packs: boolean) => {
    if (!pack || packs === byPack) return;
    setCost(String(+(packs ? Number(cost) * pack : Number(cost) / pack).toFixed(4)));
    setQty("");
    setByPack(packs);
  };

  const { busy, error, submit } = useSubmit(
    () => api<{ product: AdminProduct }>(`/admin/products/${product.id}/restock`, {
      method: "POST",
      body: {
        quantity: units,
        unitCostPrice: Math.round(unitCost * 10000) / 10000,
        ...(sellChanged && { sellingPrice: Number(sell) }),
        note: [byPack && pack ? `${qty} ${product.purchaseUnit} × ${pack}` : "", note].filter(Boolean).join(" · ") || undefined,
      },
    }),
    (r) => onSaved(r.product),
  );

  const label = byPack && pack ? product.purchaseUnit! : product.unit;
  return (
    <Modal open title={`Restock · ${product.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        {pack && (
          <div className="inline-flex rounded-lg bg-slate-100 p-1 text-sm">
            {[true, false].map((packs) => (
              <button type="button" key={String(packs)} onClick={() => switchMode(packs)}
                className={cx("rounded-md px-3 py-1", byPack === packs ? "bg-white shadow-sm" : "text-slate-600")}>
                {packs ? `By ${product.purchaseUnit} (${pack} ${product.unit})` : `By ${product.unit}`}
              </button>
            ))}
          </div>
        )}
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Current stock: <strong>{num(product.stockQuantity)} {product.unit}</strong>
          {units > 0 && <> → <strong className="text-emerald-700">{num(product.stockQuantity + units)}</strong></>}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label={`Quantity (${label})`} hint={byPack && units > 0 ? `= ${num(units)} ${product.unit}` : undefined}>
            <Input required type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />
          </Field>
          <Field label={`Cost per ${label}`} hint={byPack ? `= ${money(unitCost)} per ${product.unit}` : undefined}>
            <Input required type="number" min="0" step="0.0001" value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
        </div>
        <Field label="Selling price" hint={sellChanged ? `Was ${money(product.sellingPrice)}; will update` : "Unchanged"}>
          <Input required type="number" min="0" step="0.01" value={sell} onChange={(e) => setSell(e.target.value)} />
        </Field>
        <Field label="Note (supplier, invoice number…)"><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {units > 0 && (
          <div className="space-y-1 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <div className="flex justify-between"><span className="text-slate-600">Purchase total</span><strong>{money(units * unitCost)}</strong></div>
            <div className="flex justify-between"><span className="text-slate-600">Average cost</span><span>{money(product.costPrice)} → <strong>{money(newAvg)}</strong></span></div>
            {Number(sell) > 0 && <div className="flex justify-between"><span className="text-slate-600">Margin at new cost</span><span>{pct(((Number(sell) - newAvg) / Number(sell)) * 100)}</span></div>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || units <= 0}>{busy ? "Saving…" : "Add stock"}</Button>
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
            <option value="RETURN">Found / returned outside a sale (add stock)</option>
          </Select>
        </Field>
        {type === "RETURN" && <p className="text-xs text-slate-500">For a customer bringing back something they bought, refund it from the sale instead, so the money is recorded too.</p>}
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
  const [tab, setTab] = useState<"stock" | "prices">("stock");
  const [logs, setLogs] = useState<StockLog[] | null>(null);
  const [prices, setPrices] = useState<PriceLog[] | null>(null);
  useEffect(() => {
    api<{ logs: StockLog[] }>(`/admin/products/${product.id}/logs`).then((r) => setLogs(r.logs));
    api<{ logs: PriceLog[] }>(`/admin/products/${product.id}/price-logs`).then((r) => setPrices(r.logs));
  }, [product.id]);
  return (
    <Modal open wide title={`History · ${product.name}`} onClose={onClose}>
      <div className="mb-3 inline-flex rounded-lg bg-slate-100 p-1 text-sm">
        {(["stock", "prices"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx("rounded-md px-3 py-1", tab === t ? "bg-white shadow-sm" : "text-slate-600")}>
            {t === "stock" ? `Stock movements${logs ? ` (${logs.length})` : ""}` : `Price changes${prices ? ` (${prices.length})` : ""}`}
          </button>
        ))}
      </div>
      <div className="max-h-[60vh] overflow-auto">
        {tab === "stock" ? logs && <StockLogTable logs={logs} /> : prices && <PriceLogTable logs={prices} />}
      </div>
    </Modal>
  );
}

type ImportResult = { applied: boolean; create: number; update: number; stockIgnored: number; errors: { line: number; message: string }[] };

function ImportModal({ onClose, onApplied }: { onClose: () => void; onApplied: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [ignored, setIgnored] = useState<string[]>([]);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (f?: File) => {
    if (!f) return;
    setFile(f); setRows(null); setCheck(null); setError(null); setBusy(true);
    try {
      const parsed = await readProductSheet(f);
      setRows(parsed.rows);
      setIgnored(parsed.ignored);
      setCheck(await api<ImportResult>("/admin/import/products", { method: "POST", body: { rows: parsed.rows, dryRun: true } }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    try {
      await api<ImportResult>("/admin/import/products", { method: "POST", body: { rows, dryRun: false } });
      onApplied();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal open wide title="Import products from CSV or Excel" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">
          One row per product, matched by <strong>SKU</strong>. New SKUs are created with their quantity as opening stock.
          Existing SKUs get their details and prices updated (recorded in price history) but their stock is left alone: use a stock-take for that.
          Nothing is saved unless every row is valid.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-700">
            <FileUp size={16} /> {file ? "Choose another file" : "Choose file"}
            <input type="file" accept=".csv,.xlsx,.xls,text/csv" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {file && <span className="text-slate-600">{file.name}{rows && ` · ${num(rows.length)} rows`}</span>}
          <button className="ml-auto text-indigo-600 hover:underline" onClick={() => saveCsv("product-import-template.csv", IMPORT_TEMPLATE, [["DEMO-001", "Example product", "Beverages", "bottle", 0.45, 0.99, 48, 12, "Acme Drinks", "case", 24, ""]])}>
            Download template
          </button>
        </div>
        <ErrorBanner message={error} />
        {busy && !check && <p className="text-slate-500">Checking…</p>}
        {check && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone="green">{check.create} new</Badge>
              <Badge tone="blue">{check.update} to update</Badge>
              {check.stockIgnored > 0 && <Badge tone="amber">{check.stockIgnored} quantities ignored (existing SKUs)</Badge>}
              {check.errors.length > 0 && <Badge tone="red">{check.errors.length} errors</Badge>}
            </div>
            {ignored.length > 0 && <p className="text-xs text-slate-500">Ignored columns: {ignored.join(", ")}</p>}
            {check.errors.length > 0 && (
              <div className="max-h-56 overflow-auto rounded-lg border border-rose-200 bg-rose-50">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-rose-100">
                    {check.errors.slice(0, 200).map((e, i) => (
                      <tr key={i}><td className="w-20 px-3 py-1.5 font-medium text-rose-800">Line {e.line}</td><td className="px-3 py-1.5 text-rose-700">{e.message}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={apply} disabled={busy || !check || check.errors.length > 0 || check.create + check.update === 0}>
            {busy && check ? "Importing…" : check ? `Import ${num(check.create + check.update)} products` : "Import"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
