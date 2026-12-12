import { useEffect, useRef } from "react";

export type StockUpdate = { id: number; stockQuantity: number };
type Handlers = { onStock?: (u: StockUpdate[]) => void; onCatalog?: () => void; onSales?: () => void };

/*
 * One live event stream (Server-Sent Events, sent with the session cookie) per
 * browser tab, shared by every component that subscribes. A stream per
 * component would quickly use up the browser's six connections per host and
 * stall ordinary API calls. Opens on the first subscriber, closes after the last.
 */
const subscribers = new Set<{ current: Handlers }>();
let stop: (() => void) | null = null;

function emit(event: string, data: string | undefined) {
  for (const s of subscribers) {
    if (event === "stock" && data) s.current.onStock?.(JSON.parse(data));
    if (event === "catalog") s.current.onCatalog?.();
    if (event === "sales") s.current.onSales?.();
  }
}

function start() {
  let stopped = false;
  let ctrl: AbortController | null = null;
  let retry = 1000;
  (async () => {
    while (!stopped) {
      ctrl = new AbortController();
      try {
        const res = await fetch("/api/events", { credentials: "same-origin", signal: ctrl.signal });
        if (!res.ok || !res.body) throw new Error("stream failed");
        retry = 1000;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          let idx;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const event = /^event: (.*)$/m.exec(chunk)?.[1];
            if (event) emit(event, /^data: (.*)$/m.exec(chunk)?.[1]);
          }
        }
      } catch {
        /* fall through to retry */
      }
      if (stopped) return;
      await new Promise((r) => setTimeout(r, retry));
      retry = Math.min(retry * 2, 15000);
    }
  })();
  return () => {
    stopped = true;
    ctrl?.abort();
  };
}

export function useLiveStock(handlers: Handlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    subscribers.add(ref);
    if (!stop) stop = start();
    return () => {
      subscribers.delete(ref);
      // Defer so a route change (unmount then mount) keeps the same connection.
      setTimeout(() => {
        if (!subscribers.size && stop) { stop(); stop = null; }
      }, 1000);
    };
  }, []);
}
