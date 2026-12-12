import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Banknote, CreditCard, ImageOff, Minus, Plus, ScanBarcode, Search, ShoppingCart, Smartphone, Trash2 } from "lucide-react";
import { api, ApiError, errorMessage } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { money } from "../../lib/format";
import { useLiveStock } from "../../lib/live";
import { Button, Card, ErrorBanner, Input, Modal, StockBadge, cx } from "../../components/ui";
import { Receipt, ReceiptActions } from "../../components/Receipt";
import { CustomerPicker } from "../../components/CustomerPicker";
import { OpenShiftCard } from "../../components/OpenShift";
import { useCurrentShift } from "../../lib/shift";
import type { Customer, PaymentMethod, PublicProduct, Sale } from "../../types";

type CartLine = { product: PublicProduct; quantity: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

const PAYMENT: { key: PaymentMethod; label: string; icon: typeof Banknote }[] = [
  { key: "CASH", label: "Cash", icon: Banknote },
  { key: "CARD", label: "Card", icon: CreditCard },
  { key: "DIGITAL", label: "Digital", icon: Smartphone },
];

export default function POS() {
  const { settings } = useAuth();
  const { shift, loaded: shiftLoaded, setShift } = useCurrentShift();
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discountMode, setDiscountMode] = useState<"amount" | "percent">("amount");
  const [discountInput, setDiscountInput] = useState("");
  const [payment, setPayment] = useState<PaymentMethod>("CASH");
  const [tendered, setTendered] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const loadCatalog = useCallback(() => {
    api<{ products: PublicProduct[] }>("/catalog").then((r) => setProducts(r.products)).catch((e) => setError(errorMessage(e)));
    api<{ categories: string[] }>("/catalog/categories").then((r) => setCategories(r.categories)).catch(() => {});
  }, []);
  useEffect(loadCatalog, [loadCatalog]);

  // Real-time stock: another till's sale or a warehouse restock updates this screen instantly.
  useLiveStock({
    onStock: (updates) => {
      const m = new Map(updates.map((u) => [u.id, u.stockQuantity]));
      setProducts((ps) => ps.map((p) => (m.has(p.id) ? { ...p, stockQuantity: m.get(p.id)! } : p)));
      setCart((c) => c.map((l) => (m.has(l.product.id) ? { ...l, product: { ...l.product, stockQuantity: m.get(l.product.id)! } } : l)));
    },
    onCatalog: loadCatalog,
  });

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) => (!category || p.category === category) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)),
    );
  }, [products, search, category]);

  const inCart = (id: number) => cart.find((l) => l.product.id === id)?.quantity ?? 0;

  const add = (p: PublicProduct, qty = 1) => {
    setError(null);
    setCart((c) => {
      const existing = c.find((l) => l.product.id === p.id);
      const next = (existing?.quantity ?? 0) + qty;
      if (next > p.stockQuantity) {
        setError(`Only ${p.stockQuantity} ${p.unit} of "${p.name}" available`);
        return c;
      }
      return existing ? c.map((l) => (l.product.id === p.id ? { ...l, quantity: next } : l)) : [...c, { product: p, quantity: qty }];
    });
  };

  const setQty = (id: number, qty: number) =>
    setCart((c) => c.flatMap((l) => (l.product.id !== id ? [l] : qty <= 0 ? [] : [{ ...l, quantity: Math.min(qty, Math.max(l.product.stockQuantity, 1)) }])));

  // Barcode scanners type the SKU then press Enter.
  const onSearchEnter = () => {
    const exact = products.find((p) => p.sku.toLowerCase() === search.trim().toLowerCase());
    const target = exact ?? (filtered.length === 1 ? filtered[0] : undefined);
    if (target && target.stockQuantity > 0) {
      add(target);
      setSearch("");
    }
  };

  // Totals preview - mirrors the server formula; the server recomputes authoritatively.
  const subtotal = round2(cart.reduce((a, l) => a + l.product.sellingPrice * l.quantity, 0));
  const dVal = Number(discountInput) || 0;
  const discount = round2(Math.min(subtotal, discountMode === "percent" ? (subtotal * Math.min(dVal, 100)) / 100 : dVal));
  const net = round2(subtotal - discount);
  const tax = round2(net * settings.taxRate);
  const total = round2(net + tax);
  const cash = Number(tendered) || 0;
  const overStock = cart.filter((l) => l.quantity > l.product.stockQuantity);
  const maxPct = settings.maxDiscountPercent;
  const overLimit = maxPct != null && discount > round2((subtotal * maxPct) / 100) + 0.001;
  const canCheckout = cart.length > 0 && !overStock.length && !overLimit && !busy && (payment !== "CASH" || !tendered || cash >= total);

  const checkout = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ sale: Sale }>("/sales", {
        method: "POST",
        body: {
          items: cart.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
          paymentMethod: payment,
          ...(discount > 0 && (discountMode === "percent" ? { discountPercent: dVal } : { discountAmount: discount })),
          ...(payment === "CASH" && tendered && { amountTendered: cash }),
          ...(customer && { customerId: customer.id }),
        },
      });
      setReceipt(r.sale);
      setCart([]);
      setCustomer(null);
      setDiscountInput("");
      setTendered("");
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) loadCatalog();
    } finally {
      setBusy(false);
    }
  };

  if (shiftLoaded && !shift) return <OpenShiftCard onOpened={setShift} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      {/* Catalog */}
      <section aria-label="Products">
        <div className="mb-4 flex flex-col gap-3">
          <div className="relative">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <Input
              ref={searchRef}
              className="py-2.5 pl-10 pr-10 text-base"
              placeholder="Search products or scan barcode…  ( / )"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onSearchEnter()}
              autoFocus
            />
            <ScanBarcode size={18} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
          </div>
          <div className="flex flex-wrap gap-2">
            {["", ...categories].map((c) => (
              <button
                key={c || "all"}
                onClick={() => setCategory(c)}
                aria-pressed={category === c}
                className={cx("rounded-full px-3 py-1 text-sm", category === c ? "bg-indigo-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100")}
              >
                {c || "All"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {filtered.map((p) => {
            const remaining = p.stockQuantity - inCart(p.id);
            const disabled = remaining <= 0;
            return (
              <button
                key={p.id}
                onClick={() => add(p)}
                disabled={disabled}
                className="group flex flex-col rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-indigo-300 hover:shadow disabled:cursor-not-allowed disabled:opacity-50"
              >
                <div className="mb-2 flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-slate-50">
                  {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <ImageOff size={22} className="text-slate-300" />}
                </div>
                <div className="text-xs text-slate-500">{p.sku} · {p.category}</div>
                <div className="mt-1 line-clamp-2 min-h-10 text-sm font-medium text-slate-900">{p.name}</div>
                <div className="mt-2 flex items-end justify-between gap-2">
                  <div className="text-lg font-semibold tabular-nums text-slate-900">{money(p.sellingPrice)}</div>
                  <span className="text-xs text-slate-500">/{p.unit}</span>
                </div>
                <div className="mt-2"><StockBadge qty={p.stockQuantity} threshold={p.lowStockThreshold} unit={p.unit} /></div>
              </button>
            );
          })}
          {!filtered.length && <div className="col-span-full py-16 text-center text-slate-400">No products match</div>}
        </div>
      </section>

      {/* Cart */}
      <aside aria-label="Cart" className="lg:sticky lg:top-20 lg:self-start">
        <Card className="flex max-h-[calc(100vh-7rem)] flex-col">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 className="flex items-center gap-2 font-semibold"><ShoppingCart size={18} /> Current sale</h2>
            {cart.length > 0 && <button className="text-xs text-slate-500 hover:text-rose-600" onClick={() => setCart([])}>Clear</button>}
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {cart.map((l) => {
              const over = l.quantity > l.product.stockQuantity;
              return (
                <div key={l.product.id} className="px-4 py-3">
                  <div className="flex justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{l.product.name}</div>
                      <div className="text-xs text-slate-500">{money(l.product.sellingPrice)} / {l.product.unit}</div>
                    </div>
                    <div className="text-sm font-semibold tabular-nums">{money(l.product.sellingPrice * l.quantity)}</div>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <button className="rounded-md border border-slate-300 p-1 hover:bg-slate-100" onClick={() => setQty(l.product.id, l.quantity - 1)} aria-label="Decrease quantity"><Minus size={14} /></button>
                    <input
                      type="number"
                      min={1}
                      max={l.product.stockQuantity}
                      value={l.quantity}
                      onChange={(e) => setQty(l.product.id, Math.floor(Number(e.target.value)))}
                      className="w-14 rounded-md border border-slate-300 px-1 py-0.5 text-center text-sm tabular-nums"
                      aria-label={`Quantity of ${l.product.name}`}
                    />
                    <button className="rounded-md border border-slate-300 p-1 hover:bg-slate-100 disabled:opacity-40" disabled={l.quantity >= l.product.stockQuantity} onClick={() => setQty(l.product.id, l.quantity + 1)} aria-label="Increase quantity"><Plus size={14} /></button>
                    <span className="text-xs text-slate-400">of {l.product.stockQuantity}</span>
                    <button className="ml-auto p-1 text-slate-400 hover:text-rose-600" onClick={() => setQty(l.product.id, 0)} aria-label={`Remove ${l.product.name}`}><Trash2 size={16} /></button>
                  </div>
                  {over && <p className="mt-1 text-xs text-rose-600">▲ Stock dropped to {l.product.stockQuantity} - reduce quantity</p>}
                </div>
              );
            })}
            {!cart.length && <p className="px-4 py-12 text-center text-sm text-slate-400">Tap a product or scan a barcode to start</p>}
          </div>

          <div className="space-y-3 border-t border-slate-200 p-4">
            <CustomerPicker value={customer} onChange={setCustomer} />
            <div className="flex items-center gap-2">
              <span className="w-20 text-sm text-slate-600">Discount</span>
              <Input type="number" min="0" step="0.01" value={discountInput} onChange={(e) => setDiscountInput(e.target.value)} placeholder="0" className="py-1.5" />
              <div className="flex rounded-lg border border-slate-300 p-0.5 text-xs">
                {(["amount", "percent"] as const).map((m) => (
                  <button key={m} onClick={() => setDiscountMode(m)} aria-pressed={discountMode === m} className={cx("rounded-md px-2 py-1", discountMode === m ? "bg-slate-800 text-white" : "text-slate-600")}>
                    {m === "amount" ? "Amt" : "%"}
                  </button>
                ))}
              </div>
            </div>

            {overLimit && <p className="text-xs text-rose-600">Your discount limit is {maxPct}% ({money(round2((subtotal * (maxPct ?? 0)) / 100))}). Ask an admin for more.</p>}
            {!overLimit && maxPct != null && discount > 0 && <p className="text-xs text-slate-500">Limit {maxPct}% of subtotal</p>}
            <dl className="space-y-1 text-sm tabular-nums">
              <div className="flex justify-between text-slate-600"><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
              {discount > 0 && <div className="flex justify-between text-slate-600"><dt>Discount</dt><dd>−{money(discount)}</dd></div>}
              <div className="flex justify-between text-slate-600"><dt>Tax ({new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 }).format(settings.taxRate)})</dt><dd>{money(tax)}</dd></div>
              <div className="flex justify-between pt-1 text-xl font-semibold text-slate-900"><dt>Total</dt><dd>{money(total)}</dd></div>
            </dl>

            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
              {PAYMENT.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  role="radio"
                  aria-checked={payment === key}
                  onClick={() => setPayment(key)}
                  className={cx("flex flex-col items-center gap-1 rounded-lg border py-2 text-xs font-medium", payment === key ? "border-indigo-600 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-600 hover:bg-slate-50")}
                >
                  <Icon size={18} /> {label}
                </button>
              ))}
            </div>

            {payment === "CASH" && (
              <div className="flex items-center gap-2">
                <span className="w-20 text-sm text-slate-600">Tendered</span>
                <Input type="number" min="0" step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={total.toFixed(2)} className="py-1.5" />
                {tendered && <span className={cx("whitespace-nowrap text-sm font-medium tabular-nums", cash >= total ? "text-emerald-700" : "text-rose-600")}>{cash >= total ? `Change ${money(cash - total)}` : "Short"}</span>}
              </div>
            )}

            <ErrorBanner message={error} />
            <Button className="w-full py-3 text-base" disabled={!canCheckout} onClick={checkout}>
              {busy ? "Processing…" : `Charge ${money(total)}`}
            </Button>
          </div>
        </Card>
      </aside>

      <Modal open={!!receipt} onClose={() => { setReceipt(null); searchRef.current?.focus(); }} title="Sale complete">
        {receipt && (
          <>
            <Receipt sale={receipt} />
            <ReceiptActions sale={receipt} />
            <div className="no-print mt-3 flex justify-center">
              <Button variant="ghost" onClick={() => { setReceipt(null); searchRef.current?.focus(); }}>New sale</Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
