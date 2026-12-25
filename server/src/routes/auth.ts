import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { prisma } from "../lib/prisma";
import {
  AuthenticatedRequest,
  ensureDefaultOwnerExists,
  OWNER_COOKIE_NAME,
  requireOwner,
  signOwnerSession,
} from "../lib/auth";

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: "Too many login attempts. Please wait a minute." },
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

authRouter.post("/login", loginLimiter, async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid email and password are required" });
      return;
    }

    await ensureDefaultOwnerExists();

    const owner = await prisma.owner.findUnique({
      where: { email: parsed.data.email.toLowerCase().trim() },
    });

    if (!owner) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, owner.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const token = await signOwnerSession({
      ownerId: owner.id,
      email: owner.email,
      name: owner.name,
    });

    const isProd =
      process.env.NODE_ENV === "production" || process.env.RENDER === "true";
    res.cookie(OWNER_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isProd ? "none" : "lax",
      secure: isProd,
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });

    res.json({
      owner: { id: owner.id, email: owner.email, name: owner.name },
    });
  } catch (err) {
    console.error("[Owner Login Error]:", err);
    res.status(500).json({ error: "Authentication failed" });
  }
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(OWNER_COOKIE_NAME, { path: "/" });
  res.json({ success: true });
});

authRouter.get("/me", requireOwner, async (req: AuthenticatedRequest, res) => {
  const owner = await prisma.owner.findUnique({
    where: { id: req.owner!.ownerId },
    select: {
      id: true,
      email: true,
      name: true,
      title: true,
      googleConnection: {
        select: {
          googleEmail: true,
          isConnected: true,
          connectedAt: true,
        },
      },
    },
  });

  res.json({ owner });
});
