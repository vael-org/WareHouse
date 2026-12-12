import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Lock, Printer } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { dateTime, money, num } from "../lib/format";
import { useAuth } from "../lib/auth";
import { useCurrentShift } from "../lib/shift";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader } from "../components/ui";
import { OpenShiftCard } from "../components/OpenShift";
import type { ShiftSummary } from "../types";

export default function Shifts() {
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const { shift, loaded, setShift, reload } = useCurrentShift();
  const [shifts, setShifts] = useState<ShiftSummary[]>([]);
  const [report, setReport] = useState<ShiftSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ shifts: ShiftSummary[] }>("/shifts", { query: { pageSize: 50 } })
      .then((r) => setShifts(r.shifts))
      .catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load, shift?.id]);

  return (
    <div>
      <PageHeader title="Shifts & cash drawer" subtitle={isAdmin ? "Every till session, with counted vs expected cash" : "Open your drawer, close it with a count, print the Z-report"} />
      <ErrorBanner message={error} />
      {loaded && (shift
        ? <CurrentShift shift={shift} onClosed={(s) => { setReport(s); setShift(null); reload(); load(); }} />
        : <div className="mb-6"><OpenShiftCard onOpened={(s) => { setShift(s); load(); }} /></div>)}

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-slate-500">{isAdmin ? "All shifts" : "Your shifts"}</h2>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Shift</th>
              {isAdmin && <th className="px-4 py-3">Cashier</th>}
              <th className="px-4 py-3">Opened</th><th className="px-4 py-3">Closed</th>
              <th className="px-4 py-3 text-right">Sales</th><th className="px-4 py-3 text-right">Takings</th>
              <th className="px-4 py-3 text-right">Expected cash</th><th className="px-4 py-3 text-right">Counted</th><th className="px-4 py-3 text-right">Over / short</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {shifts.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setReport(s)}>
                <td className="px-4 py-3 font-medium text-indigo-600">#{s.id} {s.status === "OPEN" && <Badge tone="green">Open</Badge>}</td>
                {isAdmin && <td className="px-4 py-3">{s.user.name}</td>}
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dateTime(s.openedAt)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{s.closedAt ? dateTime(s.closedAt) : "-"}</td>
                <td className="px-4 py-3 text-right">{num(s.salesCount)}</td>
                <td className="px-4 py-3 text-right">{money(s.grossTakings)}</td>
                <td className="px-4 py-3 text-right">{s.status === "CLOSED" ? money(s.expectedCash) : "-"}</td>
                <td className="px-4 py-3 text-right">{s.countedCash != null ? money(s.countedCash) : "-"}</td>
                <td className="px-4 py-3 text-right"><Variance value={s.cashDifference} /></td>
              </tr>
            ))}
            {!shifts.length && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">No shifts yet</td></tr>}
          </tbody>
        </table>
      </Card>
      {report && (
        <Modal open title={`Z-report · shift #${report.id}`} onClose={() => setReport(null)}>
          <ZReport shift={report} />
          <div className="no-print mt-4 flex justify-center"><Button variant="secondary" onClick={() => window.print()}><Printer size={16} /> Print Z-report</Button></div>
        </Modal>
      )}
    </div>
  );
}

function Variance({ value }: { value: number | null }) {
  if (value == null) return <span className="text-slate-300">-</span>;
  if (Math.abs(value) < 0.005) return <Badge tone="green">Balanced</Badge>;
  return <span className={value < 0 ? "font-medium text-rose-600" : "font-medium text-amber-700"}>{value > 0 ? "+" : "−"}{money(Math.abs(value))} {value < 0 ? "short" : "over"}</span>;
}

/** The cashier counts the drawer before seeing what the system expects (a blind count). */
function CurrentShift({ shift, onClosed }: { shift: ShiftSummary; onClosed: (s: ShiftSummary) => void }) {
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!confirm("Close your shift? You will need to open a new one before your next sale.")) return;
    setBusy(true);
    try {
      onClosed((await api<{ shift: ShiftSummary }>("/shifts/current/close", { method: "POST", body: { countedCash: Number(counted), note: note || undefined } })).shift);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const cash = shift.byPaymentMethod.find((m) => m.method === "CASH");
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <Card className="p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">Current shift #{shift.id}</h2>
          <span className="text-sm text-slate-500">Opened {dateTime(shift.openedAt)}</span>
        </div>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Sales" value={num(shift.salesCount)} />
          <Stat label="Takings" value={money(shift.grossTakings)} />
          <Stat label="Cash sales" value={money(cash?.amount ?? 0)} />
          <Stat label="Opening float" value={money(shift.openingFloat)} />
        </dl>
        {(shift.voidedCount > 0 || shift.refundsCount > 0) && (
          <p className="mt-4 text-sm text-slate-600">{shift.voidedCount} voided ({money(shift.voidedAmount)}) · {shift.refundsCount} cash refunds paid from this drawer ({money(shift.cashRefunds)})</p>
        )}
      </Card>
      <Card className="p-5">
        <form onSubmit={submit} className="space-y-4">
          <h2 className="flex items-center gap-2 font-semibold"><Lock size={16} /> Close shift</h2>
          <ErrorBanner message={error} />
          <Field label="Cash counted in drawer" hint="Count everything, including the float">
            <Input type="number" min="0" step="0.01" required value={counted} onChange={(e) => setCounted(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Paid window cleaner 10.00 from drawer" /></Field>
          <Button type="submit" className="w-full" disabled={busy}>Close shift & print Z-report</Button>
        </form>
      </Card>
    </div>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div><dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd></div>
);

export function ZReport({ shift }: { shift: ShiftSummary }) {
  const { settings } = useAuth();
  const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
    <div className={`flex justify-between ${strong ? "font-bold" : ""}`}><span>{k}</span><span>{v}</span></div>
  );
  return (
    <div id="print-area" className="receipt mx-auto max-w-sm bg-white font-mono text-[13px] leading-relaxed">
      <div className="text-center">
        <div className="text-base font-bold">{settings.shopName}</div>
        <div className="text-xs">Z-REPORT · SHIFT #{shift.id}</div>
      </div>
      <div className="my-3 border-t border-dashed border-slate-400" />
      <Row k="Cashier" v={shift.user.name} />
      <Row k="Opened" v={dateTime(shift.openedAt)} />
      <Row k="Closed" v={shift.closedAt ? dateTime(shift.closedAt) : "still open"} />
      <div className="my-3 border-t border-dashed border-slate-400" />
      <Row k="Sales" v={num(shift.salesCount)} />
      <Row k="Gross takings" v={money(shift.grossTakings)} />
      <Row k="Discounts given" v={money(shift.discounts)} />
      <Row k="Tax collected" v={money(shift.taxCollected)} />
      {shift.byPaymentMethod.map((m) => <Row key={m.method} k={`  ${m.method} (${m.count})`} v={money(m.amount)} />)}
      <Row k="Voided sales" v={`${shift.voidedCount} · ${money(shift.voidedAmount)}`} />
      <Row k="Cash refunds" v={`${shift.refundsCount} · ${money(shift.cashRefunds)}`} />
      <div className="my-3 border-t border-dashed border-slate-400" />
      <Row k="Opening float" v={money(shift.openingFloat)} />
      {shift.status === "CLOSED" && (
        <>
          <Row k="Expected in drawer" v={money(shift.expectedCash)} />
          <Row k="Counted" v={money(shift.countedCash)} />
          <Row strong k={shift.cashDifference != null && shift.cashDifference < 0 ? "SHORT" : "OVER / (SHORT)"} v={money(shift.cashDifference)} />
          {shift.closingNote && <div className="mt-2 text-xs">Note: {shift.closingNote}</div>}
        </>
      )}
      <div className="my-3 border-t border-dashed border-slate-400" />
      <div className="text-center text-xs text-slate-500">Printed {dateTime(new Date())}</div>
    </div>
  );
}
