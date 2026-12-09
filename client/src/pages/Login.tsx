import { useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { Warehouse } from "lucide-react";
import { useAuth } from "../lib/auth";
import { errorMessage } from "../lib/api";
import { Button, ErrorBanner, Field, Input } from "../components/ui";

export default function Login() {
  const { user, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.role === "ADMIN" ? "/admin" : "/pos"} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-50 to-indigo-50 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-2 flex items-center gap-3">
          <div className="rounded-xl bg-indigo-600 p-2 text-white"><Warehouse size={22} /></div>
          <div>
            <h1 className="text-lg font-semibold">StockSync</h1>
            <p className="text-sm text-slate-500">Warehouse &amp; Retail Management</p>
          </div>
        </div>
        <ErrorBanner message={error} />
        <Field label="Email">
          <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        {import.meta.env.DEV && (
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
            <div className="mb-1 font-medium">Demo accounts</div>
            <button type="button" className="block hover:text-indigo-600" onClick={() => { setEmail("admin@wms.local"); setPassword("Admin@1234"); }}>
              Admin — admin@wms.local / Admin@1234
            </button>
            <button type="button" className="block hover:text-indigo-600" onClick={() => { setEmail("shop@wms.local"); setPassword("Shop@1234"); }}>
              Shopkeeper — shop@wms.local / Shop@1234
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
