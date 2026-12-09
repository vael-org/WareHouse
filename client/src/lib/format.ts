let currency = "USD";
export const setCurrency = (c: string) => (currency = c);

export const money = (n: number | null | undefined) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(n ?? 0);

export const compactMoney = (n: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(n);

export const num = (n: number) => new Intl.NumberFormat().format(n);

export const dateTime = (s: string | Date) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(s));

export const pct = (n: number) => `${n.toFixed(1)}%`;
