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
import { recordAdminAudit } from "../lib/studentHelpers";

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

authRouter.post(
  "/change-password",
  requireOwner,
  async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        currentPassword: z.string().min(1, "Current password is required"),
        newPassword: z
          .string()
          .min(6, "New password must be at least 6 characters")
          .max(100),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || "Invalid password input",
        });
        return;
      }

      const owner = await prisma.owner.findUnique({
        where: { id: req.owner!.ownerId },
      });
      if (!owner) {
        res.status(404).json({ error: "Owner account not found" });
        return;
      }

      const valid = await bcrypt.compare(
        parsed.data.currentPassword,
        owner.passwordHash
      );
      if (!valid) {
        res.status(400).json({ error: "Current password is incorrect" });
        return;
      }

      const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
      await prisma.owner.update({
        where: { id: owner.id },
        data: { passwordHash },
      });

      await recordAdminAudit({
        ownerId: owner.id,
        ownerEmail: owner.email,
        action: "CHANGE_ADMIN_PASSWORD",
      });

      res.json({ success: true });
    } catch (err) {
      console.error("[Admin Change Password Error]:", err);
      res.status(500).json({ error: "Failed to change password" });
    }
  }
);
