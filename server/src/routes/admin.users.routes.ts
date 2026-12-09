import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { badRequest } from "../lib/errors.js";

/** ADMIN ONLY. Manage shopkeeper (and admin) accounts. */
const router = Router();

const publicUser = { id: true, name: true, email: true, role: true, isActive: true, createdAt: true } as const;

router.get("/", async (_req, res) => {
  const users = await prisma.user.findMany({ select: publicUser, orderBy: [{ role: "asc" }, { name: "asc" }] });
  res.json({ users });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
  role: z.enum(["ADMIN", "SHOPKEEPER"]).default("SHOPKEEPER"),
});

router.post("/", async (req, res) => {
  const { password, ...data } = createSchema.parse(req.body);
  const user = await prisma.user.create({
    data: { ...data, passwordHash: await bcrypt.hash(password, 12) },
    select: publicUser,
  });
  res.status(201).json({ user });
});

const updateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  role: z.enum(["ADMIN", "SHOPKEEPER"]).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
});

router.patch("/:id", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { password, ...data } = updateSchema.parse(req.body);
  if (id === req.user!.id && (data.isActive === false || data.role === "SHOPKEEPER")) {
    throw badRequest("You cannot deactivate or demote your own account");
  }
  const user = await prisma.user.update({
    where: { id },
    data: { ...data, ...(password && { passwordHash: await bcrypt.hash(password, 12) }) },
    select: publicUser,
  });
  res.json({ user });
});

export default router;
