import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { dateTime, money, num } from "../lib/format";
import { Badge, Button, Card, ErrorBanner, Input, Modal } from "./ui";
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
  const [open, setOpen] = useState<Sale | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pageSize = 25;

  const load = useCallback(() => {
    api<{ total: number; sales: Sale[] }>("/sales", {
      query: {
        page, pageSize, search,
        from: from ? new Date(from + "T00:00").toISOString() : undefined,
        to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
      },
    })
      .then((r) => { setSales(r.sales); setTotal(r.total); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [page, search, from, to]);

  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  useEffect(() => setPage(1), [search, from, to]);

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
                <td className="px-4 py-3 font-medium text-indigo-600">{s.invoiceNumber}</td>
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
    </>
  );
}
