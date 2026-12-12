import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler } from "./api";
import { setCurrency } from "./format";
import type { User } from "../types";

export type Settings = {
  taxRate: number;
  currency: string;
  shopName: string;
  maxDiscountPercent: number | null; // null = no ceiling (admins)
  shopkeeperMaxDiscountPercent: number;
};
type AuthState = {
  user: User | null;
  settings: Settings;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => void;
  reloadSettings: () => Promise<void>;
};

const DEFAULTS: Settings = { taxRate: 0, currency: "USD", shopName: "StockSync Retail", maxDiscountPercent: null, shopkeeperMaxDiscountPercent: 10 };
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [loading, setLoading] = useState(true);

  const clear = useCallback(() => setUser(null), []);
  const logout = useCallback(() => {
    api("/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
  }, []);

  const reloadSettings = useCallback(async () => {
    const s = await api<Settings>("/settings");
    setCurrency(s.currency);
    setSettings(s);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    // The session cookie is httpOnly: ask the server who we are.
    api<{ user: User }>("/auth/me")
      .then(async (r) => {
        await reloadSettings();
        setUser(r.user);
      })
      .catch(clear)
      .finally(() => setLoading(false));
  }, [clear, reloadSettings]);

  const login = async (email: string, password: string) => {
    const r = await api<{ user: User }>("/auth/login", { method: "POST", body: { email, password } });
    await reloadSettings();
    setUser(r.user);
    return r.user;
  };

  return <AuthContext.Provider value={{ user, settings, loading, login, logout, reloadSettings }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
