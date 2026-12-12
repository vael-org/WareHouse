import { Router } from "express";
import bcrypt from "bcryptjs";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authenticate, clearSessionCookies, csrfFor, setSessionCookies, signToken } from "../middleware/auth.js";
import { badRequest } from "../lib/errors.js";

const router = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: { error: "Too many login attempts, please try again later" },
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  // Scripts and tests can ask for the raw token to use as a Bearer header.
  // The web app never does: its session stays in the httpOnly cookie.
  returnToken: z.boolean().optional(),
});

// Pre-computed hash used when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

router.post("/login", loginLimiter, async (req, res) => {
  const { email, password, returnToken } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || !user.isActive) return res.status(401).json({ error: "Invalid email or password" });

  const token = signToken(user);
  setSessionCookies(res, token);
  res.json({
    ...(returnToken && { token }),
    csrfToken: csrfFor(token),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

router.post("/logout", (_req, res) => {
  clearSessionCookies(res);
  res.json({ ok: true });
});

router.get("/me", authenticate, (req, res) => {
  res.json({ user: req.user });
});

router.post("/change-password", authenticate, async (req, res) => {
  const { currentPassword, newPassword } = z
    .object({ currentPassword: z.string().min(1), newPassword: z.string().min(8) })
    .parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw badRequest("Current password is incorrect");
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 12) } });
  res.json({ ok: true });
});

export default router;
