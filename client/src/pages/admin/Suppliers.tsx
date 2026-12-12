import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Archive, ArchiveRestore, Pencil, Plus, Truck } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader, Select, Textarea } from "../../components/ui";
import type { Supplier } from "../../types";

export default function Suppliers() {
  const navigate = useNavigate();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [status, setStatus] = useState<"active" | "archived" | "all">("active");
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ suppliers: Supplier[] }>("/admin/suppliers", { query: { status } })
      .then((r) => { setSuppliers(r.suppliers); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [status]);
  useEffect(load, [load]);

  const toggle = async (s: Supplier) => {
    try {
      await api(`/admin/suppliers/${s.id}`, { method: "PUT", body: { isActive: !s.isActive } });
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div>
      <PageHeader
        title="Suppliers"
        subtitle="Who you buy from, how long they take to deliver, and what they supply"
        actions={
          <>
            <Select className="w-32" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
              <option value="active">Active</option>
              <option value="archived">Archived</option>
              <option value="all">All</option>
            </Select>
            <Button onClick={() => setEditing("new")}><Plus size={16} /> New supplier</Button>
          </>
        }
      />
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Supplier</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3 text-right">Lead time</th>
              <th className="px-4 py-3 text-right">Products</th>
              <th className="px-4 py-3 text-right">Open orders</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {suppliers.map((s) => (
              <tr key={s.id} className={s.isActive ? "" : "bg-slate-50 text-slate-400"}>
                <td className="px-4 py-3">
                  <div className="font-medium text-slate-900">{s.name} {!s.isActive && <Badge>Archived</Badge>}</div>
                  {s.address && <div className="text-xs text-slate-500">{s.address}</div>}
                </td>
                <td className="px-4 py-3 text-slate-600">
                  <div>{s.contactName}</div>
                  <div className="text-xs">{[s.phone, s.email].filter(Boolean).join(" · ")}</div>
                </td>
                <td className="px-4 py-3 text-right">{s.leadTimeDays} days</td>
                <td className="px-4 py-3 text-right">{s.productCount ?? 0}</td>
                <td className="px-4 py-3 text-right">{s.openOrders ? <Badge tone="indigo">{s.openOrders}</Badge> : <span className="text-slate-300">0</span>}</td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    <button title="New purchase order" aria-label="New purchase order" onClick={() => navigate(`/admin/purchasing?new=${s.id}`)} disabled={!s.isActive}
                      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 disabled:opacity-30"><Truck size={16} /></button>
                    <button title="Edit" aria-label="Edit" onClick={() => setEditing(s)} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"><Pencil size={16} /></button>
                    <button title={s.isActive ? "Archive" : "Restore"} aria-label={s.isActive ? "Archive" : "Restore"} onClick={() => toggle(s)}
                      className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600">{s.isActive ? <Archive size={16} /> : <ArchiveRestore size={16} />}</button>
                  </div>
                </td>
              </tr>
            ))}
            {!suppliers.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No suppliers yet</td></tr>}
          </tbody>
        </table>
      </Card>
      {editing && <SupplierModal supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </div>
  );
}

function SupplierModal({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: supplier?.name ?? "",
    contactName: supplier?.contactName ?? "",
    phone: supplier?.phone ?? "",
    email: supplier?.email ?? "",
    address: supplier?.address ?? "",
    leadTimeDays: String(supplier?.leadTimeDays ?? 7),
    notes: supplier?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = {
      name: f.name, contactName: f.contactName || null, phone: f.phone || null, email: f.email || null,
      address: f.address || null, leadTimeDays: Number(f.leadTimeDays), notes: f.notes || null,
    };
    try {
      if (supplier) await api(`/admin/suppliers/${supplier.id}`, { method: "PUT", body });
      else await api("/admin/suppliers", { method: "POST", body });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Modal open title={supplier ? `Edit ${supplier.name}` : "New supplier"} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name"><Input required value={f.name} onChange={set("name")} autoFocus /></Field>
          <Field label="Lead time (days)" hint="Used for reorder suggestions"><Input type="number" min="0" max="365" required value={f.leadTimeDays} onChange={set("leadTimeDays")} /></Field>
          <Field label="Contact person"><Input value={f.contactName} onChange={set("contactName")} /></Field>
          <Field label="Phone"><Input type="tel" value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Address"><Input value={f.address} onChange={set("address")} /></Field>
        </div>
        <Field label="Notes"><Textarea rows={2} value={f.notes} onChange={set("notes")} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">Save supplier</Button></div>
      </form>
    </Modal>
  );
}
