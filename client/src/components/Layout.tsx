import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { BarChart3, Boxes, ClipboardList, LogOut, Receipt, ShoppingCart, Users, Warehouse, Bell } from "lucide-react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { useLiveStock } from "../lib/live";
import { cx } from "./ui";

const adminNav = [
  { to: "/admin", label: "Dashboard", icon: BarChart3, end: true },
  { to: "/admin/inventory", label: "Inventory", icon: Boxes },
  { to: "/admin/sales", label: "Sales", icon: Receipt },
  { to: "/admin/stock-logs", label: "Stock Audit", icon: ClipboardList },
  { to: "/admin/users", label: "Staff", icon: Users },
  { to: "/pos", label: "Point of Sale", icon: ShoppingCart },
];
const shopNav = [
  { to: "/pos", label: "Point of Sale", icon: ShoppingCart, end: true },
  { to: "/receipts", label: "My Sales", icon: Receipt },
];

function LowStockBell() {
  const [count, setCount] = useState(0);
  const refresh = useCallback(() => {
    api<{ count: number }>("/admin/products/low-stock").then((r) => setCount(r.count)).catch(() => {});
  }, []);
  useEffect(refresh, [refresh]);
  useLiveStock({ onStock: refresh, onCatalog: refresh });
  return (
    <NavLink
      to="/admin/inventory?lowStock=1"
      className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
      aria-label={`${count} low-stock items`}
      title={`${count} item(s) at or below their low-stock threshold`}
    >
      <Bell size={20} />
      {count > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-semibold text-white">
          {count}
        </span>
      )}
    </NavLink>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const nav = user?.role === "ADMIN" ? adminNav : shopNav;
  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      <aside className="no-print sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <div className="rounded-lg bg-indigo-600 p-1.5 text-white"><Warehouse size={18} /></div>
          <div>
            <div className="text-sm font-semibold leading-tight">StockSync</div>
            <div className="text-xs text-slate-500">Warehouse &amp; Shop</div>
          </div>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {nav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
                  isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
                )
              }
            >
              <Icon size={18} /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-200 p-4">
          <div className="text-sm font-medium">{user?.name}</div>
          <div className="mb-3 text-xs text-slate-500">{user?.role === "ADMIN" ? "Administrator" : "Shopkeeper"}</div>
          <button onClick={logout} className="flex items-center gap-2 text-sm text-slate-500 hover:text-rose-600">
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/80 px-4 py-2 backdrop-blur md:justify-end">
          <nav className="flex gap-1 overflow-x-auto md:hidden">
            {nav.map(({ to, label, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => cx("whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium", isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600")}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            {user?.role === "ADMIN" && <LowStockBell />}
            <button onClick={logout} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Sign out"><LogOut size={18} /></button>
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
