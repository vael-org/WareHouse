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
  const res = await request(app).post("/api/auth/login").send({ email, password });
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

async function makeProduct(overrides: Partial<{ sku: string; stockQuantity: number; costPrice: number; sellingPrice: number }> = {}) {
  return prisma.product.create({
    data: {
      sku: overrides.sku ?? `T-${Math.random().toString(36).slice(2, 10)}`,
      name: "Test Widget",
      category: "Testing",
      costPrice: overrides.costPrice ?? 4,
      sellingPrice: overrides.sellingPrice ?? 10,
      stockQuantity: overrides.stockQuantity ?? 20,
      lowStockThreshold: 5,
    },
  });
}

async function clearTables() {
  await prisma.stockLog.deleteMany();
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.product.deleteMany();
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

beforeEach(clearTables);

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

  it("restock increases stock, updates cost price and logs the new cost", async () => {
    const p = await makeProduct({ stockQuantity: 20, costPrice: 4 });
    const res = await request(app).post(`/api/admin/products/${p.id}/restock`).set(auth()).send({ quantity: 30, unitCostPrice: 4.5 });
    expect(res.body.product).toMatchObject({ stockQuantity: 50, costPrice: 4.5 });
    const log = await prisma.stockLog.findFirstOrThrow({ where: { productId: p.id } });
    expect(Number(log.costPriceAtTime)).toBe(4.5);
    expect(log.stockAfter).toBe(50);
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
