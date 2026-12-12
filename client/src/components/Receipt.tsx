import { Download, Printer } from "lucide-react";
import type { Sale } from "../types";
import { dateTime, money } from "../lib/format";
import { useAuth } from "../lib/auth";
import { saveBlob } from "../lib/api";
import { Button } from "./ui";

/** Customer-facing receipt. Only ever renders customer-safe fields. */
export function Receipt({ sale }: { sale: Sale }) {
  const { settings } = useAuth();
  return (
    <div id="print-area" className="receipt relative mx-auto max-w-sm bg-white font-mono text-[13px] leading-relaxed text-slate-900">
      {sale.status === "VOIDED" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="-rotate-12 rounded border-4 border-rose-500 px-4 text-4xl font-bold text-rose-500/70">VOID</span>
        </div>
      )}
      <div className="text-center">
        <div className="text-base font-bold">{settings.shopName}</div>
        <div className="text-xs text-slate-500">Tax invoice / Receipt</div>
      </div>
      <div className="my-3 border-t border-dashed border-slate-400" />
      <div className="flex justify-between"><span>Receipt</span><span>{sale.invoiceNumber}</span></div>
      <div className="flex justify-between"><span>Date</span><span>{dateTime(sale.createdAt)}</span></div>
      <div className="flex justify-between"><span>Cashier</span><span>{sale.cashier}</span></div>
      {sale.customer && <div className="flex justify-between"><span>Customer</span><span>{sale.customer.name}</span></div>}
      <div className="my-3 border-t border-dashed border-slate-400" />
      {sale.items.map((i) => (
        <div key={i.id} className="mb-1.5">
          <div>{i.name}</div>
          <div className="flex justify-between text-slate-600">
            <span>{i.quantitySold} {i.unit} × {money(i.unitSellingPrice)}</span>
            <span className="text-slate-900">{money(i.lineTotal)}</span>
          </div>
          {i.quantityRefunded > 0 && <div className="text-xs text-rose-600">{i.quantityRefunded} refunded</div>}
        </div>
      ))}
      <div className="my-3 border-t border-dashed border-slate-400" />
      <div className="flex justify-between"><span>Subtotal</span><span>{money(sale.subtotal)}</span></div>
      {sale.discountAmount > 0 && <div className="flex justify-between"><span>Discount</span><span>−{money(sale.discountAmount)}</span></div>}
      <div className="flex justify-between"><span>Tax</span><span>{money(sale.taxAmount)}</span></div>
      <div className="mt-1 flex justify-between text-base font-bold"><span>TOTAL</span><span>{money(sale.totalSellingAmount)}</span></div>
      <div className="mt-2 flex justify-between"><span>Paid by</span><span>{sale.paymentMethod}</span></div>
      {sale.amountTendered != null && (
        <>
          <div className="flex justify-between"><span>Tendered</span><span>{money(sale.amountTendered)}</span></div>
          <div className="flex justify-between"><span>Change</span><span>{money(sale.changeDue)}</span></div>
        </>
      )}
      {sale.refunds.map((r) => (
        <div key={r.id} className="mt-2 flex justify-between text-rose-700"><span>Refund {r.refundNumber}</span><span>−{money(r.totalAmount)}</span></div>
      ))}
      {sale.status === "VOIDED" && <div className="mt-2 text-rose-700">Voided {sale.voidedAt && dateTime(sale.voidedAt)}: {sale.voidReason}</div>}
      <div className="my-3 border-t border-dashed border-slate-400" />
      <div className="text-center text-xs text-slate-500">Thank you for shopping with us!</div>
    </div>
  );
}

/** Builds a standalone HTML receipt file (customer-safe fields only). */
function receiptHtml(sale: Sale, shopName: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const row = (l: string, r: string, bold = false) =>
    `<tr${bold ? ' style="font-weight:700;font-size:15px"' : ""}><td>${esc(l)}</td><td style="text-align:right">${esc(r)}</td></tr>`;
  const items = sale.items
    .map((i) => `<tr><td colspan="2">${esc(i.name)}</td></tr>` + row(`  ${i.quantitySold} ${i.unit} x ${money(i.unitSellingPrice)}`, money(i.lineTotal)))
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(sale.invoiceNumber)}</title>
<style>body{font:13px/1.5 ui-monospace,Menlo,monospace;max-width:320px;margin:24px auto;color:#111}table{width:100%;border-collapse:collapse}hr{border:0;border-top:1px dashed #888;margin:10px 0}h1{font-size:16px;text-align:center;margin:0}</style>
</head><body><h1>${esc(shopName)}</h1>${sale.status === "VOIDED" ? "<p style='text-align:center;color:#c00;font-weight:700'>VOID</p>" : ""}<hr><table>
${row("Receipt", sale.invoiceNumber)}${row("Date", dateTime(sale.createdAt))}${row("Cashier", sale.cashier)}${sale.customer ? row("Customer", sale.customer.name) : ""}</table><hr><table>${items}</table><hr><table>
${row("Subtotal", money(sale.subtotal))}${sale.discountAmount > 0 ? row("Discount", "-" + money(sale.discountAmount)) : ""}${row("Tax", money(sale.taxAmount))}
${row("TOTAL", money(sale.totalSellingAmount), true)}${row("Paid by", sale.paymentMethod)}
${sale.amountTendered != null ? row("Tendered", money(sale.amountTendered)) + row("Change", money(sale.changeDue)) : ""}
${sale.refunds.map((r) => row(`Refund ${r.refundNumber}`, "-" + money(r.totalAmount))).join("")}
</table><hr><p style="text-align:center">Thank you for shopping with us!</p></body></html>`;
}

export function ReceiptActions({ sale }: { sale: Sale }) {
  const { settings } = useAuth();
  return (
    <div className="no-print mt-5 flex justify-center gap-2">
      <Button onClick={() => window.print()}><Printer size={16} /> Print / Save PDF</Button>
      <Button variant="secondary" onClick={() => saveBlob(new Blob([receiptHtml(sale, settings.shopName)], { type: "text/html" }), `${sale.invoiceNumber}.html`)}>
        <Download size={16} /> Download
      </Button>
    </div>
  );
}
