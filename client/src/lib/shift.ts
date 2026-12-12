import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useLiveStock } from "./live";
import type { ShiftSummary } from "../types";

/** The signed-in user's open shift (cash drawer), kept fresh as sales happen. */
export function useCurrentShift() {
  const [shift, setShift] = useState<ShiftSummary | null>(null);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    try {
      const r = await api<{ shift: ShiftSummary | null }>("/shifts/current");
      setShift(r.shift);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useLiveStock({ onSales: reload });
  return { shift, loaded, reload, setShift };
}
