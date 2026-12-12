import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { config } from "../config.js";
import { getSettings } from "../lib/settings.js";
import { requireRole } from "../middleware/auth.js";

/** GET: settings every till needs. PUT: admins change them. */
const router = Router();

router.get("/", async (req, res) => {
  const s = await getSettings();
  res.json({
    taxRate: config.taxRate,
    currency: config.currency,
    shopName: s.shopName,
    // The discount ceiling that applies to the signed-in user (admins have none).
    maxDiscountPercent: req.user!.role === "ADMIN" ? null : Number(s.shopkeeperMaxDiscountPercent),
    shopkeeperMaxDiscountPercent: Number(s.shopkeeperMaxDiscountPercent),
  });
});

router.put("/", requireRole("ADMIN"), async (req, res) => {
  const body = z
    .object({
      shopName: z.string().trim().min(1).max(100).optional(),
      shopkeeperMaxDiscountPercent: z.number().min(0).max(100).optional(),
    })
    .parse(req.body);
  const s = await prisma.appSettings.upsert({ where: { id: 1 }, create: { id: 1, ...body }, update: body });
  res.json({ shopName: s.shopName, shopkeeperMaxDiscountPercent: Number(s.shopkeeperMaxDiscountPercent) });
});

export default router;
