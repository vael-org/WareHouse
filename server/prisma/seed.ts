/**
 * Demo seed: 1 admin, 2 shopkeepers, ~24 products, and ~30 days of realistic
 * historical sales (with matching stock deductions and audit logs, so every
 * number on the dashboard is internally consistent).
 *
 *   npm run db:seed        (idempotent: wipes and re-creates demo data)
 */
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.js";
import { Decimal } from "../src/lib/money.js";

const TAX_RATE = Number(process.env.TAX_RATE ?? 0);

const PRODUCTS: [sku: string, name: string, category: string, unit: string, cost: number, sell: number, stock: number, threshold: number][] = [
  ["EL-1001", "USB-C Charging Cable 1m", "Electronics", "pcs", 1.8, 5.99, 180, 30],
  ["EL-1002", "Wireless Earbuds", "Electronics", "pcs", 14.5, 34.99, 45, 10],
  ["EL-1003", "Power Bank 10000mAh", "Electronics", "pcs", 11.2, 24.99, 38, 10],
  ["EL-1004", "AA Batteries (4-pack)", "Electronics", "pack", 1.6, 3.99, 120, 25],
  ["EL-1005", "LED Desk Lamp", "Electronics", "pcs", 9.0, 21.5, 14, 5],
  ["EL-1006", "Bluetooth Speaker", "Electronics", "pcs", 18.0, 39.99, 9, 8],
  ["GR-2001", "Jasmine Rice 5kg", "Groceries", "bag", 6.2, 9.49, 60, 15],
  ["GR-2002", "Extra Virgin Olive Oil 1L", "Groceries", "bottle", 5.4, 8.99, 40, 10],
  ["GR-2003", "Arabica Coffee Beans 500g", "Groceries", "bag", 7.1, 12.99, 28, 8],
  ["GR-2004", "Green Tea (50 bags)", "Groceries", "box", 2.3, 4.49, 75, 15],
  ["GR-2005", "Instant Noodles (5-pack)", "Groceries", "pack", 1.4, 2.79, 200, 40],
  ["GR-2006", "Honey 500g", "Groceries", "jar", 4.0, 7.49, 6, 8],
  ["BV-3001", "Mineral Water 1.5L", "Beverages", "bottle", 0.35, 0.99, 300, 60],
  ["BV-3002", "Orange Juice 1L", "Beverages", "carton", 1.2, 2.69, 48, 12],
  ["BV-3003", "Energy Drink 250ml", "Beverages", "can", 0.7, 1.89, 140, 30],
  ["BV-3004", "Sparkling Water (6-pack)", "Beverages", "pack", 2.1, 4.29, 3, 10],
  ["HH-4001", "Dish Soap 750ml", "Household", "bottle", 1.1, 2.49, 70, 15],
  ["HH-4002", "Paper Towels (6 rolls)", "Household", "pack", 3.2, 6.49, 35, 10],
  ["HH-4003", "Laundry Detergent 2kg", "Household", "box", 5.5, 10.99, 22, 8],
  ["HH-4004", "Trash Bags (30 pcs)", "Household", "roll", 1.5, 3.29, 0, 10],
  ["PC-5001", "Shampoo 400ml", "Personal Care", "bottle", 2.8, 6.29, 42, 10],
  ["PC-5002", "Toothpaste 150g", "Personal Care", "tube", 1.0, 2.49, 90, 20],
  ["PC-5003", "Hand Sanitizer 500ml", "Personal Care", "bottle", 1.9, 4.49, 33, 10],
  ["ST-6001", "A4 Copy Paper (500 sheets)", "Stationery", "ream", 3.4, 6.99, 50, 12],
];

// Deterministic PRNG so the demo looks the same every time.
let seed = 42;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)];

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to run the demo seed in production (it deletes data)");
  console.log("Clearing existing data...");
  await prisma.stockLog.deleteMany();
  await prisma.refundItem.deleteMany();
  await prisma.refund.deleteMany();
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.shift.deleteMany();
  await prisma.stockCountLine.deleteMany();
  await prisma.stockCount.deleteMany();
  await prisma.priceLog.deleteMany();
  await prisma.purchaseOrderLine.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.product.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.user.deleteMany();
  await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: { shopName: "StockSync Retail", shopkeeperMaxDiscountPercent: 10 } });

  console.log("Creating users...");
  const admin = await prisma.user.create({
    data: { name: "Alex Admin", email: "admin@wms.local", passwordHash: await bcrypt.hash("Admin@1234", 12), role: "ADMIN" },
  });
  const shopkeepers = await Promise.all(
    [
      ["Sam Cashier", "shop@wms.local"],
      ["Jamie Sales", "jamie@wms.local"],
    ].map(async ([name, email]) =>
      prisma.user.create({ data: { name, email, passwordHash: await bcrypt.hash("Shop@1234", 12), role: "SHOPKEEPER" } }),
    ),
  );

  console.log("Creating suppliers and customers...");
  const suppliers: Record<string, number> = {};
  for (const [prefix, name, contactName, phone, leadTimeDays] of [
    ["EL", "BrightTech Distribution", "Nok Srisuk", "02-555-0101", 10],
    ["GR", "Golden Harvest Foods", "Arun Chai", "02-555-0144", 4],
    ["BV", "Golden Harvest Foods", "", "", 4],
    ["HH", "CleanHome Supply Co.", "Mali Wong", "02-555-0190", 7],
    ["PC", "CleanHome Supply Co.", "", "", 7],
    ["ST", "OfficePro Wholesale", "Somchai P.", "02-555-0123", 5],
  ] as const) {
    const existing = await prisma.supplier.findUnique({ where: { name } });
    suppliers[prefix] = (existing ?? (await prisma.supplier.create({ data: { name, contactName: contactName || null, phone: phone || null, leadTimeDays } }))).id;
  }
  const customers = await Promise.all(
    [
      ["Dana Lee", "0812345678"], ["Kittipong R.", "0898765432"], ["Mai Tanaka", "0861112222"],
      ["Omar Haddad", "0823334444"], ["Ploy Charoen", "0845556666"], ["Ben Carter", null],
    ].map(([name, phone]) => prisma.customer.create({ data: { name: name as string, phone: phone as string | null } })),
  );
  // Products bought in packs from the supplier, sold by the piece.
  const PACKS: Record<string, [string, number]> = {
    "EL-1004": ["carton", 24], "GR-2005": ["case", 12], "BV-3001": ["case", 12], "BV-3003": ["tray", 24], "PC-5002": ["box", 12],
  };

  console.log("Planning 30 days of sales history...");
  type Plan = { ts: Date; lines: Map<number, number>; discount: boolean; method: "CASH" | "CARD" | "DIGITAL"; cashier: number };
  const plans: Plan[] = [];
  const soldBySku = new Map<number, number>(); // index into PRODUCTS -> units sold
  for (let day = 30; day >= 0; day--) {
    const salesToday = 6 + Math.floor(rand() * 14) + (day % 7 < 2 ? 6 : 0);
    for (let s = 0; s < salesToday; s++) {
      const ts = new Date(Date.now() - day * 86400_000);
      ts.setHours(8 + Math.floor(rand() * 12), Math.floor(rand() * 60), Math.floor(rand() * 60));
      if (ts > new Date()) continue;
      const lines = new Map<number, number>();
      const nLines = 1 + Math.floor(rand() * 4);
      for (let i = 0; i < nLines; i++) {
        const idx = Math.floor(rand() * PRODUCTS.length);
        const qty = 1 + Math.floor(rand() * 3);
        lines.set(idx, (lines.get(idx) ?? 0) + qty);
        soldBySku.set(idx, (soldBySku.get(idx) ?? 0) + qty);
      }
      plans.push({
        ts, lines, discount: rand() < 0.1,
        method: pick(["CASH", "CASH", "CARD", "CARD", "DIGITAL"] as const),
        cashier: Math.floor(rand() * shopkeepers.length),
      });
    }
  }
  plans.sort((a, b) => +a.ts - +b.ts);

  console.log("Creating products with opening stock...");
  const start = new Date(Date.now() - 31 * 86400_000);
  const products: Awaited<ReturnType<typeof prisma.product.create>>[] = [];
  const stockNow: number[] = [];
  for (const [idx, [sku, name, category, unit, cost, sell, stock, threshold]] of PRODUCTS.entries()) {
    // Opening stock = intended current stock + everything sold since.
    const opening = stock + (soldBySku.get(idx) ?? 0);
    const p = await prisma.product.create({
      data: {
        sku, name, category, unit, costPrice: cost, sellingPrice: sell, stockQuantity: stock, lowStockThreshold: threshold,
        supplierId: suppliers[sku.slice(0, 2)],
        ...(PACKS[sku] && { purchaseUnit: PACKS[sku][0], unitsPerPurchaseUnit: PACKS[sku][1] }),
      },
    });
    await prisma.stockLog.create({
      data: {
        productId: p.id, actionType: "PURCHASE_ADD", quantityChanged: opening, stockAfter: opening,
        costPriceAtTime: p.costPrice, performedByUserId: admin.id, note: "Opening stock", timestamp: start,
      },
    });
    products.push(p);
    stockNow.push(opening);
  }

  console.log(`Writing ${plans.length} historical sales...`);
  for (const [n, plan] of plans.entries()) {
    let subtotal = new Decimal(0), cost = new Decimal(0);
    const items = [...plan.lines].map(([idx, qty]) => {
      const p = products[idx];
      subtotal = subtotal.add(p.sellingPrice.mul(qty));
      cost = cost.add(p.costPrice.mul(qty));
      return { idx, productId: p.id, quantitySold: qty, unitSellingPrice: p.sellingPrice, unitCostPrice: p.costPrice };
    });
    const discount = plan.discount ? subtotal.mul(0.05).toDecimalPlaces(2) : new Decimal(0);
    const net = subtotal.sub(discount);
    const tax = net.mul(TAX_RATE).toDecimalPlaces(2);
    const invoiceNumber = `INV-${plan.ts.toISOString().slice(0, 10).replaceAll("-", "")}-${String(n + 1).padStart(6, "0")}`;
    const cashier = shopkeepers[plan.cashier];

    await prisma.sale.create({
      data: {
        id: n + 1, invoiceNumber, shopkeeperId: cashier.id, customerId: n % 6 === 0 ? customers[n % customers.length].id : null, subtotal, discountAmount: discount, taxAmount: tax,
        totalSellingAmount: net.add(tax), totalCostAmount: cost, totalProfit: net.sub(cost),
        paymentMethod: plan.method, createdAt: plan.ts,
        items: { create: items.map(({ idx: _i, ...it }) => it) },
        stockLogs: {
          create: items.map((it) => {
            stockNow[it.idx] -= it.quantitySold;
            return {
              productId: it.productId, actionType: "SALE_DEDUCT" as const, quantityChanged: -it.quantitySold,
              stockAfter: stockNow[it.idx], costPriceAtTime: it.unitCostPrice, performedByUserId: cashier.id,
              note: `Sale ${invoiceNumber}`, timestamp: plan.ts,
            };
          }),
        },
      },
    });
  }

  console.log("Creating an open purchase order for low-stock goods...");
  const low = products.filter((p) => p.stockQuantity <= p.lowStockThreshold && p.supplierId === suppliers.BV);
  if (low.length) {
    const po = await prisma.purchaseOrder.create({
      data: {
        poNumber: "PENDING", supplierId: suppliers.BV, status: "ORDERED", orderedAt: new Date(), createdById: admin.id,
        expectedDate: new Date(Date.now() + 3 * 86400_000), notes: "Weekly beverages order",
        lines: { create: low.map((p) => ({ productId: p.id, quantityOrdered: 48, unitCost: p.costPrice })) },
      },
    });
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: { poNumber: `PO-${po.createdAt.toISOString().slice(0, 10).replaceAll("-", "")}-${String(po.id).padStart(6, "0")}` },
    });
  }

  // Keep the sequence ahead of the seeded invoice numbers.
  await prisma.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('sales','id'), (SELECT MAX(id) FROM sales))`);

  console.log(`Done. ${products.length} products, ${plans.length} historical sales.`);
  console.log("Login: admin@wms.local / Admin@1234   |   shop@wms.local / Shop@1234");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
