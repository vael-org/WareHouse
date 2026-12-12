import { dateTime, money, num } from "../lib/format";
import { ACTION_LABEL, PRICE_SOURCE_LABEL } from "../lib/labels";
import { Badge } from "./ui";
import type { PriceLog, StockLog } from "../types";

const th = "px-3 py-2.5";
const td = "px-3 py-2";

/** Reference shown next to a stock movement: receipt, refund, PO or stock-take. */
const reference = (l: StockLog) => l.invoiceNumber ?? l.refundNumber ?? l.poNumber ?? null;

export function StockLogTable({ logs, showProduct }: { logs: StockLog[]; showProduct?: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
        <tr>
          <th className={th}>When</th>
          {showProduct && <th className={th}>Product</th>}
          <th className={th}>Action</th>
          <th className={`${th} text-right`}>Change</th>
          <th className={`${th} text-right`}>Stock after</th>
          <th className={`${th} text-right`}>Unit cost</th>
          <th className={th}>By</th>
          <th className={th}>Reference / note</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 tabular-nums">
        {logs.map((l) => (
          <tr key={l.id}>
            <td className={`${td} whitespace-nowrap text-slate-600`}>{dateTime(l.timestamp)}</td>
            {showProduct && <td className={td}><div className="font-medium">{l.product?.name}</div><div className="text-xs text-slate-500">{l.product?.sku}</div></td>}
            <td className={td}><Badge tone={ACTION_LABEL[l.actionType].tone}>{ACTION_LABEL[l.actionType].label}</Badge></td>
            <td className={`${td} text-right font-medium ${l.quantityChanged < 0 ? "text-rose-600" : "text-emerald-700"}`}>{l.quantityChanged > 0 ? "+" : ""}{num(l.quantityChanged)}</td>
            <td className={`${td} text-right`}>{num(l.stockAfter)}</td>
            <td className={`${td} text-right`}>{money(l.costPriceAtTime)}</td>
            <td className={td}>{l.performedBy}</td>
            <td className={`${td} text-slate-600`}>
              {reference(l) && !l.note?.includes(reference(l)!) && <span className="mr-2 font-mono text-xs text-indigo-700">{reference(l)}</span>}
              {l.note}
            </td>
          </tr>
        ))}
        {!logs.length && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">No stock movements</td></tr>}
      </tbody>
    </table>
  );
}

export function PriceLogTable({ logs, showProduct }: { logs: PriceLog[]; showProduct?: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
        <tr>
          <th className={th}>When</th>
          {showProduct && <th className={th}>Product</th>}
          <th className={th}>Price</th>
          <th className={`${th} text-right`}>Old</th>
          <th className={`${th} text-right`}>New</th>
          <th className={`${th} text-right`}>Change</th>
          <th className={th}>Source</th>
          <th className={th}>By</th>
          <th className={th}>Note</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 tabular-nums">
        {logs.map((l) => {
          const diff = l.newValue - l.oldValue;
          return (
            <tr key={l.id}>
              <td className={`${td} whitespace-nowrap text-slate-600`}>{dateTime(l.timestamp)}</td>
              {showProduct && <td className={td}><div className="font-medium">{l.product?.name}</div><div className="text-xs text-slate-500">{l.product?.sku}</div></td>}
              <td className={td}><Badge tone={l.field === "COST" ? "amber" : "blue"}>{l.field === "COST" ? "Cost" : "Selling"}</Badge></td>
              <td className={`${td} text-right text-slate-500`}>{money(l.oldValue)}</td>
              <td className={`${td} text-right font-medium`}>{money(l.newValue)}</td>
              <td className={`${td} text-right ${diff < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                {diff > 0 ? "+" : ""}{money(diff)}{l.oldValue > 0 && <span className="ml-1 text-xs text-slate-500">({((diff / l.oldValue) * 100).toFixed(1)}%)</span>}
              </td>
              <td className={td}>{PRICE_SOURCE_LABEL[l.source]}</td>
              <td className={td}>{l.changedBy}</td>
              <td className={`${td} text-slate-600`}>{l.note}</td>
            </tr>
          );
        })}
        {!logs.length && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No price changes</td></tr>}
      </tbody>
    </table>
  );
}
