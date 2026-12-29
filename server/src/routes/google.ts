import { Router } from "express";
import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { AuthenticatedRequest, requireOwner } from "../lib/auth";
import {
  exchangeCodeForTokens,
  generateGoogleAuthUrl,
  invalidateGoogleClientCache,
  isGoogleConfigured,
} from "../lib/googleCalendar";
import { invalidateGoogleBusyCache } from "../lib/slots";
import { invalidatePublicInfoCache } from "./public";

export const googleRouter = Router();

googleRouter.get(
  "/status",
  requireOwner,
  async (req: AuthenticatedRequest, res) => {
    const conn = await prisma.googleCalendarConnection.findUnique({
      where: { ownerId: req.owner!.ownerId },
      select: {
        googleEmail: true,
        calendarId: true,
        isConnected: true,
        connectedAt: true,
      },
    });

    res.json({
      configured: isGoogleConfigured(),
      redirectUri:
        process.env.GOOGLE_REDIRECT_URI ||
        "http://localhost:5000/api/google/callback",
      connection: conn,
    });
  }
);

googleRouter.get("/auth", requireOwner, (req: AuthenticatedRequest, res) => {
  const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";
  if (!isGoogleConfigured()) {
    res.redirect(`${frontendUrl}/admin?gcal_error=missing_credentials`);
    return;
  }

  const state = crypto.randomBytes(24).toString("hex");
  const isProd =
    process.env.NODE_ENV === "production" || process.env.RENDER === "true";
  res.cookie("gcal_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: isProd,
    maxAge: 600 * 1000,
    path: "/",
  });

  res.redirect(generateGoogleAuthUrl(state));
});

googleRouter.get(
  "/callback",
  requireOwner,
  async (req: AuthenticatedRequest, res) => {
    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:5173";
    try {
      const code = String(req.query.code || "");
      const state = String(req.query.state || "");
      const error = req.query.error ? String(req.query.error) : null;
      const savedState = req.cookies?.gcal_oauth_state;

      if (error) {
        res.redirect(
          `${frontendUrl}/admin?gcal_error=${encodeURIComponent(error)}`
        );
        return;
      }

      if (!code || !state || !savedState || state !== savedState) {
        res.redirect(`${frontendUrl}/admin?gcal_error=invalid_state`);
        return;
      }

      await exchangeCodeForTokens(req.owner!.ownerId, code);
      invalidateGoogleClientCache(req.owner!.ownerId);
      invalidateGoogleBusyCache(req.owner!.ownerId);
      invalidatePublicInfoCache();
      res.clearCookie("gcal_oauth_state", { path: "/" });
      res.redirect(`${frontendUrl}/admin?gcal_connected=true`);
    } catch (err) {
      console.error("[Google OAuth Callback Error]:", err);
      res.redirect(`${frontendUrl}/admin?gcal_error=oauth_failed`);
    }
  }
);

googleRouter.post(
  "/disconnect",
  requireOwner,
  async (req: AuthenticatedRequest, res) => {
    await prisma.googleCalendarConnection.deleteMany({
      where: { ownerId: req.owner!.ownerId },
    });
    invalidateGoogleClientCache(req.owner!.ownerId);
    invalidateGoogleBusyCache(req.owner!.ownerId);
    invalidatePublicInfoCache();
    res.json({ success: true });
  }
);
