import { useEffect, useState, type FormEvent } from "react";
import { UserPlus, UserRound, X } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { Button, ErrorBanner, Field, Input, Modal } from "./ui";
import type { Customer } from "../types";

/** Optional customer on a sale: search by name or phone, or register on the spot. */
export function CustomerPicker({ value, onChange }: { value: Customer | null; onChange: (c: Customer | null) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!query.trim()) return setResults([]);
    const t = setTimeout(() => {
      api<{ customers: Customer[] }>("/customers", { query: { search: query } }).then((r) => setResults(r.customers.slice(0, 6))).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  if (value) {
    return (
      <div className="flex items-center justify-between rounded-lg bg-indigo-50 px-3 py-2 text-sm">
        <span className="flex items-center gap-2 text-indigo-900"><UserRound size={16} /> {value.name}{value.phone && <span className="text-indigo-600"> · {value.phone}</span>}</span>
        <button onClick={() => onChange(null)} className="text-indigo-400 hover:text-indigo-700" aria-label="Remove customer"><X size={16} /></button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex gap-2">
        <Input
          placeholder="Customer (optional): name or phone"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          className="py-1.5"
          aria-label="Find customer"
        />
        <Button variant="secondary" className="px-2.5" onClick={() => setAdding(true)} title="New customer" aria-label="New customer"><UserPlus size={16} /></Button>
      </div>
      {open && results.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          {results.map((c) => (
            <li key={c.id}>
              <button className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-slate-50" onMouseDown={() => { onChange(c); setQuery(""); }}>
                <span>{c.name}</span><span className="text-slate-500">{c.phone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding && <CustomerFormModal initialName={query} onClose={() => setAdding(false)} onSaved={(c) => { onChange(c); setAdding(false); setQuery(""); }} />}
    </div>
  );
}

export function CustomerFormModal({ customer, initialName, onClose, onSaved }: { customer?: Customer; initialName?: string; onClose: () => void; onSaved: (c: Customer) => void }) {
  const [f, setF] = useState({
    name: customer?.name ?? (initialName && !/\d{3}/.test(initialName) ? initialName : ""),
    phone: customer?.phone ?? (initialName && /\d{3}/.test(initialName) ? initialName : ""),
    email: customer?.email ?? "",
    notes: customer?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = customer
        ? await api<{ customer: Customer }>(`/customers/${customer.id}`, { method: "PUT", body: f })
        : await api<{ customer: Customer }>("/customers", { method: "POST", body: f });
      onSaved(r.customer);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Modal open title={customer ? "Edit customer" : "New customer"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="Name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Phone" hint="Used to find the customer at the till"><Input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Email (optional)"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Notes (optional)"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">Save customer</Button></div>
      </form>
    </Modal>
  );
}
