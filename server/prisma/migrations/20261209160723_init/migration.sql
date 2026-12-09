-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'SHOPKEEPER');

-- CreateEnum
CREATE TYPE "StockActionType" AS ENUM ('PURCHASE_ADD', 'SALE_DEDUCT', 'DAMAGE_ADJUSTMENT', 'RETURN');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD', 'DIGITAL');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'SHOPKEEPER',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" SERIAL NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "stock_quantity" INTEGER NOT NULL DEFAULT 0,
    "low_stock_threshold" INTEGER NOT NULL DEFAULT 10,
    "cost_price" DECIMAL(12,2) NOT NULL,
    "selling_price" DECIMAL(12,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_logs" (
    "id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "action_type" "StockActionType" NOT NULL,
    "quantity_changed" INTEGER NOT NULL,
    "stock_after" INTEGER NOT NULL,
    "cost_price_at_time" DECIMAL(12,2) NOT NULL,
    "performed_by_user_id" INTEGER NOT NULL,
    "sale_id" INTEGER,
    "note" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales" (
    "id" SERIAL NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "shopkeeper_id" INTEGER NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL,
    "discount_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tax_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "total_selling_amount" DECIMAL(12,2) NOT NULL,
    "total_cost_amount" DECIMAL(12,2) NOT NULL,
    "total_profit" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "amount_tendered" DECIMAL(12,2),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_items" (
    "id" SERIAL NOT NULL,
    "sale_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "quantity_sold" INTEGER NOT NULL,
    "unit_selling_price" DECIMAL(12,2) NOT NULL,
    "unit_cost_price" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "products_sku_key" ON "products"("sku");

-- CreateIndex
CREATE INDEX "products_category_idx" ON "products"("category");

-- CreateIndex
CREATE INDEX "products_name_idx" ON "products"("name");

-- CreateIndex
CREATE INDEX "stock_logs_product_id_timestamp_idx" ON "stock_logs"("product_id", "timestamp");

-- CreateIndex
CREATE INDEX "stock_logs_timestamp_idx" ON "stock_logs"("timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoice_number_key" ON "sales"("invoice_number");

-- CreateIndex
CREATE INDEX "sales_created_at_idx" ON "sales"("created_at");

-- CreateIndex
CREATE INDEX "sales_shopkeeper_id_created_at_idx" ON "sales"("shopkeeper_id", "created_at");

-- CreateIndex
CREATE INDEX "sale_items_sale_id_idx" ON "sale_items"("sale_id");

-- CreateIndex
CREATE INDEX "sale_items_product_id_idx" ON "sale_items"("product_id");

-- AddForeignKey
ALTER TABLE "stock_logs" ADD CONSTRAINT "stock_logs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_logs" ADD CONSTRAINT "stock_logs_performed_by_user_id_fkey" FOREIGN KEY ("performed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_logs" ADD CONSTRAINT "stock_logs_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_shopkeeper_id_fkey" FOREIGN KEY ("shopkeeper_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Integrity constraints (not expressible in Prisma schema language).
-- These are the last line of defence: even a buggy code path or a manual SQL
-- statement cannot oversell stock or store negative money.
-- ---------------------------------------------------------------------------
ALTER TABLE "products"
  ADD CONSTRAINT "products_stock_quantity_nonnegative" CHECK ("stock_quantity" >= 0),
  ADD CONSTRAINT "products_low_stock_threshold_nonnegative" CHECK ("low_stock_threshold" >= 0),
  ADD CONSTRAINT "products_cost_price_nonnegative" CHECK ("cost_price" >= 0),
  ADD CONSTRAINT "products_selling_price_nonnegative" CHECK ("selling_price" >= 0);

ALTER TABLE "sale_items"
  ADD CONSTRAINT "sale_items_quantity_positive" CHECK ("quantity_sold" > 0),
  ADD CONSTRAINT "sale_items_prices_nonnegative" CHECK ("unit_selling_price" >= 0 AND "unit_cost_price" >= 0);

ALTER TABLE "sales"
  ADD CONSTRAINT "sales_amounts_nonnegative" CHECK (
    "subtotal" >= 0 AND "discount_amount" >= 0 AND "tax_amount" >= 0
    AND "total_selling_amount" >= 0 AND "total_cost_amount" >= 0
    AND "discount_amount" <= "subtotal"
  );

ALTER TABLE "stock_logs"
  ADD CONSTRAINT "stock_logs_quantity_nonzero" CHECK ("quantity_changed" <> 0),
  ADD CONSTRAINT "stock_logs_stock_after_nonnegative" CHECK ("stock_after" >= 0);
