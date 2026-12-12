import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";

/**
 * Product images for the POS grid. Public (no auth) so <img> tags work; an
 * image reveals nothing sensitive. URLs carry ?v=<timestamp>, so responses are
 * cached indefinitely and a new upload gets a new URL.
 */
const router = Router();

router.get("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().safeParse(req.params.id);
  if (!id.success) return res.status(404).end();
  const img = await prisma.productImage.findUnique({ where: { productId: id.data } });
  if (!img) return res.status(404).end();
  res.setHeader("Content-Type", img.mime);
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(Buffer.from(img.data));
});

export default router;
