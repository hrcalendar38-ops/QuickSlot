import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { Request, Response, NextFunction } from "express";
import { prisma } from "./prisma";

export const OWNER_COOKIE_NAME = "trainify_owner_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

function getJwtSecret(): Uint8Array {
  const secret =
    process.env.JWT_SECRET || "trainify-dev-secret-change-in-production";
  return new TextEncoder().encode(secret);
}

export interface OwnerSession {
  ownerId: string;
  email: string;
  name: string;
}

export async function signOwnerSession(payload: OwnerSession): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_SECONDS}s`)
    .sign(getJwtSecret());
}

export async function verifyOwnerSession(
  token: string
): Promise<OwnerSession | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (
      typeof payload.ownerId === "string" &&
      typeof payload.email === "string" &&
      typeof payload.name === "string"
    ) {
      return {
        ownerId: payload.ownerId,
        email: payload.email,
        name: payload.name,
      };
    }
    return null;
  } catch {
    return null;
  }
}

let cachedDefaultOwner: Awaited<ReturnType<typeof prisma.owner.findFirst>> = null;

export async function ensureDefaultOwnerExists() {
  if (cachedDefaultOwner) return cachedDefaultOwner;

  const existing = await prisma.owner.findFirst();
  if (existing) {
    cachedDefaultOwner = existing;
    return existing;
  }

  const email = process.env.ADMIN_EMAIL || "admin@interviewportal.dev";
  const password = process.env.ADMIN_PASSWORD || "AdminPassword123!";
  const name = process.env.ADMIN_NAME || "QuickSlot Team";
  const passwordHash = await bcrypt.hash(password, 12);

  cachedDefaultOwner = await prisma.owner.create({
    data: {
      email: email.toLowerCase(),
      passwordHash,
      name,
      title: "Placement Interviewer",
      settings: {
        create: {
          workingDays: [1, 2, 3, 4, 5],
          startTime: "10:00",
          endTime: "17:00",
          interviewDuration: 30,
          bufferMinutes: 0,
          maxInterviewsPerDay: 12,
          bookingWindowDays: 30,
          timezone: "Asia/Kolkata",
        },
      },
    },
  });
  return cachedDefaultOwner;
}

export interface AuthenticatedRequest extends Request {
  owner?: OwnerSession;
}

export async function requireOwner(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : undefined;
  const token = req.cookies?.[OWNER_COOKIE_NAME] || bearerToken;

  if (!token) {
    res.status(401).json({
      success: false,
      error: "Owner authentication required",
      message: "Owner authentication required",
      data: null,
    });
    return;
  }

  const session = await verifyOwnerSession(token);
  if (!session) {
    res.status(401).json({
      success: false,
      error: "Session expired. Please sign in again.",
      message: "Session expired. Please sign in again.",
      data: null,
    });
    return;
  }

  req.owner = session;
  next();
}
