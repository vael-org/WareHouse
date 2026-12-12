import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { authenticate, requireRole } from "./middleware/auth.js";
import { redactForNonAdmin } from "./middleware/redact.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import authRoutes from "./routes/auth.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import catalogRoutes from "./routes/catalog.routes.js";
import salesRoutes from "./routes/sales.routes.js";
import shiftRoutes from "./routes/shifts.routes.js";
import customerRoutes from "./routes/customers.routes.js";
import imageRoutes from "./routes/images.routes.js";
import eventsRoutes from "./routes/events.routes.js";
import adminProductRoutes from "./routes/admin.products.routes.js";
import adminStockRoutes, { priceLogRouter } from "./routes/admin.stock.routes.js";
import adminReportRoutes from "./routes/admin.reports.routes.js";
import adminUserRoutes from "./routes/admin.users.routes.js";
import adminSupplierRoutes from "./routes/admin.suppliers.routes.js";
import adminPurchasingRoutes, { reorderRouter } from "./routes/admin.purchasing.routes.js";
import adminCountRoutes from "./routes/admin.counts.routes.js";
import adminDataRoutes from "./routes/admin.data.routes.js";

// Routes that set their own (larger) body limit.
const LARGE_BODY = [/^\/api\/admin\/products\/\d+\/image$/, /^\/api\/admin\/import\//];

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { "img-src": ["'self'", "data:", "blob:"] } } }));
  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(cookieParser());
  const smallJson = express.json({ limit: "100kb" });
  app.use((req, res, next) => (LARGE_BODY.some((r) => r.test(req.path)) ? next() : smallJson(req, res, next)));
  if (config.env !== "test") app.use(morgan(config.env === "production" ? "combined" : "dev"));

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRoutes);
  app.use("/api/product-images", imageRoutes); // public: images are not sensitive

  // ---- Everything below requires a valid session ----
  const authed = express.Router();
  authed.use(authenticate, redactForNonAdmin);

  // Shared (SHOPKEEPER + ADMIN): public DTOs only.
  authed.use("/settings", settingsRoutes);
  authed.use("/catalog", catalogRoutes);
  authed.use("/sales", salesRoutes);
  authed.use("/shifts", shiftRoutes);
  authed.use("/customers", customerRoutes);
  authed.use("/events", eventsRoutes);

  // ADMIN only: anything that exposes cost price / profit or changes the warehouse.
  const admin = express.Router();
  admin.use(requireRole("ADMIN"));
  admin.use("/products", adminProductRoutes);
  admin.use("/stock-logs", adminStockRoutes);
  admin.use("/price-logs", priceLogRouter);
  admin.use("/stock-counts", adminCountRoutes);
  admin.use("/suppliers", adminSupplierRoutes);
  admin.use("/purchase-orders", adminPurchasingRoutes);
  admin.use("/reorder-suggestions", reorderRouter);
  admin.use("/reports", adminReportRoutes);
  admin.use("/users", adminUserRoutes);
  admin.use("/", adminDataRoutes); // /import/products, /export/*.csv
  authed.use("/admin", admin);

  app.use("/api", authed);

  // Production: serve the built React app from the same origin (one service, no CORS).
  const webDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (config.env === "production" && existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: "1h" }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) return next();
      res.sendFile("index.html", { root: webDist });
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
