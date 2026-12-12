import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import bcrypt from "bcryptjs";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";

const app = createApp();
let adminToken: string;
let shopToken: string;
let shop2Token: string;
let shopId: number;

async function login(email: string, password: string) {
  const res = await request(app).post("/api/auth/login").send({ email, password, returnToken: true });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

/** Fails if any cost/profit data appears anywhere in a response body. */
function expectNoCostData(body: unknown) {
  const text = JSON.stringify(body);
  expect(text).not.toMatch(/cost/i);
  expect(text).not.toMatch(/profit/i);
  expect(text).not.toMatch(/margin/i);
  expect(text).not.toMatch(/cogs/i);
}

async function makeProduct(
  overrides: Partial<{ sku: string; stockQuantity: number; costPrice: number; sellingPrice: number; lowStockThreshold: number; supplierId: number; unit: string; purchaseUnit: string; unitsPerPurchaseUnit: number }> = {},
) {
  return prisma.product.create({
    data: {
      sku: overrides.sku ?? `T-${Math.random().toString(36).slice(2, 10)}`,
      name: "Test Widget",
      category: "Testing",
      costPrice: overrides.costPrice ?? 4,
      sellingPrice: overrides.sellingPrice ?? 10,
      stockQuantity: overrides.stockQuantity ?? 20,
      lowStockThreshold: overrides.lowStockThreshold ?? 5,
      supplierId: overrides.supplierId,
      unit: overrides.unit,
      purchaseUnit: overrides.purchaseUnit,
      unitsPerPurchaseUnit: overrides.unitsPerPurchaseUnit,
    },
  });
}

async function clearTables() {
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
  await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: { shopkeeperMaxDiscountPercent: 10 } });
}

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

async function openShift(token: string, openingFloat = 100) {
  const res = await request(app).post("/api/shifts/open").set(as(token)).send({ openingFloat });
  expect(res.status).toBe(201);
  return res.body.shift.id as number;
}

async function sell(token: string, items: { productId: number; quantity: number }[], extra: Record<string, unknown> = {}) {
  return request(app).post("/api/sales").set(as(token)).send({ items, paymentMethod: "CASH", ...extra });
}

beforeAll(async () => {
  // Safety: this suite deletes rows, so it must only ever see the *_test database.
  expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/_test$/);
  await clearTables();
  await prisma.user.deleteMany();
  const hash = await bcrypt.hash("Password123", 4);
  await prisma.user.create({ data: { name: "Admin", email: "admin@test.local", passwordHash: hash, role: "ADMIN" } });
  const shop = await prisma.user.create({ data: { name: "Shop", email: "shop@test.local", passwordHash: hash, role: "SHOPKEEPER" } });
  await prisma.user.create({ data: { name: "Shop2", email: "shop2@test.local", passwordHash: hash, role: "SHOPKEEPER" } });
  shopId = shop.id;
  adminToken = await login("admin@test.local", "Password123");
  shopToken = await login("shop@test.local", "Password123");
  shop2Token = await login("shop2@test.local", "Password123");
});

beforeEach(async () => {
  await clearTables();
  // Every seller works inside an open shift.
  await openShift(adminToken);
  await openShift(shopToken);
  await openShift(shop2Token);
});

describe("Authentication & RBAC", () => {
  it("rejects requests without a token", async () => {
    expect((await request(app).get("/api/catalog")).status).toBe(401);
  });

  it("rejects bad credentials with a generic message", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "shop@test.local", password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid email or password");
  });

  it.each([
    ["get", "/api/admin/products"],
    ["get", "/api/admin/products/low-stock"],
    ["post", "/api/admin/products"],
    ["get", "/api/admin/stock-logs"],
    ["get", "/api/admin/reports/summary?from=2020-01-01&to=2030-01-01"],
    ["get", "/api/admin/users"],
  ] as const)("forbids SHOPKEEPER from %s %s", async (method, url) => {
    const res = await request(app)[method](url).set("Authorization", `Bearer ${shopToken}`).send({});
    expect(res.status).toBe(403);
    expectNoCostData(res.body);
  });

  it("immediately rejects a token belonging to a deactivated user", async () => {
    const u = await prisma.user.create({
      data: { name: "Temp", email: "temp@test.local", passwordHash: await bcrypt.hash("Password123", 4), role: "SHOPKEEPER" },
    });
    const token = await login("temp@test.local", "Password123");
    await request(app).patch(`/api/admin/users/${u.id}`).set("Authorization", `Bearer ${adminToken}`).send({ isActive: false }).expect(200);
    expect((await request(app).get("/api/catalog").set("Authorization", `Bearer ${token}`)).status).toBe(401);
  });
});

describe("Cost price is never exposed to SHOPKEEPER", () => {
  it("catalog has selling price but no cost fields", async () => {
    await makeProduct();
    const res = await request(app).get("/api/catalog").set("Authorization", `Bearer ${shopToken}`);
    expect(res.status).toBe(200);
    expect(res.body.products[0].sellingPrice).toBe(10);
    expectNoCostData(res.body);
  });

  it("checkout response and receipt contain no cost/profit", async () => {
    const p = await makeProduct();
    const sale = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: p.id, quantity: 2 }], paymentMethod: "CASH" });
    expect(sale.status).toBe(201);
    expectNoCostData(sale.body);

    const receipt = await request(app).get(`/api/sales/${sale.body.sale.id}`).set("Authorization", `Bearer ${shopToken}`);
    expect(receipt.status).toBe(200);
    expectNoCostData(receipt.body);

    const list = await request(app).get("/api/sales").set("Authorization", `Bearer ${shopToken}`);
    expectNoCostData(list.body);
  });

  it("admin DOES receive cost and profit", async () => {
    const p = await makeProduct();
    const res = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ items: [{ productId: p.id, quantity: 2 }], paymentMethod: "CARD" });
    expect(res.body.sale.totalCostAmount).toBe(8);
    expect(res.body.sale.totalProfit).toBe(12);
  });

  it("a shopkeeper cannot open another shopkeeper's receipt", async () => {
    const p = await makeProduct();
    const sale = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "CASH" });
    const res = await request(app).get(`/api/sales/${sale.body.sale.id}`).set("Authorization", `Bearer ${shop2Token}`);
    expect(res.status).toBe(404);
  });
});

describe("Atomic checkout", () => {
  it("deducts stock, records sale + items + SALE_DEDUCT log, computes tax", async () => {
    const p = await makeProduct({ stockQuantity: 20, costPrice: 4, sellingPrice: 10 });
    const res = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: p.id, quantity: 3 }, { productId: p.id, quantity: 2 }], paymentMethod: "CASH", discountAmount: 5, amountTendered: 100 });
    expect(res.status).toBe(201);
    const s = res.body.sale;
    expect(s.invoiceNumber).toMatch(/^INV-\d{8}-\d{6}$/);
    expect(s.items).toHaveLength(1); // duplicate lines merged
    expect(s.subtotal).toBe(50);
    expect(s.discountAmount).toBe(5);
    expect(s.taxAmount).toBe(3.15); // 45 * 7%
    expect(s.totalSellingAmount).toBe(48.15);
    expect(s.changeDue).toBe(51.85);

    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity).toBe(15);
    const dbSale = await prisma.sale.findUniqueOrThrow({ where: { id: s.id } });
    expect(Number(dbSale.totalCostAmount)).toBe(20);
    expect(Number(dbSale.totalProfit)).toBe(25); // (50 - 5) - 20
    expect(dbSale.shopkeeperId).toBe(shopId);
    const logs = await prisma.stockLog.findMany({ where: { saleId: s.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actionType: "SALE_DEDUCT", quantityChanged: -5, stockAfter: 15 });
  });

  it("ignores client-supplied prices", async () => {
    const p = await makeProduct({ sellingPrice: 10 });
    const res = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: p.id, quantity: 1, unitSellingPrice: 0.01 }], paymentMethod: "CASH" });
    expect(res.body.sale.subtotal).toBe(10);
  });

  it("rejects overselling with 409 and rolls back every line", async () => {
    const a = await makeProduct({ stockQuantity: 10 });
    const b = await makeProduct({ stockQuantity: 1 });
    const res = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: a.id, quantity: 5 }, { productId: b.id, quantity: 2 }], paymentMethod: "CASH" });
    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({ productId: b.id, requested: 2, available: 1 });
    // product A must NOT have been decremented
    expect((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stockQuantity).toBe(10);
    expect(await prisma.sale.count()).toBe(0);
    expect(await prisma.stockLog.count()).toBe(0);
  });

  it("never oversells under concurrent checkouts", async () => {
    const p = await makeProduct({ stockQuantity: 5 });
    const results = await Promise.all(
      Array.from({ length: 12 }, () =>
        request(app)
          .post("/api/sales")
          .set("Authorization", `Bearer ${shopToken}`)
          .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "CASH" }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity).toBe(0);
    expect(await prisma.sale.count()).toBe(5);
  });

  it("rejects a discount larger than the subtotal and insufficient cash", async () => {
    const p = await makeProduct();
    const auth = { Authorization: `Bearer ${shopToken}` };
    const items = [{ productId: p.id, quantity: 1 }];
    expect((await request(app).post("/api/sales").set(auth).send({ items, paymentMethod: "CASH", discountAmount: 11 })).status).toBe(400);
    expect((await request(app).post("/api/sales").set(auth).send({ items, paymentMethod: "CASH", amountTendered: 5 })).status).toBe(400);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity).toBe(20);
  });

  it("cannot sell archived products", async () => {
    const p = await makeProduct();
    await prisma.product.update({ where: { id: p.id }, data: { isActive: false } });
    const res = await request(app)
      .post("/api/sales")
      .set("Authorization", `Bearer ${shopToken}`)
      .send({ items: [{ productId: p.id, quantity: 1 }], paymentMethod: "CASH" });
    expect(res.status).toBe(400);
  });
});

describe("Admin warehouse operations", () => {
  const auth = () => ({ Authorization: `Bearer ${adminToken}` });

  it("creates a product with initial stock and logs it", async () => {
    const res = await request(app).post("/api/admin/products").set(auth()).send({
      sku: "NEW-1", name: "New", category: "Cat", initialQuantity: 50, costPrice: 2.5, sellingPrice: 4,
    });
    expect(res.status).toBe(201);
    expect(res.body.product).toMatchObject({ stockQuantity: 50, costPrice: 2.5, unitProfit: 1.5, marginPercent: 37.5 });
    const logs = await prisma.stockLog.findMany({ where: { productId: res.body.product.id } });
    expect(logs[0]).toMatchObject({ actionType: "PURCHASE_ADD", quantityChanged: 50 });
  });

  it("rejects duplicate SKUs with 409", async () => {
    await makeProduct({ sku: "DUP" });
    const res = await request(app).post("/api/admin/products").set(auth()).send({
      sku: "DUP", name: "X", category: "C", costPrice: 1, sellingPrice: 2,
    });
    expect(res.status).toBe(409);
  });

  it("does not allow editing stock directly via PUT", async () => {
    const p = await makeProduct({ stockQuantity: 20 });
    await request(app).put(`/api/admin/products/${p.id}`).set(auth()).send({ stockQuantity: 999, name: "Renamed" }).expect(200);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.stockQuantity).toBe(20);
    expect(after.name).toBe("Renamed");
  });

  it("restock increases stock, re-averages cost and logs both", async () => {
    const p = await makeProduct({ stockQuantity: 20, costPrice: 4 });
    const res = await request(app).post(`/api/admin/products/${p.id}/restock`).set(auth()).send({ quantity: 30, unitCostPrice: 4.5 });
    // weighted average: (20 x 4 + 30 x 4.5) / 50 = 4.3
    expect(res.body.product).toMatchObject({ stockQuantity: 50, costPrice: 4.3 });
    const log = await prisma.stockLog.findFirstOrThrow({ where: { productId: p.id } });
    expect(Number(log.costPriceAtTime)).toBe(4.5); // the purchase cost is what gets logged
    expect(log.stockAfter).toBe(50);
    const price = await prisma.priceLog.findFirstOrThrow({ where: { productId: p.id } });
    expect(price).toMatchObject({ field: "COST", source: "RESTOCK" });
    expect([Number(price.oldValue), Number(price.newValue)]).toEqual([4, 4.3]);
  });

  it("damage adjustment requires a reason and cannot go below zero", async () => {
    const p = await makeProduct({ stockQuantity: 3 });
    expect((await request(app).post(`/api/admin/products/${p.id}/adjust`).set(auth()).send({ type: "DAMAGE_ADJUSTMENT", quantity: 1 })).status).toBe(400);
    expect((await request(app).post(`/api/admin/products/${p.id}/adjust`).set(auth()).send({ type: "DAMAGE_ADJUSTMENT", quantity: 4, note: "Broken" })).status).toBe(409);
    const ok = await request(app).post(`/api/admin/products/${p.id}/adjust`).set(auth()).send({ type: "DAMAGE_ADJUSTMENT", quantity: 2, note: "Water damage" });
    expect(ok.body.product.stockQuantity).toBe(1);
  });

  it("low-stock endpoint returns items at or below threshold", async () => {
    await makeProduct({ stockQuantity: 5 }); // threshold 5 -> low
    await makeProduct({ stockQuantity: 6 });
    const res = await request(app).get("/api/admin/products/low-stock").set(auth());
    expect(res.body.count).toBe(1);
  });

  it("report summary totals match sales", async () => {
    const p = await makeProduct({ costPrice: 4, sellingPrice: 10 });
    await request(app).post("/api/sales").set("Authorization", `Bearer ${shopToken}`).send({ items: [{ productId: p.id, quantity: 3 }], paymentMethod: "CASH" });
    const from = new Date(Date.now() - 86400_000).toISOString();
    const to = new Date(Date.now() + 86400_000).toISOString();
    const res = await request(app).get(`/api/admin/reports/summary`).query({ from, to, groupBy: "day", tz: "Asia/Bangkok" }).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ salesCount: 1, revenue: 30, cogs: 12, netProfit: 18, marginPercent: 60, taxCollected: 2.1 });
    expect(res.body.inventory.costValue).toBe(17 * 4);
    expect(res.body.series).toHaveLength(1);
    expect(res.body.topProducts[0]).toMatchObject({ quantity: 3, revenue: 30, profit: 18 });
  });
});

// ===========================================================================
// Recommended next functions (items 1-14, 17, 18)
// ===========================================================================

describe("Session cookie + CSRF (item 17)", () => {
  it("login sets an httpOnly session cookie and returns no token unless asked", async () => {
    const res = await request(app).post("/api/auth/login").send({ email: "shop@test.local", password: "Password123" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeUndefined();
    const cookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    const session = cookies.find((c) => c.startsWith("wms_session="))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Strict/i);
    expect(cookies.find((c) => c.startsWith("wms_csrf="))).not.toMatch(/HttpOnly/i);
  });

  it("cookie sessions can read, but writes need the matching CSRF header", async () => {
    const agent = request.agent(app);
    const login = await agent.post("/api/auth/login").send({ email: "shop2@test.local", password: "Password123" });
    const csrf = login.body.csrfToken as string;
    expect((await agent.get("/api/catalog")).status).toBe(200);
    const p = await makeProduct();
    const body = { items: [{ productId: p.id, quantity: 1 }], paymentMethod: "CARD" };
    expect((await agent.post("/api/sales").send(body)).status).toBe(403);
    expect((await agent.post("/api/sales").set("X-CSRF-Token", "forged").send(body)).status).toBe(403);
    expect((await agent.post("/api/sales").set("X-CSRF-Token", csrf).send(body)).status).toBe(201);
    await agent.post("/api/auth/logout").set("X-CSRF-Token", csrf);
  });
});

describe("Shifts and cash drawer (item 9)", () => {
  it("refuses to sell without an open shift", async () => {
    await prisma.shift.updateMany({ where: { status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
    const p = await makeProduct();
    const res = await sell(shopToken, [{ productId: p.id, quantity: 1 }]);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/open a shift/i);
  });

  it("allows only one open shift per user", async () => {
    expect((await request(app).post("/api/shifts/open").set(as(shopToken)).send({ openingFloat: 0 })).status).toBe(409);
  });

  it("closing computes expected cash and the counted difference (Z-report)", async () => {
    const p = await makeProduct({ sellingPrice: 10 });
    await sell(shopToken, [{ productId: p.id, quantity: 2 }]); // cash 21.40 incl 7% tax
    await sell(shopToken, [{ productId: p.id, quantity: 1 }], { paymentMethod: "CARD" }); // card 10.70
    const close = await request(app).post("/api/shifts/current/close").set(as(shopToken)).send({ countedCash: 120 });
    expect(close.status).toBe(200);
    expect(close.body.shift).toMatchObject({
      status: "CLOSED", openingFloat: 100, salesCount: 2, grossTakings: 32.1, expectedCash: 121.4, countedCash: 120, cashDifference: -1.4,
    });
    expectNoCostData(close.body);
    const report = await request(app).get(`/api/shifts/${close.body.shift.id}/report`).set(as(shop2Token));
    expect(report.status).toBe(404); // another cashier's drawer
  });
});

describe("Per-role discount ceiling (item 10)", () => {
  it("caps shopkeepers at the configured percent; admins are unlimited", async () => {
    const p = await makeProduct({ sellingPrice: 100 });
    expect((await sell(shopToken, [{ productId: p.id, quantity: 1 }], { discountPercent: 15 })).status).toBe(403);
    expect((await sell(shopToken, [{ productId: p.id, quantity: 1 }], { discountAmount: 10 })).status).toBe(201);
    expect((await sell(adminToken, [{ productId: p.id, quantity: 1 }], { discountPercent: 50 })).status).toBe(201);
    await request(app).put("/api/settings").set(as(adminToken)).send({ shopkeeperMaxDiscountPercent: 20 }).expect(200);
    expect((await sell(shopToken, [{ productId: p.id, quantity: 1 }], { discountPercent: 15 })).status).toBe(201);
    expect((await request(app).put("/api/settings").set(as(shopToken)).send({ shopkeeperMaxDiscountPercent: 100 })).status).toBe(403);
  });
});

describe("Void a sale (item 2)", () => {
  it("restores stock, marks the sale void and removes it from reports", async () => {
    const p = await makeProduct({ stockQuantity: 10 });
    const sale = (await sell(shopToken, [{ productId: p.id, quantity: 3 }])).body.sale;
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(shopToken)).send({})).status).toBe(400); // reason required
    const res = await request(app).post(`/api/sales/${sale.id}/void`).set(as(shopToken)).send({ reason: "Wrong item scanned" });
    expect(res.status).toBe(200);
    expect(res.body.sale).toMatchObject({ status: "VOIDED", voidReason: "Wrong item scanned" });
    expectNoCostData(res.body);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity).toBe(10);
    expect(await prisma.stockLog.count({ where: { saleId: sale.id, actionType: "VOID_RESTOCK" } })).toBe(1);
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(adminToken)).send({ reason: "again" })).status).toBe(409);

    const from = new Date(Date.now() - 86400_000).toISOString(), to = new Date(Date.now() + 86400_000).toISOString();
    const rep = await request(app).get("/api/admin/reports/summary").query({ from, to }).set(as(adminToken));
    expect(rep.body.totals).toMatchObject({ salesCount: 0, revenue: 0, voidedCount: 1 });
  });

  it("shopkeepers cannot void other people's sales or sales from a closed shift", async () => {
    const p = await makeProduct();
    const sale = (await sell(shopToken, [{ productId: p.id, quantity: 1 }])).body.sale;
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(shop2Token)).send({ reason: "nope" })).status).toBe(404);
    await request(app).post("/api/shifts/current/close").set(as(shopToken)).send({ countedCash: 0 }).expect(200);
    await openShift(shopToken);
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(shopToken)).send({ reason: "late" })).status).toBe(403);
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(adminToken)).send({ reason: "admin fix" })).status).toBe(200);
  });
});

describe("Refunds linked to a sale (item 1)", () => {
  it("partial then final refund reverse revenue, tax and COGS exactly", async () => {
    const a = await makeProduct({ sellingPrice: 10, costPrice: 4, stockQuantity: 20 });
    const b = await makeProduct({ sellingPrice: 5, costPrice: 1, stockQuantity: 20 });
    // subtotal 35, discount 3.50 (10%), net 31.50, tax 2.21, total 33.71, cost 13
    const sale = (await sell(shopToken, [{ productId: a.id, quantity: 3 }, { productId: b.id, quantity: 1 }], { discountPercent: 10 })).body.sale;
    const itemA = sale.items.find((i: { productId: number }) => i.productId === a.id);
    const itemB = sale.items.find((i: { productId: number }) => i.productId === b.id);

    expect((await request(app).post(`/api/sales/${sale.id}/refunds`).set(as(shopToken)).send({ reason: "x", items: [] })).status).toBe(403);

    const r1 = await request(app).post(`/api/sales/${sale.id}/refunds`).set(as(adminToken))
      .send({ reason: "Faulty", items: [{ saleItemId: itemA.id, quantity: 1, restock: false }] });
    expect(r1.status).toBe(201);
    expect(r1.body.sale.refunds[0]).toMatchObject({ netAmount: 9, taxAmount: 0.63, totalAmount: 9.63, costAmount: 4, profitAmount: 5 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stockQuantity).toBe(17); // not restocked

    expect((await request(app).post(`/api/sales/${sale.id}/refunds`).set(as(adminToken))
      .send({ reason: "too many", items: [{ saleItemId: itemA.id, quantity: 3 }] })).status).toBe(409);

    const r2 = await request(app).post(`/api/sales/${sale.id}/refunds`).set(as(adminToken))
      .send({ reason: "Changed mind", items: [{ saleItemId: itemA.id, quantity: 2 }, { saleItemId: itemB.id, quantity: 1 }] });
    expect(r2.status).toBe(201);
    const refunds = r2.body.sale.refunds as { netAmount: number; taxAmount: number; totalAmount: number; costAmount: number }[];
    const sum = (k: "netAmount" | "taxAmount" | "totalAmount" | "costAmount") => Math.round(refunds.reduce((x, r) => x + r[k], 0) * 100) / 100;
    expect([sum("netAmount"), sum("taxAmount"), sum("totalAmount"), sum("costAmount")]).toEqual([31.5, 2.21, 33.71, 13]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: a.id } })).stockQuantity).toBe(19);
    expect(await prisma.stockLog.count({ where: { actionType: "REFUND_RESTOCK" } })).toBe(2);

    const from = new Date(Date.now() - 86400_000).toISOString(), to = new Date(Date.now() + 86400_000).toISOString();
    const rep = await request(app).get("/api/admin/reports/summary").query({ from, to }).set(as(adminToken));
    expect(rep.body.totals).toMatchObject({ salesCount: 1, refundsCount: 2, revenue: 0, cogs: 0, netProfit: 0, taxCollected: 0, refundsTotal: 33.71 });

    const receipt = await request(app).get(`/api/sales/${sale.id}`).set(as(shopToken));
    expect(receipt.body.sale.refundedAmount).toBe(33.71);
    expectNoCostData(receipt.body);
    expect((await request(app).post(`/api/sales/${sale.id}/void`).set(as(adminToken)).send({ reason: "nope" })).status).toBe(409);
  });

  it("cash refunds come out of the processing admin's drawer", async () => {
    const p = await makeProduct({ sellingPrice: 10 });
    const sale = (await sell(shopToken, [{ productId: p.id, quantity: 1 }])).body.sale;
    await request(app).post(`/api/sales/${sale.id}/refunds`).set(as(adminToken))
      .send({ reason: "Return", items: [{ saleItemId: sale.items[0].id, quantity: 1 }] }).expect(201);
    const adminShift = await request(app).get("/api/shifts/current").set(as(adminToken));
    expect(adminShift.body.shift).toMatchObject({ cashRefunds: 10.7, expectedCash: 89.3 });
  });
});

describe("Stock-take (item 3)", () => {
  it("sets stock to the counted figure and logs the differences", async () => {
    const a = await makeProduct({ stockQuantity: 10 });
    const b = await makeProduct({ stockQuantity: 5 });
    const c = await makeProduct({ stockQuantity: 8, costPrice: 2 });
    const res = await request(app).post("/api/admin/stock-counts").set(as(adminToken)).send({
      note: "Aisle 3",
      lines: [{ productId: a.id, countedQuantity: 7 }, { productId: b.id, countedQuantity: 5 }, { productId: c.id, countedQuantity: 9 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.count).toMatchObject({ linesCounted: 3, linesChanged: 2, netUnits: -2, valueChange: -10 });
    const stock = await prisma.product.findMany({ where: { id: { in: [a.id, b.id, c.id] } }, orderBy: { id: "asc" } });
    expect(stock.map((p) => p.stockQuantity)).toEqual([7, 5, 9]);
    expect(Number(stock[2].costPrice)).toBe(2); // found units don't move the average cost
    const logs = await prisma.stockLog.findMany({ where: { actionType: "COUNT_ADJUSTMENT" }, orderBy: { productId: "asc" } });
    expect(logs.map((l) => l.quantityChanged)).toEqual([-3, 1]);
  });
});

describe("Price change history (item 5)", () => {
  it("logs selling and cost edits made in the product form", async () => {
    const p = await makeProduct({ sellingPrice: 10, costPrice: 4 });
    await request(app).put(`/api/admin/products/${p.id}`).set(as(adminToken)).send({ sellingPrice: 12, name: "Renamed" }).expect(200);
    await request(app).put(`/api/admin/products/${p.id}`).set(as(adminToken)).send({ name: "Renamed again" }).expect(200);
    const res = await request(app).get(`/api/admin/products/${p.id}/price-logs`).set(as(adminToken));
    expect(res.body.logs).toHaveLength(1);
    expect(res.body.logs[0]).toMatchObject({ field: "SELLING", oldValue: 10, newValue: 12, source: "PRODUCT_EDIT", changedBy: "Admin" });
  });
});

describe("Suppliers, purchase orders and reordering (items 6-8)", () => {
  it("runs a PO from draft through partial and final receipt", async () => {
    const sup = (await request(app).post("/api/admin/suppliers").set(as(adminToken)).send({ name: "Acme Wholesale", leadTimeDays: 5 })).body.supplier;
    const p = await makeProduct({ stockQuantity: 10, costPrice: 4, supplierId: sup.id });
    const po = (await request(app).post("/api/admin/purchase-orders").set(as(adminToken))
      .send({ supplierId: sup.id, lines: [{ productId: p.id, quantityOrdered: 20, unitCost: 5 }] })).body.purchaseOrder;
    expect(po).toMatchObject({ status: "DRAFT", totalCost: 100 });
    expect(po.poNumber).toMatch(/^PO-\d{8}-\d{6}$/);

    expect((await request(app).post(`/api/admin/purchase-orders/${po.id}/receive`).set(as(adminToken))
      .send({ lines: [{ lineId: po.lines[0].id, quantity: 5 }] })).status).toBe(409); // not ordered yet
    await request(app).post(`/api/admin/purchase-orders/${po.id}/order`).set(as(adminToken)).expect(200);

    const list = await request(app).get("/api/admin/products").set(as(adminToken));
    expect(list.body.products[0].onOrder).toBe(20);

    const r1 = await request(app).post(`/api/admin/purchase-orders/${po.id}/receive`).set(as(adminToken))
      .send({ lines: [{ lineId: po.lines[0].id, quantity: 10 }] });
    expect(r1.body.purchaseOrder).toMatchObject({ status: "PARTIALLY_RECEIVED" });
    let prod = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect([prod.stockQuantity, Number(prod.costPrice)]).toEqual([20, 4.5]); // (10x4 + 10x5)/20

    expect((await request(app).post(`/api/admin/purchase-orders/${po.id}/receive`).set(as(adminToken))
      .send({ lines: [{ lineId: po.lines[0].id, quantity: 11 }] })).status).toBe(409); // over-receive
    expect((await request(app).post(`/api/admin/purchase-orders/${po.id}/cancel`).set(as(adminToken))).status).toBe(409);

    const r2 = await request(app).post(`/api/admin/purchase-orders/${po.id}/receive`).set(as(adminToken))
      .send({ lines: [{ lineId: po.lines[0].id, quantity: 10 }] });
    expect(r2.body.purchaseOrder.status).toBe("CLOSED");
    prod = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect(prod.stockQuantity).toBe(30);
    expect(await prisma.stockLog.count({ where: { purchaseOrderId: po.id, actionType: "PURCHASE_ADD" } })).toBe(2);
  });

  it("partial updates leave unsent defaulted fields alone", async () => {
    const sup = await prisma.supplier.create({ data: { name: "Slow Boat", leadTimeDays: 30 } });
    await request(app).put(`/api/admin/suppliers/${sup.id}`).set(as(adminToken)).send({ isActive: false }).expect(200);
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: sup.id } })).leadTimeDays).toBe(30);

    const p = await makeProduct({ unit: "kg", lowStockThreshold: 3, purchaseUnit: "sack", unitsPerPurchaseUnit: 25 });
    await request(app).put(`/api/admin/products/${p.id}`).set(as(adminToken)).send({ isActive: false }).expect(200);
    const after = await prisma.product.findUniqueOrThrow({ where: { id: p.id } });
    expect([after.isActive, after.unit, after.lowStockThreshold, after.unitsPerPurchaseUnit]).toEqual([false, "kg", 3, 25]);
  });

  it("suggests reorder quantities from sales velocity, lead time and stock on order", async () => {
    const sup = await prisma.supplier.create({ data: { name: "Fast Foods", leadTimeDays: 2 } });
    const low = await makeProduct({ stockQuantity: 3, lowStockThreshold: 5, supplierId: sup.id });
    await makeProduct({ stockQuantity: 50, lowStockThreshold: 5 }); // healthy - not suggested
    const res = await request(app).get("/api/admin/reorder-suggestions").set(as(adminToken));
    expect(res.body.groups).toHaveLength(1);
    expect(res.body.groups[0].supplier.name).toBe("Fast Foods");
    expect(res.body.groups[0].items[0]).toMatchObject({ productId: low.id, suggestedQuantity: 7 }); // target 2x5=10, minus 3
  });
});

describe("Customers (item 11)", () => {
  it("attaches a customer to a sale and builds their history", async () => {
    const c = await request(app).post("/api/customers").set(as(shopToken)).send({ name: "Dana Lee", phone: "081-234-5678" });
    expect(c.status).toBe(201);
    expect(c.body.customer.phone).toBe("0812345678");
    const p = await makeProduct({ sellingPrice: 10 });
    expect((await sell(shopToken, [{ productId: p.id, quantity: 2 }], { customerId: c.body.customer.id })).status).toBe(201);
    const found = await request(app).get("/api/customers").query({ search: "5678" }).set(as(shopToken));
    expect(found.body.customers[0]).toMatchObject({ name: "Dana Lee", visits: 1, totalSpent: 21.4 });
    const profile = await request(app).get(`/api/customers/${c.body.customer.id}`).set(as(shopToken));
    expect(profile.body.sales).toHaveLength(1);
    expectNoCostData(profile.body);
  });
});

describe("Images, import and export (items 12-14)", () => {
  it("stores a product image and serves it publicly with caching", async () => {
    const p = await makeProduct();
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const up = await request(app).put(`/api/admin/products/${p.id}/image`).set(as(adminToken)).send({ dataUrl: `data:image/png;base64,${png}` });
    expect(up.status).toBe(200);
    const catalog = await request(app).get("/api/catalog").set(as(shopToken));
    const url = catalog.body.products[0].imageUrl as string;
    expect(url).toMatch(/^\/api\/product-images\/\d+\?v=\d+$/);
    const img = await request(app).get(url);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["cache-control"]).toMatch(/immutable/);
    expect((await request(app).put(`/api/admin/products/${p.id}/image`).set(as(adminToken)).send({ dataUrl: "data:text/html;base64,PGI+" })).status).toBe(400);
  });

  it("imports products all-or-nothing, upserting by SKU", async () => {
    await makeProduct({ sku: "EXIST-1", sellingPrice: 10, stockQuantity: 4 });
    const rows = [
      { sku: "NEW-1", name: "New thing", category: "Imported", costPrice: "2.50", sellingPrice: "4", quantity: "12", supplier: "Import Co" },
      { sku: "EXIST-1", name: "Existing renamed", category: "Testing", costPrice: 4, sellingPrice: 11, quantity: 99 },
    ];
    const bad = await request(app).post("/api/admin/import/products").set(as(adminToken)).send({ rows: [...rows, { sku: "", name: "x" }], dryRun: false });
    expect(bad.status).toBe(400);
    expect(bad.body.errors[0].line).toBe(4);
    expect(await prisma.product.count()).toBe(1);

    const words = await request(app).post("/api/admin/import/products").set(as(adminToken))
      .send({ rows: [{ sku: "W-1", name: "W", category: "C", costPrice: "abc", sellingPrice: "$1,299.50" }], dryRun: true });
    expect(words.body.errors).toHaveLength(1);
    expect(words.body.errors[0].message).toMatch(/costPrice/);

    const dry = await request(app).post("/api/admin/import/products").set(as(adminToken)).send({ rows, dryRun: true });
    expect(dry.body).toMatchObject({ applied: false, create: 1, update: 1, stockIgnored: 1 });
    const ok = await request(app).post("/api/admin/import/products").set(as(adminToken)).send({ rows, dryRun: false });
    expect(ok.body.applied).toBe(true);
    const existing = await prisma.product.findUniqueOrThrow({ where: { sku: "EXIST-1" } });
    expect([existing.name, existing.stockQuantity, Number(existing.sellingPrice)]).toEqual(["Existing renamed", 4, 11]);
    const created = await prisma.product.findUniqueOrThrow({ where: { sku: "NEW-1" }, include: { supplier: true } });
    expect([created.stockQuantity, created.supplier?.name]).toEqual([12, "Import Co"]);
    expect(await prisma.priceLog.count({ where: { source: "IMPORT" } })).toBe(1);
  });

  it("exports CSV files for admins only", async () => {
    await makeProduct({ sku: "CSV-1" });
    const res = await request(app).get("/api/admin/export/products.csv").set(as(adminToken));
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.text).toContain("sku,name,category");
    expect(res.text).toContain("CSV-1");
    expect((await request(app).get("/api/admin/export/sales.csv").set(as(shopToken))).status).toBe(403);
  });
});
