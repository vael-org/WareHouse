# StockSync — Warehouse & Retail Shop Management System

Inventory tracking between a central warehouse and a retail storefront. It has strict role-based visibility: shopkeepers never see cost prices. Stock moves atomically and updates live when sales happen.

| Layer    | Tech |
|----------|------|
| Frontend | React 19 + Vite + Tailwind CSS v4 + React Router (`client/`) |
| Backend  | Node.js + Express 5 + TypeScript + Zod (`server/`) |
| Database | PostgreSQL 16 via Prisma 7 (`server/prisma/`) |
| Auth     | JWT (bcrypt password hashes), RBAC middleware |
| Realtime | Server-Sent Events: live stock levels pushed to every open screen |

## Quick start

```bash
npm install            # root tool (concurrently)
npm run db:up          # starts PostgreSQL in Docker (docker-compose.yml)
cp server/.env.example server/.env   # then edit JWT_SECRET, TAX_RATE, CURRENCY
npm run setup          # installs deps, generates Prisma client, migrates, seeds demo data
npm run dev            # API on :4000, web app on http://localhost:5173
npm test               # 26 backend integration tests (uses the separate wms_test database)
```

Demo logins (seeded):

| Role       | Email             | Password     |
|------------|-------------------|--------------|
| Admin      | admin@wms.local   | `Admin@1234` |
| Shopkeeper | shop@wms.local    | `Shop@1234`  |
| Shopkeeper | jamie@wms.local   | `Shop@1234`  |

> `npm run db:seed` **wipes and recreates** all data in the dev database. It refuses to run when `NODE_ENV=production`.

---

## 1. Database schema

The full schema is in [`server/prisma/schema.prisma`](server/prisma/schema.prisma), and the SQL is in [`server/prisma/migrations/`](server/prisma/migrations/).

```
users ──1:N──> sales ──1:N──> sale_items <──N:1── products
  │              │                                   │
  └──1:N──> stock_logs <──────────N:1───────────────┘
                 │
                 └──N:1──> sales   (SALE_DEDUCT entries link to their sale)
```

| Table | Purpose | Key points |
|---|---|---|
| `users` | Admins and shopkeepers | `role` enum `ADMIN` / `SHOPKEEPER`. `is_active` lets you disable an account without deleting it, which would break sales history. |
| `products` | Warehouse stock | `sku` is unique (barcode). `cost_price` is admin-only. `stock_quantity` has a DB `CHECK (>= 0)`. `is_active` archives a product instead of deleting it. |
| `stock_logs` | Audit trail for every unit in or out | Signed `quantity_changed`, `stock_after` running balance, `cost_price_at_time`, who did it, `note`, and a link to the sale. |
| `sales` | One row per receipt | `invoice_number` (e.g. `INV-20261209-000422`), subtotal, discount, tax, total, and the admin-only `total_cost_amount` and `total_profit`. |
| `sale_items` | Lines on a receipt | Snapshots `unit_selling_price` **and** `unit_cost_price` at the time of sale, so later price changes never rewrite historical profit. |

Design decisions:
- **Money is `NUMERIC(12,2)`**, never float. All server arithmetic uses Decimal.
- **Stock can only change through audited paths:** sale, restock, or adjustment. `PUT /products/:id` ignores `stockQuantity`.
- **DB-level `CHECK` constraints** (stock ≥ 0, prices ≥ 0, discount ≤ subtotal) are the last line of defence even against buggy code or manual SQL.
- **Profit definition:** revenue = subtotal − discount (tax is collected for the government, so it is not revenue); profit = revenue − COGS.

## 2. Backend API

All routes are under `/api`. Everything except login requires `Authorization: Bearer <jwt>`.

| Method & path | Roles | Notes |
|---|---|---|
| `POST /auth/login`, `GET /auth/me`, `POST /auth/change-password` | any | Login is rate-limited; timing is constant for unknown emails. |
| `GET /settings` | any | Tax rate and currency for the POS. |
| `GET /catalog`, `/catalog/categories`, `/catalog/sku/:sku` | any | **Always the public DTO**, with no cost fields, even for admins. |
| `POST /sales` | any | Atomic checkout (see below). |
| `GET /sales`, `GET /sales/:id` | any | Admin: all sales plus cost/profit. Shopkeeper: **own sales only**, receipt fields only. |
| `GET /events` | any | SSE stream of `{id, stockQuantity}` updates. |
| `/admin/products` (CRUD), `/:id/restock`, `/:id/adjust`, `/:id/logs`, `/low-stock` | ADMIN | Inventory management. |
| `GET /admin/stock-logs` | ADMIN | Global audit trail. |
| `GET /admin/reports/summary?from&to&groupBy&tz` | ADMIN | Revenue, COGS, profit, inventory value, time series, top products. |
| `/admin/users` (list / create / patch) | ADMIN | Staff accounts. Admins cannot disable or demote themselves. |

### How cost prices are kept from shopkeepers (three layers)
1. **Route separation:** everything that exposes cost lives under `/api/admin/*`, which sits behind `requireRole("ADMIN")`.
2. **Whitelist DTOs** ([`server/src/dto/`](server/src/dto/)): shopkeeper responses are built field by field (`toPublicProduct`, `toPublicSale`), so a new DB column can never leak by accident.
3. **Redaction safety net** ([`server/src/middleware/redact.ts`](server/src/middleware/redact.ts)): for any non-admin request, the outgoing JSON is deep-scanned. Any `cost*`, `profit*`, `margin*` or `cogs*` key is stripped and a `[SECURITY]` error is logged.

The role is re-read from the database on every request. Disabling a user or changing their role takes effect immediately, even if they hold an unexpired token.

### Atomic checkout ([`server/src/services/sale.service.ts`](server/src/services/sale.service.ts))
Everything runs in one Postgres transaction:
1. For each line (merged, sorted by id to avoid deadlocks), run `UPDATE products SET stock = stock - q WHERE id = ? AND stock >= q`. If zero rows are updated, the transaction rolls back and returns **409** with the available quantity. Row locks make this race-free; a test fires 12 concurrent checkouts at 5 units and exactly 5 succeed.
2. Re-read the locked rows for authoritative prices. **Client-sent prices are ignored.**
3. Insert the `sales` row and its `sale_items` (with price snapshots).
4. Insert one `SALE_DEDUCT` `stock_logs` entry per product.
5. After commit, broadcast the new stock levels over SSE.

## 3. Admin UI
- **Dashboard:** revenue, COGS, net profit and margin, and inventory value at cost and at retail. A stacked chart shows revenue split into COGS and profit, with hover tooltips and a table view. Also shows top products, a payment-method breakdown, and low-stock alerts. Range presets: today, 7 days, this month, 30 days, 12 months.
- **Inventory:** search and filter, low-stock filter, and a create/edit product form with a live margin preview. The **Restock** modal updates cost and selling price. The **Adjust** modal covers damage and returns, with a mandatory reason. Each product has a per-product history, and products can be archived or restored.
- **Sales:** every receipt with cost and profit, plus a per-line profit breakdown.
- **Stock Audit:** the global movement log, filterable by type and date.
- **Staff:** create shopkeepers, change roles, disable accounts, reset passwords.
- A **low-stock bell** in the header updates live.

## 4. Shopkeeper POS
- Searchable product grid with category chips. Barcode scanners work by typing the SKU and pressing Enter.
- The cart caps quantities at live stock. If another till sells the last unit, the cart flags it immediately.
- Discounts can be an amount or a percentage. Tax comes from the server config. Cash entry calculates change. Payment can be cash, card or digital.
- The receipt modal offers **Print / Save as PDF** (print CSS shows only the receipt) and **Download** (a standalone HTML file).
- **My Sales** lets a shopkeeper reprint their own past receipts.

## Deploy to the web (Render)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/SuYeeMonThein/WareHouse)

[`render.yaml`](render.yaml) creates a Postgres database and one web service that serves both the API and the React app from the same address.
1. Click the button and sign in to Render with GitHub.
2. Enter `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 8 characters). This first admin account is created on first start.
3. Click **Apply**. The first build takes a few minutes. Your app's URL appears on the `stocksync` service page.

Then sign in as that admin and add shopkeepers on the **Staff** page. The demo seed data is **not** loaded on the web, so you start with an empty catalog. `JWT_SECRET` is generated automatically.

On Render's free plan, the app sleeps after about 15 minutes without visitors (the first visit afterwards takes around a minute), and the free database expires after 30 days unless you upgrade it.

## Production checklist
- Set a long random `JWT_SECRET` (the server refuses to start in production with fewer than 32 characters) and real DB credentials.
- Set `NODE_ENV=production`, `CORS_ORIGIN`, `TAX_RATE` and `CURRENCY`.
- `npm --prefix server run db:deploy` applies migrations without data loss. Serve `client/dist` behind the same origin as `/api`.
- The SSE hub is in-process. If you run more than one API instance, switch it to Postgres `LISTEN/NOTIFY` or Redis pub/sub ([`server/src/lib/events.ts`](server/src/lib/events.ts)).
- The JWT is stored in `localStorage`. For stricter XSS posture, move it to an httpOnly cookie and add CSRF protection.
