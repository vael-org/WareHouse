/** Browser-side file helpers: image downscaling and CSV / Excel parsing for imports. */

/** Downscales an image to at most `max` px on its longest side and returns a JPEG data URL. */
export async function resizeImage(file: File, max = 480): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = Object.assign(document.createElement("canvas"), {
    width: Math.round(bitmap.width * scale),
    height: Math.round(bitmap.height * scale),
  });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparent PNGs become white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** RFC 4180 CSV: quoted fields, escaped quotes, CRLF or LF, optional BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

/** Column names the import accepts (case, spaces and underscores ignored). */
const ALIASES: Record<string, string> = {
  sku: "sku", barcode: "sku", code: "sku",
  name: "name", product: "name", productname: "name",
  category: "category",
  unit: "unit",
  costprice: "costPrice", cost: "costPrice",
  sellingprice: "sellingPrice", price: "sellingPrice", sellprice: "sellingPrice",
  quantity: "quantity", qty: "quantity", stock: "quantity", openingstock: "quantity",
  lowstockthreshold: "lowStockThreshold", reorderlevel: "lowStockThreshold", threshold: "lowStockThreshold",
  description: "description",
  supplier: "supplier",
  purchaseunit: "purchaseUnit",
  unitsperpurchaseunit: "unitsPerPurchaseUnit", packsize: "unitsPerPurchaseUnit",
};

export const IMPORT_TEMPLATE = ["sku", "name", "category", "unit", "costPrice", "sellingPrice", "quantity", "lowStockThreshold", "supplier", "purchaseUnit", "unitsPerPurchaseUnit", "description"];

/** Reads a .csv, .xlsx or .xls file into objects keyed by the import's field names. */
export async function readProductSheet(file: File): Promise<{ rows: Record<string, unknown>[]; ignored: string[] }> {
  let table: unknown[][];
  if (/\.xlsx?$/i.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    table = (await readSheet(file)) as unknown[][];
  } else {
    table = parseCsv(await file.text());
  }
  if (table.length < 2) throw new Error("The file has no data rows under the header");
  const header = table[0].map((h) => String(h ?? "").toLowerCase().replace(/[\s_\-()]/g, ""));
  const keys = header.map((h) => ALIASES[h] ?? null);
  if (!keys.includes("sku")) throw new Error('No "sku" column found in the header row');
  const ignored = table[0].filter((_, i) => !keys[i]).map(String).filter(Boolean);
  const rows = table.slice(1).map((r) => {
    const o: Record<string, unknown> = {};
    keys.forEach((k, i) => { if (k) o[k] = r[i] instanceof Date ? (r[i] as Date).toISOString() : r[i] ?? ""; });
    return o;
  });
  return { rows, ignored };
}
