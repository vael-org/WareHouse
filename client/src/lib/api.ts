/**
 * API client. The session lives in an httpOnly cookie the page can't read;
 * state-changing requests echo the readable wms_csrf cookie in X-CSRF-Token.
 */
export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

const csrfToken = () => document.cookie.split("; ").find((c) => c.startsWith("wms_csrf="))?.slice(9) ?? "";

type Query = Record<string, string | number | boolean | undefined | null>;

export const buildQuery = (query?: Query) =>
  query
    ? "?" +
      new URLSearchParams(
        Object.entries(query)
          .filter(([, v]) => v !== undefined && v !== null && v !== "")
          .map(([k, v]) => [k, String(v)]),
      ).toString()
    : "";

export async function api<T>(path: string, opts: { method?: string; body?: unknown; query?: Query } = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const res = await fetch(`/api${path}${buildQuery(opts.query)}`, {
    method,
    credentials: "same-origin",
    headers: {
      ...(opts.body !== undefined && { "Content-Type": "application/json" }),
      ...(method !== "GET" && { "X-CSRF-Token": csrfToken() }),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== "/auth/me" && path !== "/auth/login") onUnauthorized();
    let message = data.error ?? `Request failed (${res.status})`;
    if (Array.isArray(data.details) && data.details[0]?.message) {
      message += `: ${data.details.map((d: { path: string; message: string }) => `${d.path ? d.path + " - " : ""}${d.message}`).join("; ")}`;
    }
    throw new ApiError(res.status, message, data.details);
  }
  return data as T;
}

/** Downloads a server-generated file (e.g. a CSV export) using the session cookie. */
export async function downloadFile(path: string, query?: Query) {
  const res = await fetch(`/api${path}${buildQuery(query)}`, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? "Download failed");
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "export.csv";
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Client-side CSV (count sheets etc.), with a BOM so Excel reads UTF-8. */
export function saveCsv(filename: string, header: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  saveBlob(new Blob(["﻿" + [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv" }), filename);
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
