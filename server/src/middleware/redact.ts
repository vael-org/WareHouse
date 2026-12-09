import type { NextFunction, Request, Response } from "express";

/**
 * DEFENCE IN DEPTH. The primary protection is the explicit DTO mappers in
 * src/dto (shopkeeper DTOs are built from a whitelist, so cost fields are never
 * copied). This middleware is a second net: for any non-admin request it deep-
 * scans the outgoing JSON and strips any cost/profit/margin field. If it ever
 * has to strip something, that is a bug in a DTO, so it logs loudly.
 */
const FORBIDDEN_KEY = /cost|profit|margin|cogs/i;

function scrub(value: unknown, path: string, hits: string[]): unknown {
  if (Array.isArray(value)) return value.map((v, i) => scrub(v, `${path}[${i}]`, hits));
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(k)) {
        hits.push(`${path}.${k}`);
        continue;
      }
      out[k] = scrub(v, `${path}.${k}`, hits);
    }
    return out;
  }
  return value;
}

export function redactForNonAdmin(req: Request, res: Response, next: NextFunction) {
  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (req.user && req.user.role !== "ADMIN") {
      const hits: string[] = [];
      body = scrub(body, "$", hits);
      if (hits.length) {
        console.error(`[SECURITY] Redacted restricted fields for ${req.user.role} on ${req.method} ${req.originalUrl}:`, hits);
      }
    }
    return originalJson(body);
  };
  next();
}
