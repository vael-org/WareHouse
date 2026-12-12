import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Ban, ChevronLeft, ChevronRight, Download, RotateCcw, Search } from "lucide-react";
import { api, downloadFile, errorMessage } from "../lib/api";
import { dateTime, money, num } from "../lib/format";
import { useLiveStock } from "../lib/live";
import { useCurrentShift } from "../lib/shift";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, Select } from "./ui";
import { Receipt, ReceiptActions } from "./Receipt";
import type { Sale } from "../types";

/**
 * Sales list for both roles. Cost/profit columns render only when the API
 * returned those fields, i.e. for admins (shopkeeper responses never include them).
 */
export function SalesHistory({ showFinancials }: { showFinancials: boolean }) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<Sale | null>(null);
  const [voiding, setVoiding] = useState<Sale | null>(null);
  const [refunding, setRefunding] = useState<Sale | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { shift } = useCurrentShift();
  const pageSize = 25;
  const range = {
    from: from ? new Date(from + "T00:00").toISOString() : undefined,
    to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
  };

  const load = useCallback(() => {
    api<{ total: number; sales: Sale[] }>("/sales", {
      query: { page, pageSize, search, status: status || undefined, ...range },
    })
      .then((r) => { setSales(r.sales); setTotal(r.total); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [page, search, from, to, status]);

  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => setPage(1), [search, from, to, status]);
  useLiveStock({ onSales: load });

  /** Admins can void any sale; a cashier only their own, during the shift it was made in. */
  const canVoid = (s: Sale) => s.status === "COMPLETED" && !s.refunds.length && (showFinancials || (!!shift && s.shiftId === shift.id));
  const canRefund = (s: Sale) => showFinancials && s.status === "COMPLETED" && s.items.some((i) => i.quantityRefunded < i.quantitySold);
  const updated = (s: Sale) => { setOpen(s); setVoiding(null); setRefunding(null); load(); };

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const payTone = { CASH: "green", CARD: "blue", DIGITAL: "indigo" } as const;

  return (
    <>
      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search receipt number…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-600">From <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-600">To <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Select className="w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          <option value="COMPLETED">Completed</option>
          <option value="VOIDED">Voided</option>
        </Select>
        {showFinancials && (
          <Button variant="secondary" onClick={() => downloadFile("/admin/export/sales.csv", range).catch((e) => setError(errorMessage(e)))}>
            <Download size={16} /> Export CSV
          </Button>
        )}
      </Card>
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Receipt</th>
              <th className="px-4 py-3">Date</th>
              {showFinancials && <th className="px-4 py-3">Cashier</th>}
              <th className="px-4 py-3 text-right">Items</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3 text-right">Total</th>
              {showFinancials && <th className="px-4 py-3 text-right">Cost</th>}
              {showFinancials && <th className="px-4 py-3 text-right">Profit</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {sales.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpen(s)}>
                <td className="px-4 py-3">
                  <span className={`font-medium ${s.status === "VOIDED" ? "text-slate-400 line-through" : "text-indigo-600"}`}>{s.invoiceNumber}</span>
                  {s.status === "VOIDED" && <span className="ml-2"><Badge tone="red">Void</Badge></span>}
                  {s.refundedAmount > 0 && <span className="ml-2"><Badge tone="amber">Refund {money(s.refundedAmount)}</Badge></span>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dateTime(s.createdAt)}</td>
                {showFinancials && <td className="px-4 py-3">{s.cashier}</td>}
                <td className="px-4 py-3 text-right">{num(s.items.reduce((a, i) => a + i.quantitySold, 0))}</td>
                <td className="px-4 py-3"><Badge tone={payTone[s.paymentMethod]}>{s.paymentMethod}</Badge></td>
                <td className="px-4 py-3 text-right font-medium">{money(s.totalSellingAmount)}</td>
                {showFinancials && <td className="px-4 py-3 text-right text-slate-600">{money(s.totalCostAmount)}</td>}
                {showFinancials && <td className={`px-4 py-3 text-right ${(s.totalProfit ?? 0) < 0 ? "text-rose-600" : "text-emerald-700"}`}>{money(s.totalProfit)}</td>}
              </tr>
            ))}
            {!sales.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No sales found</td></tr>}
          </tbody>
        </table>
      </Card>
      <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
        <span>{num(total)} sales</span>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></Button>
          <span>Page {page} of {pages}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></Button>
        </div>
      </div>

      <Modal open={!!open} onClose={() => setOpen(null)} title={open?.invoiceNumber ?? ""} wide={showFinancials}>
        {open && (
          <div className={showFinancials ? "grid gap-6 md:grid-cols-2" : ""}>
            <div>
              <Receipt sale={open} />
              <ReceiptActions sale={open} />
              {(canVoid(open) || canRefund(open)) && (
                <div className="no-print mt-3 flex justify-center gap-2 border-t border-slate-200 pt-3">
                  {canRefund(open) && <Button variant="secondary" onClick={() => setRefunding(open)}><RotateCcw size={16} /> Refund items</Button>}
                  {canVoid(open) && <Button variant="danger" onClick={() => setVoiding(open)}><Ban size={16} /> Void sale</Button>}
                </div>
              )}
            </div>
            {showFinancials && (
              <div className="no-print">
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Profit breakdown (admin only)</h3>
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Item</th><th className="py-1 text-right">Unit cost</th><th className="py-1 text-right">Profit</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {open.items.map((i) => (
                      <tr key={i.id}><td className="py-1.5">{i.name} × {i.quantitySold}</td><td className="py-1.5 text-right">{money(i.unitCostPrice)}</td><td className="py-1.5 text-right">{money(i.lineProfit)}</td></tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 text-sm">
                  <div className="flex justify-between"><span>Net sales (excl. tax)</span><span>{money(open.subtotal - open.discountAmount)}</span></div>
                  <div className="flex justify-between"><span>Cost of goods</span><span>{money(open.totalCostAmount)}</span></div>
                  <div className="flex justify-between font-semibold"><span>Profit</span><span>{money(open.totalProfit)}</span></div>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
      {voiding && <VoidModal sale={voiding} onClose={() => setVoiding(null)} onDone={updated} />}
      {refunding && <RefundModal sale={refunding} onClose={() => setRefunding(null)} onDone={updated} />}
    </>
  );
}

function VoidModal({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: (s: Sale) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onDone((await api<{ sale: Sale }>(`/sales/${sale.id}/void`, { method: "POST", body: { reason } })).sale);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal open title={`Void ${sale.invoiceNumber}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-slate-600">
          Cancels the whole sale ({money(sale.totalSellingAmount)}) and puts every item back on the shelf. Voided sales stay in the records, marked void, and are left out of reports.
        </p>
        <ErrorBanner message={error} />
        <Field label="Reason"><Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rang up the wrong items" autoFocus /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Keep sale</Button><Button type="submit" variant="danger" disabled={busy}>Void sale</Button></div>
      </form>
    </Modal>
  );
}

function RefundModal({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: (s: Sale) => void }) {
  const [qty, setQty] = useState<Record<number, number>>({});
  const [restock, setRestock] = useState<Record<number, boolean>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const lines = sale.items.filter((i) => i.quantityRefunded < i.quantitySold);
  // Estimate only: the server prorates discount and tax exactly.
  const ratio = sale.subtotal > 0 ? sale.totalSellingAmount / sale.subtotal : 1;
  const estimate = lines.reduce((a, i) => a + (qty[i.id] ?? 0) * i.unitSellingPrice * ratio, 0);
  const chosen = lines.filter((i) => (qty[i.id] ?? 0) > 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ sale: Sale }>(`/sales/${sale.id}/refunds`, {
        method: "POST",
        body: { reason, items: chosen.map((i) => ({ saleItemId: i.id, quantity: qty[i.id], restock: restock[i.id] ?? true })) },
      });
      onDone(r.sale);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Modal open wide title={`Refund against ${sale.invoiceNumber}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs uppercase text-slate-500">
            <tr><th className="py-2">Item</th><th className="py-2 text-right">Sold</th><th className="py-2 text-right">Already refunded</th><th className="py-2 text-right">Refund qty</th><th className="py-2 text-center">Back to shelf</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((i) => {
              const left = i.quantitySold - i.quantityRefunded;
              return (
                <tr key={i.id}>
                  <td className="py-2">{i.name}<div className="text-xs text-slate-500">{money(i.unitSellingPrice)} each</div></td>
                  <td className="py-2 text-right">{i.quantitySold}</td>
                  <td className="py-2 text-right">{i.quantityRefunded}</td>
                  <td className="py-2 text-right">
                    <Input type="number" min={0} max={left} className="w-20 text-right" value={qty[i.id] ?? 0}
                      onChange={(e) => setQty({ ...qty, [i.id]: Math.max(0, Math.min(left, Math.floor(Number(e.target.value) || 0))) })} aria-label={`Refund quantity for ${i.name}`} />
                  </td>
                  <td className="py-2 text-center">
                    <input type="checkbox" className="h-4 w-4" checked={restock[i.id] ?? true} onChange={(e) => setRestock({ ...restock, [i.id]: e.target.checked })} aria-label={`Restock ${i.name}`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-slate-500">Untick "Back to shelf" for damaged goods: they are refunded but not added to stock.</p>
        <Field label="Reason"><Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer returned unopened" /></Field>
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-600">Refund to customer ≈ <strong className="text-slate-900">{money(estimate)}</strong> via {sale.paymentMethod}</span>
          <div className="flex gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || !chosen.length}>Issue refund</Button></div>
        </div>
      </form>
    </Modal>
  );
}
