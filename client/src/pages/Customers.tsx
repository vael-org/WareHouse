import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, Search } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { dateTime, money, num } from "../lib/format";
import { Badge, Button, Card, ErrorBanner, Input, Modal, PageHeader } from "../components/ui";
import { CustomerFormModal } from "../components/CustomerPicker";
import { Receipt } from "../components/Receipt";
import type { Customer, Sale } from "../types";

type Profile = { customer: Customer; visits: number; totalSpent: number; sales: Sale[] };

export default function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ customers: Customer[] }>("/customers", { query: { search } })
      .then((r) => { setCustomers(r.customers); setError(null); })
      .catch((e) => setError(errorMessage(e)));
  }, [search]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  const openProfile = (c: Customer) => api<Profile>(`/customers/${c.id}`).then(setProfile).catch((e) => setError(errorMessage(e)));

  return (
    <div>
      <PageHeader title="Customers" subtitle="Regulars, their visits and what they spend (net of refunds)" actions={<Button onClick={() => setEditing("new")}><Plus size={16} /> New customer</Button>} />
      <Card className="mb-4 p-3">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search name, phone or email…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </Card>
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Email</th><th className="px-4 py-3 text-right">Visits</th><th className="px-4 py-3 text-right">Spent</th><th className="px-4 py-3">Last visit</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {customers.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => openProfile(c)}>
                <td className="px-4 py-3 font-medium text-indigo-600">{c.name}</td>
                <td className="px-4 py-3">{c.phone}</td>
                <td className="px-4 py-3 text-slate-600">{c.email}</td>
                <td className="px-4 py-3 text-right">{num(c.visits ?? 0)}</td>
                <td className="px-4 py-3 text-right font-medium">{money(c.totalSpent ?? 0)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{c.lastVisit ? dateTime(c.lastVisit) : "-"}</td>
                <td className="px-4 py-3 text-right">
                  <button className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600" title="Edit" aria-label={`Edit ${c.name}`}
                    onClick={(e) => { e.stopPropagation(); setEditing(c); }}><Pencil size={16} /></button>
                </td>
              </tr>
            ))}
            {!customers.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No customers found</td></tr>}
          </tbody>
        </table>
      </Card>

      {editing && <CustomerFormModal customer={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {profile && (
        <Modal open wide title={profile.customer.name} onClose={() => setProfile(null)}>
          <div className="mb-4 flex flex-wrap gap-2 text-sm">
            <Badge tone="indigo">{profile.visits} visits</Badge>
            <Badge tone="green">{money(profile.totalSpent)} spent</Badge>
            {profile.customer.phone && <Badge>{profile.customer.phone}</Badge>}
            {profile.customer.email && <Badge>{profile.customer.email}</Badge>}
          </div>
          {profile.customer.notes && <p className="mb-3 text-sm text-slate-600">{profile.customer.notes}</p>}
          <div className="max-h-[55vh] overflow-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-white text-left text-xs uppercase text-slate-500"><tr><th className="py-2">Receipt</th><th className="py-2">Date</th><th className="py-2">Items</th><th className="py-2 text-right">Total</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {profile.sales.map((s) => (
                  <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setReceipt(s)}>
                    <td className="py-2 font-medium text-indigo-600">{s.invoiceNumber} {s.status === "VOIDED" && <Badge tone="red">Void</Badge>}</td>
                    <td className="py-2 text-slate-600">{dateTime(s.createdAt)}</td>
                    <td className="py-2 text-slate-600">{s.items.map((i) => `${i.name} × ${i.quantitySold}`).join(", ")}</td>
                    <td className="py-2 text-right">{money(s.totalSellingAmount)}{s.refundedAmount > 0 && <div className="text-xs text-rose-600">−{money(s.refundedAmount)} refunded</div>}</td>
                  </tr>
                ))}
                {!profile.sales.length && <tr><td colSpan={4} className="py-6 text-center text-slate-400">No purchases yet</td></tr>}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
      {receipt && <Modal open title={receipt.invoiceNumber} onClose={() => setReceipt(null)}><Receipt sale={receipt} /></Modal>}
    </div>
  );
}
