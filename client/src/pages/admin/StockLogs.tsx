import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { dateTime, money, num } from "../../lib/format";
import { Badge, Button, Card, ErrorBanner, Input, PageHeader, Select } from "../../components/ui";
import { ACTION_LABEL } from "./Inventory";
import type { StockLog } from "../../types";

export default function StockLogs() {
  const [logs, setLogs] = useState<StockLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionType, setActionType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pageSize = 50;

  useEffect(() => {
    api<{ total: number; logs: StockLog[] }>("/admin/stock-logs", {
      query: {
        page, pageSize, actionType,
        from: from ? new Date(from + "T00:00").toISOString() : undefined,
        to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
      },
    })
      .then((r) => { setLogs(r.logs); setTotal(r.total); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [page, actionType, from, to]);
  useEffect(() => setPage(1), [actionType, from, to]);

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div>
      <PageHeader title="Stock audit trail" subtitle="Every unit in or out of the warehouse, who moved it, and why" />
      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
        <Select className="w-56" value={actionType} onChange={(e) => setActionType(e.target.value)} aria-label="Action type">
          <option value="">All movements</option>
          {Object.entries(ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm text-slate-600">From <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-600">To <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </Card>
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">When</th><th className="px-4 py-3">Product</th><th className="px-4 py-3">Action</th><th className="px-4 py-3 text-right">Change</th><th className="px-4 py-3 text-right">Stock after</th><th className="px-4 py-3 text-right">Unit cost</th><th className="px-4 py-3">By</th><th className="px-4 py-3">Note</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">{dateTime(l.timestamp)}</td>
                <td className="px-4 py-2.5"><div className="font-medium">{l.product?.name}</div><div className="text-xs text-slate-500">{l.product?.sku}</div></td>
                <td className="px-4 py-2.5"><Badge tone={ACTION_LABEL[l.actionType].tone}>{ACTION_LABEL[l.actionType].label}</Badge></td>
                <td className={`px-4 py-2.5 text-right font-medium ${l.quantityChanged < 0 ? "text-rose-600" : "text-emerald-700"}`}>{l.quantityChanged > 0 ? "+" : ""}{num(l.quantityChanged)}</td>
                <td className="px-4 py-2.5 text-right">{num(l.stockAfter)}</td>
                <td className="px-4 py-2.5 text-right">{money(l.costPriceAtTime)}</td>
                <td className="px-4 py-2.5">{l.performedBy}</td>
                <td className="px-4 py-2.5 text-slate-600">{l.note}</td>
              </tr>
            ))}
            {!logs.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No stock movements</td></tr>}
          </tbody>
        </table>
      </Card>
      <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
        <span>{num(total)} entries</span>
        <div className="flex items-center gap-2">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></Button>
          <span>Page {page} of {pages}</span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></Button>
        </div>
      </div>
    </div>
  );
}
