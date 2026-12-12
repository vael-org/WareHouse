import type { Response } from "express";

type Cell = string | number | boolean | Date | null | undefined;

const esc = (v: Cell) => {
  if (v == null) return "";
  const s = v instanceof Date ? v.toISOString() : String(v);
  // Neutralise spreadsheet formula injection, then quote if needed.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** Sends rows as a UTF-8 CSV download (with BOM so Excel reads non-ASCII correctly). */
export function sendCsv(res: Response, filename: string, header: string[], rows: Cell[][]) {
  const body = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send("﻿" + body + "\r\n");
}
