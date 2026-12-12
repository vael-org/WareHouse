import type { ReactNode } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import Login from "./pages/Login";
import Dashboard from "./pages/admin/Dashboard";
import Inventory from "./pages/admin/Inventory";
import SalesPage from "./pages/admin/Sales";
import StockLogs from "./pages/admin/StockLogs";
import UsersPage from "./pages/admin/Users";
import POS from "./pages/pos/POS";
import MySales from "./pages/pos/MySales";
import Suppliers from "./pages/admin/Suppliers";
import Purchasing from "./pages/admin/Purchasing";
import StockCount from "./pages/admin/StockCount";
import SettingsPage from "./pages/admin/Settings";
import Labels from "./pages/admin/Labels";
import Customers from "./pages/Customers";
import Shifts from "./pages/Shifts";
import type { Role } from "./types";

/**
 * Client-side route guard - for UX only. The real enforcement is server-side:
 * every /api/admin route requires ADMIN, and shopkeeper responses never contain cost data.
 */
function Protected({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Home() {
  const { user } = useAuth();
  return <Navigate to={user?.role === "ADMIN" ? "/admin" : "/pos"} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Protected><Layout /></Protected>}>
            <Route index element={<Home />} />
            <Route path="pos" element={<POS />} />
            <Route path="receipts" element={<MySales />} />
            <Route path="admin" element={<Protected roles={["ADMIN"]}><Dashboard /></Protected>} />
            <Route path="admin/inventory" element={<Protected roles={["ADMIN"]}><Inventory /></Protected>} />
            <Route path="admin/sales" element={<Protected roles={["ADMIN"]}><SalesPage /></Protected>} />
            <Route path="admin/stock-logs" element={<Protected roles={["ADMIN"]}><StockLogs /></Protected>} />
            <Route path="admin/users" element={<Protected roles={["ADMIN"]}><UsersPage /></Protected>} />
            <Route path="admin/suppliers" element={<Protected roles={["ADMIN"]}><Suppliers /></Protected>} />
            <Route path="admin/purchasing" element={<Protected roles={["ADMIN"]}><Purchasing /></Protected>} />
            <Route path="admin/stock-count" element={<Protected roles={["ADMIN"]}><StockCount /></Protected>} />
            <Route path="admin/labels" element={<Protected roles={["ADMIN"]}><Labels /></Protected>} />
            <Route path="admin/settings" element={<Protected roles={["ADMIN"]}><SettingsPage /></Protected>} />
            <Route path="customers" element={<Customers />} />
            <Route path="shifts" element={<Shifts />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
