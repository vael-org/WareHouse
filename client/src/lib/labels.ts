import type { PriceLog, StockAction } from "../types";

type Tone = "green" | "blue" | "red" | "indigo" | "amber" | "slate";

export const ACTION_LABEL: Record<StockAction, { label: string; tone: Tone }> = {
  PURCHASE_ADD: { label: "Purchase", tone: "green" },
  SALE_DEDUCT: { label: "Sale", tone: "blue" },
  DAMAGE_ADJUSTMENT: { label: "Damage / loss", tone: "red" },
  RETURN: { label: "Return", tone: "indigo" },
  COUNT_ADJUSTMENT: { label: "Stock-take", tone: "amber" },
  REFUND_RESTOCK: { label: "Refund restock", tone: "indigo" },
  VOID_RESTOCK: { label: "Void restock", tone: "slate" },
};

export const PRICE_SOURCE_LABEL: Record<PriceLog["source"], string> = {
  PRODUCT_EDIT: "Product edit",
  RESTOCK: "Restock",
  PO_RECEIPT: "PO receipt",
  STOCK_RETURN: "Stock returned",
  IMPORT: "Import",
};
