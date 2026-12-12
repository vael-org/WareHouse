import type { Response } from "express";
import pg from "pg";
import { config } from "../config.js";
import { prisma } from "./prisma.js";

/**
 * Live updates over Server-Sent Events, fanned out through Postgres
 * LISTEN/NOTIFY so that every API instance delivers every event to its own
 * connected browsers. Payloads carry only {id, stockQuantity} or a bare
 * "something changed" signal, which are safe for every role.
 */
export type StockUpdate = { id: number; stockQuantity: number };
type Event = { type: "stock"; data: StockUpdate[] } | { type: "catalog" } | { type: "sales" };

const CHANNEL = "wms_events";
const clients = new Set<Response>();

export function addClient(res: Response) {
  clients.add(res);
  res.on("close", () => clients.delete(res));
}

function deliver(e: Event) {
  const msg = `event: ${e.type}\ndata: ${JSON.stringify("data" in e ? e.data : {})}\n\n`;
  for (const c of clients) c.write(msg);
}

function publish(e: Event) {
  prisma.$executeRaw`SELECT pg_notify(${CHANNEL}, ${JSON.stringify(e)})`.catch((err) =>
    console.error("[realtime] notify failed", err),
  );
}

export function broadcastStock(updates: StockUpdate[]) {
  // NOTIFY payloads are capped at 8000 bytes: send large updates in chunks.
  for (let i = 0; i < updates.length; i += 150) publish({ type: "stock", data: updates.slice(i, i + 150) });
}
export const broadcastCatalogChanged = () => publish({ type: "catalog" });
export const broadcastSalesChanged = () => publish({ type: "sales" });

/** Starts this instance's LISTEN connection (reconnects automatically). Called from index.ts. */
export async function startRealtime() {
  let delay = 1000;
  const connect = async () => {
    const client = new pg.Client({ connectionString: config.databaseUrl });
    client.on("notification", (n) => {
      try {
        if (n.payload) deliver(JSON.parse(n.payload) as Event);
      } catch (err) {
        console.error("[realtime] bad payload", err);
      }
    });
    client.on("error", () => client.end().catch(() => {}));
    client.on("end", () => {
      console.warn(`[realtime] LISTEN connection lost, reconnecting in ${delay}ms`);
      setTimeout(connect, delay);
      delay = Math.min(delay * 2, 30_000);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      delay = 1000;
    } catch (err) {
      console.error("[realtime] connect failed", (err as Error).message);
      client.end().catch(() => {});
    }
  };
  await connect();
}

setInterval(() => {
  for (const c of clients) c.write(`: ping\n\n`);
}, 25_000).unref();
