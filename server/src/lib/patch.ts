/**
 * Zod 4 applies `.default()` values even inside `.partial()`, so a PATCH-style
 * body such as `{ isActive: false }` would also reset every defaulted field.
 * Keep only the keys the client actually sent.
 */
export function onlySent<T extends Record<string, unknown>>(parsed: T, body: unknown): Partial<T> {
  const sent = body && typeof body === "object" ? body : {};
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => k in sent)) as Partial<T>;
}
