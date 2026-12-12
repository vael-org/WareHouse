import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { shiftSummary } from "../services/shift.service.js";
import { conflict, notFound } from "../lib/errors.js";
import { Decimal, round2 } from "../lib/money.js";
import { broadcastSalesChanged } from "../lib/events.js";
import type { Prisma } from "../generated/prisma/client.js";

/** Shifts / cash drawers. Every user who sells works inside an open shift. */
const router = Router();

const publicSummary = async (id: number) => {
  const { _expected, ...s } = await shiftSummary(id);
  return s;
};

router.get("/current", async (req, res) => {
  const shift = await prisma.shift.findFirst({ where: { userId: req.user!.id, status: "OPEN" } });
  res.json({ shift: shift ? await publicSummary(shift.id) : null });
});

router.post("/open", async (req, res) => {
  const { openingFloat } = z.object({ openingFloat: z.number().min(0).max(1_000_000) }).parse(req.body);
  if (await prisma.shift.count({ where: { userId: req.user!.id, status: "OPEN" } })) throw conflict("You already have an open shift");
  const shift = await prisma.shift.create({ data: { userId: req.user!.id, openingFloat } });
  res.status(201).json({ shift: await publicSummary(shift.id) });
});

/** Close: the cashier counts the drawer; the server records expected vs counted. */
router.post("/current/close", async (req, res) => {
  const body = z
    .object({ countedCash: z.number().min(0).max(10_000_000), note: z.string().trim().max(500).optional() })
    .parse(req.body);
  const shift = await prisma.shift.findFirst({ where: { userId: req.user!.id, status: "OPEN" } });
  if (!shift) throw conflict("You have no open shift");
  const { _expected } = await shiftSummary(shift.id);
  const counted = round2(new Decimal(body.countedCash));
  const closed = await prisma.shift.updateMany({
    where: { id: shift.id, status: "OPEN" },
    data: {
      status: "CLOSED",
      closedAt: new Date(),
      expectedCash: _expected,
      countedCash: counted,
      cashDifference: counted.sub(_expected),
      closingNote: body.note || null,
    },
  });
  if (!closed.count) throw conflict("Shift was already closed");
  broadcastSalesChanged();
  res.json({ shift: await publicSummary(shift.id) });
});

/** Z-report for one shift: its owner or any admin. */
router.get("/:id/report", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const shift = await prisma.shift.findUnique({ where: { id } });
  if (!shift || (req.user!.role !== "ADMIN" && shift.userId !== req.user!.id)) throw notFound("Shift not found");
  res.json({ shift: await publicSummary(id) });
});

const listSchema = z.object({
  userId: z.coerce.number().int().positive().optional(),
  status: z.enum(["OPEN", "CLOSED"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Admins: every shift; shopkeepers: their own. */
router.get("/", async (req, res) => {
  const q = listSchema.parse(req.query);
  const where: Prisma.ShiftWhereInput = {};
  if (req.user!.role !== "ADMIN") where.userId = req.user!.id;
  else if (q.userId) where.userId = q.userId;
  if (q.status) where.status = q.status;
  const [total, shifts] = await Promise.all([
    prisma.shift.count({ where }),
    prisma.shift.findMany({ where, orderBy: { openedAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { id: true } }),
  ]);
  res.json({ total, shifts: await Promise.all(shifts.map((s) => publicSummary(s.id))) });
});

export default router;
