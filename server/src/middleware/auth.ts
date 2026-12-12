import { createHmac, timingSafeEqual } from "node:crypto";
import type { CookieOptions, NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.js";
import { prisma } from "../lib/prisma.js";
import type { Role } from "../generated/prisma/client.js";

export type AuthUser = { id: number; role: Role; name: string; email: string };

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE = "wms_session";
export const CSRF_COOKIE = "wms_csrf";
export const CSRF_HEADER = "x-csrf-token";

export function signToken(user: { id: number; role: Role }) {
  return jwt.sign({ sub: String(user.id), role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

/** CSRF token bound to the session (signed double-submit): HMAC(secret, session token). */
export const csrfFor = (sessionToken: string) => createHmac("sha256", config.jwtSecret).update(`csrf:${sessionToken}`).digest("hex");

const cookieBase = (): CookieOptions => ({
  sameSite: "strict",
  secure: config.env === "production",
  path: "/",
  maxAge: parseInt(config.jwtExpiresIn, 10) * 3600_000,
});

/**
 * Session lives in an httpOnly cookie, so page scripts (and any injected
 * script) can never read it. The CSRF cookie is readable by the page, which
 * echoes it in the X-CSRF-Token header on every state-changing request.
 */
export function setSessionCookies(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...cookieBase(), httpOnly: true });
  res.cookie(CSRF_COOKIE, csrfFor(token), { ...cookieBase(), httpOnly: false });
}

export function clearSessionCookies(res: Response) {
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.clearCookie(CSRF_COOKIE, { path: "/" });
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function sameString(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Accepts the session cookie (browsers) or an Authorization: Bearer header
 * (scripts, tests). Cookie-authenticated writes must carry a valid CSRF
 * header; bearer requests cannot be forged cross-site, so they don't.
 * The user is re-loaded from the DB on every request so disabling an account
 * or changing a role takes effect immediately.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const bearer = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  const cookie = req.cookies?.[SESSION_COOKIE] as string | undefined;
  const token = bearer ?? cookie;
  if (!token) return res.status(401).json({ error: "Authentication required" });

  if (!bearer && !SAFE_METHODS.has(req.method)) {
    const sent = req.get(CSRF_HEADER);
    if (!sent || !sameString(sent, csrfFor(token))) return res.status(403).json({ error: "Invalid or missing CSRF token" });
  }

  let userId: number;
  try {
    const payload = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    userId = Number(payload.sub);
  } catch {
    return res.status(401).json({ error: "Invalid or expired session" });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, name: true, email: true, isActive: true },
  });
  if (!user || !user.isActive) return res.status(401).json({ error: "Account disabled or not found" });

  req.user = { id: user.id, role: user.role, name: user.name, email: user.email };
  next();
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Authentication required" });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: "Forbidden" });
    next();
  };
