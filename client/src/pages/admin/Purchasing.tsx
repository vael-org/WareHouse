import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Ban, CheckCircle2, ClipboardList, PackageCheck, Plus, Printer, Send, Sparkles, Trash2 } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { dateTime, money, num } from "../../lib/format";
import { useAuth } from "../../lib/auth";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader, Select, Textarea, cx } from "../../components/ui";
import type { AdminProduct, POStatus, PurchaseOrder, Supplier } from "../../types";

const STATUS: Record<POStatus, { label: string; tone: "slate" | "blue" | "amber" | "green" | "red" }> = {
  DRAFT: { label: "Draft", tone: "slate" },
  ORDERED: { label: "Ordered", tone: "blue" },
  PARTIALLY_RECEIVED: { label: "Part received", tone: "amber" },
  CLOSED: { label: "Closed", tone: "green" },
  CANCELLED: { label: "Cancelled", tone: "red" },
};

type Suggestion = {
  productId: number; sku: string; name: string; unit: string; purchaseUnit: string | null; unitsPerPurchaseUnit: number;
  stockQuantity: number; lowStockThreshold: number; onOrder: number; avgDailySales: number; leadTimeDays: number;
  suggestedQuantity: number; unitCost: number; supplier: { id: number; name: string } | null;
};
type SuggestionGroup = { supplier: { id: number; name: string } | null; items: Suggestion[] };

/** "48 bottle (2 case)" when the product has a pack size. */
const qtyLabel = (qty: number, p: { unit: string; purchaseUnit: string | null; unitsPerPurchaseUnit: number }) =>
  `${num(qty)} ${p.unit}` + (p.purchaseUnit && p.unitsPerPurchaseUnit > 1 ? ` (${+(qty / p.unitsPerPurchaseUnit).toFixed(2)} ${p.purchaseUnit})` : "");

export default function Purchasing() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"orders" | "reorder">("orders");
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [groups, setGroups] = useState<SuggestionGroup[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [status, setStatus] = useState("OPEN");
  const [open, setOpen] = useState<PurchaseOrder | null>(null);
  const [editing, setEditing] = useState<PurchaseOrder | { supplierId?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ purchaseOrders: PurchaseOrder[] }>("/admin/purchase-orders", { query: { status: status || undefined } })
      .then((r) => { setOrders(r.purchaseOrders); setError(null); })
      .catch((e) => setError(errorMessage(e)));
    api<{ groups: SuggestionGroup[] }>("/admin/reorder-suggestions").then((r) => setGroups(r.groups)).catch(() => {});
  }, [status]);
  useEffect(load, [load]);
  useEffect(() => { api<{ suppliers: Supplier[] }>("/admin/suppliers").then((r) => setSuppliers(r.suppliers)); }, []);

  // /admin/purchasing?new=<supplierId> (from the Suppliers page) opens a new draft.
  useEffect(() => {
    const id = params.get("new");
    if (id) { setEditing({ supplierId: Number(id) }); setParams({}, { replace: true }); }
  }, [params, setParams]);

  const saved = (po: PurchaseOrder) => { setEditing(null); setOpen(po); load(); };
  const toReorder = groups.reduce((a, g) => a + g.items.filter((i) => i.suggestedQuantity > 0).length, 0);

  const draftFrom = async (g: SuggestionGroup) => {
    if (!g.supplier) return;
    try {
      const r = await api<{ purchaseOrder: PurchaseOrder }>("/admin/purchase-orders", {
        method: "POST",
        body: {
          supplierId: g.supplier.id,
          notes: "Created from reorder suggestions",
          lines: g.items.filter((i) => i.suggestedQuantity > 0).map((i) => ({ productId: i.productId, quantityOrdered: i.suggestedQuantity, unitCost: i.unitCost })),
        },
      });
      setTab("orders");
      saved(r.purchaseOrder);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div>
      <PageHeader
        title="Purchasing"
        subtitle="Order from suppliers and receive deliveries into stock"
        actions={<Button onClick={() => setEditing({})}><Plus size={16} /> New purchase order</Button>}
      />
      <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-1 text-sm">
        <button onClick={() => setTab("orders")} className={cx("rounded-md px-4 py-1.5 font-medium", tab === "orders" ? "bg-white shadow-sm" : "text-slate-600")}>Purchase orders</button>
        <button onClick={() => setTab("reorder")} className={cx("rounded-md px-4 py-1.5 font-medium", tab === "reorder" ? "bg-white shadow-sm" : "text-slate-600")}>
          Reorder suggestions {toReorder > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-xs text-white">{toReorder}</span>}
        </button>
      </div>
      <ErrorBanner message={error} />

      {tab === "orders" ? (
        <>
          <Card className="mb-4 flex items-center gap-3 p-3">
            <Select className="w-52" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="OPEN">Open (draft / ordered)</option>
              <option value="">All orders</option>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </Select>
          </Card>
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">PO</th><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="px-4 py-3">Expected</th><th className="px-4 py-3 text-right">Lines</th><th className="px-4 py-3 text-right">Received</th><th className="px-4 py-3 text-right">Total</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {orders.map((po) => (
                  <tr key={po.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(po)}>
                    <td className="px-4 py-3 font-medium text-indigo-600">{po.poNumber}</td>
                    <td className="px-4 py-3">{po.supplier.name}</td>
                    <td className="px-4 py-3"><Badge tone={STATUS[po.status].tone}>{STATUS[po.status].label}</Badge></td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dateTime(po.createdAt)}</td>
                    <td className="px-4 py-3 text-slate-600">{po.expectedDate ? new Date(po.expectedDate).toLocaleDateString() : "-"}</td>
                    <td className="px-4 py-3 text-right">{po.lines.length}</td>
                    <td className="px-4 py-3 text-right">{po.totalCost > 0 ? `${Math.round((po.receivedCost / po.totalCost) * 100)}%` : "-"}</td>
                    <td className="px-4 py-3 text-right font-medium">{money(po.totalCost)}</td>
                  </tr>
                ))}
                {!orders.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No purchase orders</td></tr>}
              </tbody>
            </table>
          </Card>
        </>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Products at or below their low-stock level. Suggested quantity covers the supplier's lead time plus two weeks of the last 30 days' sales,
            minus what is already on order, rounded up to whole packs.
          </p>
          {groups.map((g) => (
            <Card key={g.supplier?.id ?? "none"} className="overflow-x-auto">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h3 className="font-semibold">{g.supplier?.name ?? "No supplier set"}</h3>
                {g.supplier ? (
                  <Button onClick={() => draftFrom(g)} disabled={!g.items.some((i) => i.suggestedQuantity > 0)}><Sparkles size={16} /> Create draft PO</Button>
                ) : <span className="text-xs text-slate-500">Assign a supplier in Inventory to order these</span>}
              </div>
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="px-4 py-2">Product</th><th className="px-4 py-2 text-right">Stock</th><th className="px-4 py-2 text-right">Alert at</th><th className="px-4 py-2 text-right">On order</th><th className="px-4 py-2 text-right">Sells / day</th><th className="px-4 py-2 text-right">Suggested</th><th className="px-4 py-2 text-right">Est. cost</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {g.items.map((i) => (
                    <tr key={i.productId}>
                      <td className="px-4 py-2"><div className="font-medium">{i.name}</div><div className="text-xs text-slate-500">{i.sku}</div></td>
                      <td className={`px-4 py-2 text-right ${i.stockQuantity <= 0 ? "font-medium text-rose-600" : "text-amber-700"}`}>{num(i.stockQuantity)}</td>
                      <td className="px-4 py-2 text-right text-slate-500">{num(i.lowStockThreshold)}</td>
                      <td className="px-4 py-2 text-right">{i.onOrder ? num(i.onOrder) : "-"}</td>
                      <td className="px-4 py-2 text-right">{i.avgDailySales}</td>
                      <td className="px-4 py-2 text-right font-medium">{i.suggestedQuantity ? qtyLabel(i.suggestedQuantity, i) : <span className="text-slate-400">covered</span>}</td>
                      <td className="px-4 py-2 text-right">{money(i.suggestedQuantity * i.unitCost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
          {!groups.length && <Card className="p-10 text-center text-slate-400">Nothing is at or below its low-stock level.</Card>}
        </div>
      )}

      {open && <POModal po={open} onClose={() => setOpen(null)} onChanged={(po) => { setOpen(po); load(); }} onEdit={() => { setEditing(open); setOpen(null); }} />}
      {editing && <POEditor initial={editing} suppliers={suppliers.filter((s) => s.isActive)} onClose={() => setEditing(null)} onSaved={saved} />}
    </div>
  );
}

function POModal({ po, onClose, onChanged, onEdit }: { po: PurchaseOrder; onClose: () => void; onChanged: (po: PurchaseOrder) => void; onEdit: () => void }) {
  const { settings } = useAuth();
  const [receiving, setReceiving] = useState(false);
  const [recv, setRecv] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canReceive = po.status === "ORDERED" || po.status === "PARTIALLY_RECEIVED";

  const act = async (path: string, body?: unknown, confirmText?: string) => {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(true);
    try {
      const r = await api<{ purchaseOrder: PurchaseOrder }>(`/admin/purchase-orders/${po.id}/${path}`, { method: "POST", body });
      setReceiving(false);
      setRecv({});
      setError(null);
      onChanged(r.purchaseOrder);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const receiveAll = () => setRecv(Object.fromEntries(po.lines.map((l) => [l.id, String(l.quantityOutstanding)])));
  const submitReceive = (e: FormEvent) => {
    e.preventDefault();
    act("receive", { lines: po.lines.map((l) => ({ lineId: l.id, quantity: Number(recv[l.id] || 0) })).filter((l) => l.quantity > 0), note: note || undefined });
  };

  return (
    <Modal open wide title={`${po.poNumber} · ${po.supplier.name}`} onClose={onClose}>
      <div id="print-area" className="space-y-4">
        <div className="hidden print:block">
          <div className="text-lg font-bold">{settings.shopName}</div>
          <div className="text-xl font-semibold">Purchase order {po.poNumber}</div>
          <div>Supplier: {po.supplier.name}</div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
          <span><Badge tone={STATUS[po.status].tone}>{STATUS[po.status].label}</Badge></span>
          <span>Created {dateTime(po.createdAt)} by {po.createdBy}</span>
          {po.orderedAt && <span>Ordered {dateTime(po.orderedAt)}</span>}
          {po.expectedDate && <span>Expected {new Date(po.expectedDate).toLocaleDateString()}</span>}
          {po.closedAt && <span>{po.status === "CANCELLED" ? "Cancelled" : "Closed"} {dateTime(po.closedAt)}</span>}
        </div>
        {po.notes && <p className="text-sm text-slate-600">{po.notes}</p>}
        <ErrorBanner message={error} />
        <form id="receive-form" onSubmit={submitReceive}>
          <table className="w-full text-sm tabular-nums">
            <thead className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2">Product</th><th className="py-2 text-right">Ordered</th><th className="py-2 text-right">Received</th>
                <th className="py-2 text-right">Unit cost</th><th className="py-2 text-right">Line total</th>
                {receiving && <th className="py-2 text-right no-print">Receive now</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {po.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2"><div className="font-medium">{l.product.name}</div><div className="text-xs text-slate-500">{l.product.sku}</div></td>
                  <td className="py-2 text-right">{qtyLabel(l.quantityOrdered, l.product)}</td>
                  <td className={`py-2 text-right ${l.quantityOutstanding === 0 ? "text-emerald-700" : ""}`}>{num(l.quantityReceived)}</td>
                  <td className="py-2 text-right">{money(l.unitCost)}</td>
                  <td className="py-2 text-right">{money(l.lineTotal)}</td>
                  {receiving && (
                    <td className="py-2 text-right no-print">
                      <Input type="number" min={0} max={l.quantityOutstanding} className="ml-auto w-24 text-right" disabled={!l.quantityOutstanding}
                        value={recv[l.id] ?? ""} onChange={(e) => setRecv({ ...recv, [l.id]: e.target.value })} placeholder="0" aria-label={`Receive ${l.product.name}`} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 font-semibold"><td className="py-2" colSpan={4}>Total</td><td className="py-2 text-right">{money(po.totalCost)}</td>{receiving && <td />}</tr>
            </tfoot>
          </table>
          {receiving && (
            <div className="no-print mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-600">Received goods are added to stock at the PO unit cost, and each product's average cost is recalculated.</p>
              <Field label="Delivery note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Delivery note #4471" /></Field>
              <div className="flex justify-between">
                <Button type="button" variant="ghost" onClick={receiveAll}>Fill all outstanding</Button>
                <div className="flex gap-2">
                  <Button type="button" variant="secondary" onClick={() => setReceiving(false)}>Cancel</Button>
                  <Button type="submit" disabled={busy}><PackageCheck size={16} /> Receive into stock</Button>
                </div>
              </div>
            </div>
          )}
        </form>
      </div>
      {!receiving && (
        <div className="no-print mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
          <Button variant="secondary" onClick={() => window.print()}><Printer size={16} /> Print</Button>
          {po.status === "DRAFT" && <Button variant="secondary" onClick={onEdit}><ClipboardList size={16} /> Edit</Button>}
          {(po.status === "DRAFT" || po.status === "ORDERED") && po.lines.every((l) => l.quantityReceived === 0) && (
            <Button variant="danger" disabled={busy} onClick={() => act("cancel", undefined, `Cancel ${po.poNumber}?`)}><Ban size={16} /> Cancel order</Button>
          )}
          {po.status === "PARTIALLY_RECEIVED" && (
            <Button variant="secondary" disabled={busy} onClick={() => act("close", undefined, "Close this order? Outstanding quantities will no longer count as on order.")}>
              <CheckCircle2 size={16} /> Close short
            </Button>
          )}
          {po.status === "DRAFT" && <Button disabled={busy} onClick={() => act("order")}><Send size={16} /> Mark as ordered</Button>}
          {canReceive && <Button onClick={() => setReceiving(true)}><PackageCheck size={16} /> Receive delivery</Button>}
        </div>
      )}
    </Modal>
  );
}

type Line = { productId: number; quantityOrdered: string; unitCost: string };

function POEditor({ initial, suppliers, onClose, onSaved }: {
  initial: PurchaseOrder | { supplierId?: number }; suppliers: Supplier[]; onClose: () => void; onSaved: (po: PurchaseOrder) => void;
}) {
  const existing = "id" in initial ? initial : null;
  const [supplierId, setSupplierId] = useState(String(existing?.supplier.id ?? ("supplierId" in initial && initial.supplierId) ?? ""));
  const [expected, setExpected] = useState(existing?.expectedDate?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [lines, setLines] = useState<Line[]>(existing?.lines.map((l) => ({ productId: l.productId, quantityOrdered: String(l.quantityOrdered), unitCost: String(l.unitCost) })) ?? []);
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [onlySupplier, setOnlySupplier] = useState(true);
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api<{ products: AdminProduct[] }>("/admin/products").then((r) => setProducts(r.products)); }, []);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const choices = products.filter((p) => !lines.some((l) => l.productId === p.id) && (!onlySupplier || !supplierId || p.supplierId === Number(supplierId)));
  const total = lines.reduce((a, l) => a + Number(l.quantityOrdered || 0) * Number(l.unitCost || 0), 0);

  const add = (id: string) => {
    const p = byId.get(Number(id));
    if (!p) return;
    const qty = Math.max(p.unitsPerPurchaseUnit, p.lowStockThreshold * 2 - p.stockQuantity);
    setLines([...lines, { productId: p.id, quantityOrdered: String(Math.ceil(qty / p.unitsPerPurchaseUnit) * p.unitsPerPurchaseUnit), unitCost: String(p.costPrice) }]);
    setAdding("");
  };
  const update = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      supplierId: Number(supplierId),
      expectedDate: expected ? new Date(expected + "T12:00").toISOString() : null,
      notes: notes || null,
      lines: lines.map((l) => ({ productId: l.productId, quantityOrdered: Number(l.quantityOrdered), unitCost: Number(l.unitCost) })),
    };
    try {
      const r = existing
        ? await api<{ purchaseOrder: PurchaseOrder }>(`/admin/purchase-orders/${existing.id}`, { method: "PUT", body })
        : await api<{ purchaseOrder: PurchaseOrder }>("/admin/purchase-orders", { method: "POST", body });
      onSaved(r.purchaseOrder);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Modal open wide title={existing ? `Edit ${existing.poNumber}` : "New purchase order"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier">
            <Select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Choose…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.leadTimeDays} days)</option>)}
            </Select>
          </Field>
          <Field label="Expected delivery (optional)"><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
        </div>
        <table className="w-full text-sm tabular-nums">
          <thead className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
            <tr><th className="py-2">Product</th><th className="py-2 text-right">Quantity (selling units)</th><th className="py-2 text-right">Unit cost</th><th className="py-2 text-right">Line total</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, i) => {
              const p = byId.get(l.productId);
              return (
                <tr key={l.productId}>
                  <td className="py-2">
                    <div className="font-medium">{p?.name ?? `#${l.productId}`}</div>
                    <div className="text-xs text-slate-500">{p?.sku} · stock {num(p?.stockQuantity ?? 0)}{p?.purchaseUnit && p.unitsPerPurchaseUnit > 1 && ` · ${p.unitsPerPurchaseUnit} ${p.unit} per ${p.purchaseUnit}`}</div>
                  </td>
                  <td className="py-2 text-right">
                    <Input type="number" min={1} step={1} required className="ml-auto w-24 text-right" value={l.quantityOrdered} onChange={(e) => update(i, { quantityOrdered: e.target.value })} aria-label="Quantity" />
                    {p && p.unitsPerPurchaseUnit > 1 && Number(l.quantityOrdered) % p.unitsPerPurchaseUnit !== 0 && <div className="text-xs text-amber-600">Not whole {p.purchaseUnit}s</div>}
                  </td>
                  <td className="py-2 text-right"><Input type="number" min={0} step="0.0001" required className="ml-auto w-28 text-right" value={l.unitCost} onChange={(e) => update(i, { unitCost: e.target.value })} aria-label="Unit cost" /></td>
                  <td className="py-2 text-right">{money(Number(l.quantityOrdered || 0) * Number(l.unitCost || 0))}</td>
                  <td className="py-2 pl-2 text-right"><button type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="rounded p-1 text-slate-400 hover:text-rose-600" aria-label="Remove line"><Trash2 size={16} /></button></td>
                </tr>
              );
            })}
            {!lines.length && <tr><td colSpan={5} className="py-6 text-center text-slate-400">Add products below</td></tr>}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-3">
          <Select className="min-w-64 flex-1" value={adding} onChange={(e) => add(e.target.value)} aria-label="Add product">
            <option value="">+ Add product…</option>
            {choices.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku}) · stock {p.stockQuantity}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={onlySupplier} onChange={(e) => setOnlySupplier(e.target.checked)} />
            Only this supplier's products
          </label>
        </div>
        <Field label="Notes (optional)"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="flex items-center justify-between">
          <span className="text-sm">Total <strong>{money(total)}</strong></span>
          <div className="flex gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!lines.length || !supplierId}>Save draft</Button></div>
        </div>
      </form>
    </Modal>
  );
}
