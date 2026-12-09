import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler, tokenStore } from "./api";
import { setCurrency } from "./format";
import type { User } from "../types";

type Settings = { taxRate: number; currency: string };
type AuthState = {
  user: User | null;
  settings: Settings;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings>({ taxRate: 0, currency: "USD" });
  const [loading, setLoading] = useState(true);

  const logout = useCallback(() => {
    tokenStore.clear();
    setUser(null);
  }, []);

  const loadSettings = useCallback(async () => {
    const s = await api<Settings>("/settings");
    setCurrency(s.currency);
    setSettings(s);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) return setLoading(false);
    api<{ user: User }>("/auth/me")
      .then(async (r) => {
        await loadSettings();
        setUser(r.user);
      })
      .catch(logout)
      .finally(() => setLoading(false));
  }, [logout, loadSettings]);

  const login = async (email: string, password: string) => {
    const r = await api<{ token: string; user: User }>("/auth/login", { method: "POST", body: { email, password } });
    tokenStore.set(r.token);
    await loadSettings();
    setUser(r.user);
    return r.user;
  };

  return <AuthContext.Provider value={{ user, settings, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
