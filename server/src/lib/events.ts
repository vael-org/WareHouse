import type { Response } from "express";

/**
 * Minimal in-process Server-Sent Events hub used to push live stock levels to
 * every open POS / admin screen. Payloads contain ONLY {id, stockQuantity}, which
 * are safe for every role. (For multi-instance deployments, swap this for
 * Postgres LISTEN/NOTIFY or Redis pub/sub.)
 */
export type StockUpdate = { id: number; stockQuantity: number };

const clients = new Set<Response>();

export function addClient(res: Response) {
  clients.add(res);
  res.on("close", () => clients.delete(res));
}

export function broadcastStock(updates: StockUpdate[]) {
  if (!updates.length) return;
  const msg = `event: stock\ndata: ${JSON.stringify(updates)}\n\n`;
  for (const c of clients) c.write(msg);
}

export function broadcastCatalogChanged() {
  for (const c of clients) c.write(`event: catalog\ndata: {}\n\n`);
}

setInterval(() => {
  for (const c of clients) c.write(`: ping\n\n`);
}, 25_000).unref();
