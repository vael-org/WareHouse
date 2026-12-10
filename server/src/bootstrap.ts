import bcrypt from "bcryptjs";
import { prisma } from "./lib/prisma.js";

/**
 * First-run setup for a fresh deployment: if the database has no users yet,
 * create the initial admin from ADMIN_EMAIL / ADMIN_PASSWORD. Does nothing
 * once any user exists, so it is safe on every start.
 */
export async function bootstrapAdmin() {
  if ((await prisma.user.count()) > 0) return;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) {
    console.warn("[bootstrap] No users exist. Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first admin.");
    return;
  }
  if (password.length < 8) throw new Error("ADMIN_PASSWORD must be at least 8 characters");
  await prisma.user.create({
    data: { name: process.env.ADMIN_NAME ?? "Administrator", email, role: "ADMIN", passwordHash: await bcrypt.hash(password, 12) },
  });
  console.log(`[bootstrap] Created initial admin account ${email}`);
}
