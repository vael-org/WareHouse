/** Human-readable document numbers derived from the row id, e.g. INV-20261212-000042. */
export const docNumber = (prefix: string, date: Date, id: number) =>
  `${prefix}-${date.toISOString().slice(0, 10).replaceAll("-", "")}-${String(id).padStart(6, "0")}`;
