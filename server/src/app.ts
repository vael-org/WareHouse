import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { config } from "./config.js";
import { authenticate, requireRole } from "./middleware/auth.js";
import { redactForNonAdmin } from "./middleware/redact.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import authRoutes from "./routes/auth.routes.js";
import catalogRoutes from "./routes/catalog.routes.js";
import salesRoutes from "./routes/sales.routes.js";
import eventsRoutes from "./routes/events.routes.js";
import adminProductRoutes from "./routes/admin.products.routes.js";
import adminStockRoutes from "./routes/admin.stock.routes.js";
import adminReportRoutes from "./routes/admin.reports.routes.js";
import adminUserRoutes from "./routes/admin.users.routes.js";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "100kb" }));
  if (config.env !== "test") app.use(morgan(config.env === "production" ? "combined" : "dev"));

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRoutes);

  // ---- Everything below requires a valid token ----
  const authed = express.Router();
  authed.use(authenticate, redactForNonAdmin);

  // Shared (SHOPKEEPER + ADMIN): public DTOs only.
  authed.get("/settings", (_req, res) => res.json({ taxRate: config.taxRate, currency: config.currency }));
  authed.use("/catalog", catalogRoutes);
  authed.use("/sales", salesRoutes);
  authed.use("/events", eventsRoutes);

  // ADMIN only: anything that exposes cost price / profit.
  const admin = express.Router();
  admin.use(requireRole("ADMIN"));
  admin.use("/products", adminProductRoutes);
  admin.use("/stock-logs", adminStockRoutes);
  admin.use("/reports", adminReportRoutes);
  admin.use("/users", adminUserRoutes);
  authed.use("/admin", admin);

  app.use("/api", authed);

  // Production: serve the built React app from the same origin (one service, no CORS).
  const webDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (config.env === "production" && existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: "1h" }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api")) return next();
      res.sendFile("index.html", { root: webDist }); // SPA fallback for client-side routes
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
