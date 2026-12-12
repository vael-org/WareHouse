import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { api, downloadFile, errorMessage } from "../../lib/api";
import { num } from "../../lib/format";
import { ACTION_LABEL } from "../../lib/labels";
import { Button, Card, ErrorBanner, Input, PageHeader, Select, cx } from "../../components/ui";
import { PriceLogTable, StockLogTable } from "../../components/LogTables";
import type { PriceLog, StockLog } from "../../types";

type Tab = "stock" | "prices";

export default function StockLogs() {
  const [tab, setTab] = useState<Tab>("stock");
  const [stockLogs, setStockLogs] = useState<StockLog[]>([]);
  const [priceLogs, setPriceLogs] = useState<PriceLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [actionType, setActionType] = useState("");
  const [field, setField] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pageSize = 50;
  const range = {
    from: from ? new Date(from + "T00:00").toISOString() : undefined,
    to: to ? new Date(to + "T23:59:59.999").toISOString() : undefined,
  };

  useEffect(() => {
    const req = tab === "stock"
      ? api<{ total: number; logs: StockLog[] }>("/admin/stock-logs", { query: { page, pageSize, actionType, ...range } }).then((r) => { setStockLogs(r.logs); setTotal(r.total); })
      : api<{ total: number; logs: PriceLog[] }>("/admin/price-logs", { query: { page, pageSize, field, ...range } }).then((r) => { setPriceLogs(r.logs); setTotal(r.total); });
    req.then(() => setError(null)).catch((e) => setError(errorMessage(e)));
  }, [tab, page, actionType, field, from, to]);
  useEffect(() => setPage(1), [tab, actionType, field, from, to]);

  const exportCsv = () =>
    (tab === "stock"
      ? downloadFile("/admin/export/stock-logs.csv", { actionType, ...range })
      : downloadFile("/admin/export/price-logs.csv", range)
    ).catch((e) => setError(errorMessage(e)));

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div>
      <PageHeader
        title="Audit trail"
        subtitle="Every unit in or out of the warehouse, and every cost or selling price change: who, when and why"
        actions={<Button variant="secondary" onClick={exportCsv}><Download size={16} /> Export CSV</Button>}
      />
      <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-1 text-sm">
        {(["stock", "prices"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cx("rounded-md px-4 py-1.5 font-medium", tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
            {t === "stock" ? "Stock movements" : "Price history"}
          </button>
        ))}
      </div>
      <Card className="mb-4 flex flex-wrap items-center gap-3 p-3">
        {tab === "stock" ? (
          <Select className="w-56" value={actionType} onChange={(e) => setActionType(e.target.value)} aria-label="Action type">
            <option value="">All movements</option>
            {Object.entries(ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        ) : (
          <Select className="w-48" value={field} onChange={(e) => setField(e.target.value)} aria-label="Price">
            <option value="">Cost and selling</option>
            <option value="COST">Cost price</option>
            <option value="SELLING">Selling price</option>
          </Select>
        )}
        <label className="flex items-center gap-2 text-sm text-slate-600">From <Input type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm text-slate-600">To <Input type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </Card>
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        {tab === "stock" ? <StockLogTable logs={stockLogs} showProduct /> : <PriceLogTable logs={priceLogs} showProduct />}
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
