import { useEffect, useRef } from "react";
import { tokenStore } from "./api";

export type StockUpdate = { id: number; stockQuantity: number };
type Handlers = { onStock?: (u: StockUpdate[]) => void; onCatalog?: () => void };

/**
 * Subscribes to the server's live stock stream (Server-Sent Events). Uses
 * fetch + a stream reader instead of EventSource so the JWT travels in the
 * Authorization header rather than the URL. Reconnects with backoff.
 */
export function useLiveStock(handlers: Handlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retry = 1000;

    async function connect() {
      while (!stopped) {
        ctrl = new AbortController();
        try {
          const res = await fetch("/api/events", {
            headers: { Authorization: `Bearer ${tokenStore.get()}` },
            signal: ctrl.signal,
          });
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
              const data = /^data: (.*)$/m.exec(chunk)?.[1];
              if (event === "stock" && data) ref.current.onStock?.(JSON.parse(data));
              if (event === "catalog") ref.current.onCatalog?.();
            }
          }
        } catch {
          /* fall through to retry */
        }
        if (stopped) return;
        await new Promise((r) => setTimeout(r, retry));
        retry = Math.min(retry * 2, 15000);
      }
    }
    connect();
    return () => {
      stopped = true;
      ctrl?.abort();
    };
  }, []);
}
