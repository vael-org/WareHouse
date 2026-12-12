import { useState, type FormEvent } from "react";
import { Wallet } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { Button, Card, ErrorBanner, Field, Input } from "./ui";
import type { ShiftSummary } from "../types";

/** Shown instead of the till until the cashier opens a shift with a counted float. */
export function OpenShiftCard({ onOpened }: { onOpened: (s: ShiftSummary) => void }) {
  const [float, setFloat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ shift: ShiftSummary }>("/shifts/open", { method: "POST", body: { openingFloat: Number(float || 0) } });
      onOpened(r.shift);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mx-auto mt-10 max-w-md p-6">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600"><Wallet size={22} /></div>
          <div>
            <h2 className="text-lg font-semibold">Open your shift</h2>
            <p className="text-sm text-slate-500">Count the cash in the drawer before your first sale.</p>
          </div>
        </div>
        <ErrorBanner message={error} />
        <Field label="Opening float (cash in drawer)">
          <Input type="number" min="0" step="0.01" required value={float} onChange={(e) => setFloat(e.target.value)} autoFocus placeholder="0.00" />
        </Field>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Opening…" : "Open shift"}</Button>
      </form>
    </Card>
  );
}
