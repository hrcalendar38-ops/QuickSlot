import { Router } from "express";
import { z } from "zod";
import crypto from "crypto";
import multer from "multer";
import { SignJWT, jwtVerify } from "jose";
import { Prisma } from "@prisma/client";
import { addMinutes } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import rateLimit from "express-rate-limit";
import { prisma } from "../lib/prisma";
import { ensureDefaultOwnerExists } from "../lib/auth";
import {
  getMonthCalendarSummary,
  getSlotsForDate,
  invalidateGoogleBusyCache,
} from "../lib/slots";
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  isSlotFreeOnGoogleCalendar,
} from "../lib/googleCalendar";
import { sendBookingEmail } from "../lib/email";
import {
  requireStudent,
  StudentAuthenticatedRequest,
} from "../lib/studentAuth";
import {
  extractResumeText,
  isAllowedResumeFile,
  MAX_RESUME_BYTES,
  normalizeResumeMime,
} from "../lib/resumeParser";

export const publicRouter = Router();

let publicInfoCache: {
  expiresAt: number;
  payload: {
    interviewer: {
      name: string;
      title: string;
      durationMinutes: number;
      timezone: string;
      bookingWindowDays: number;
      googleConnected: boolean;
    };
  };
} | null = null;

export function invalidatePublicInfoCache() {
  publicInfoCache = null;
}

const bookingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  message: { error: "Too many booking requests. Please wait a minute." },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RESUME_BYTES },
});

function getEditJwtSecret(): Uint8Array {
  const secret =
    process.env.JWT_SECRET || "trainify-dev-secret-change-in-production";
  return new TextEncoder().encode(`edit:${secret}`);
}

async function signBookingEditToken(bookingCode: string, candidateId: string) {
  return new SignJWT({ bookingCode, candidateId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(getEditJwtSecret());
}

async function verifyBookingEditToken(
  token: string,
  expectedBookingCode: string
): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, getEditJwtSecret());
    return payload.bookingCode === expectedBookingCode;
  } catch {
    return false;
  }
}

const createBookingSchema = z.object({
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  email: z.string().trim().email("Valid email address is required"),
  phone: z.string().trim().min(7, "Valid phone number is required").max(25),
  companyName: z.string().trim().min(1, "Company name is required").max(160),
  rolePosition: z.string().trim().min(1, "Role / position is required").max(160),
  round: z.string().trim().min(1, "Interview round is required").max(120),
  message: z.string().trim().max(500).optional().or(z.literal("")),
  jobDescription: z.string().trim().max(25000).optional().or(z.literal("")),
  introduction: z.string().trim().max(6000).optional().or(z.literal("")),
  resumeText: z.string().trim().max(40000).optional().or(z.literal("")),
  resumeSource: z.enum(["UPLOAD", "PASTE", "NONE"]).optional(),
  startTime: z.string().datetime("Invalid time slot"),
  durationMinutes: z.coerce.number().int().min(10).max(180).optional(),
});

publicRouter.get("/info", async (_req, res) => {
  try {
    if (publicInfoCache && publicInfoCache.expiresAt > Date.now()) {
      res.json(publicInfoCache.payload);
      return;
    }

    const owner = await ensureDefaultOwnerExists();
    const full = await prisma.owner.findUnique({
      where: { id: owner.id },
      select: {
        name: true,
        title: true,
        settings: {
          select: {
            interviewDuration: true,
            timezone: true,
            bookingWindowDays: true,
          },
        },
        googleConnection: {
          select: { isConnected: true },
        },
      },
    });

    const payload = {
      interviewer: {
        name: full?.name || "QuickSlot Team",
        title: full?.title || "Placement Interviewer",
        durationMinutes: full?.settings?.interviewDuration || 30,
        timezone: "Asia/Kolkata",
        bookingWindowDays: full?.settings?.bookingWindowDays || 30,
        googleConnected: Boolean(full?.googleConnection?.isConnected),
      },
    };
    publicInfoCache = { expiresAt: Date.now() + 60 * 1000, payload };
    res.json(payload);
  } catch (err) {
    console.error("[Public Info Error]:", err);
    res.status(500).json({ error: "Failed to load portal info" });
  }
});

publicRouter.get("/calendar", async (req, res) => {
  try {
    const owner = await ensureDefaultOwnerExists();
    const now = new Date();
    const year = Number(req.query.year) || now.getFullYear();
    const month = Number(req.query.month) || now.getMonth() + 1;
    const duration = req.query.duration ? Number(req.query.duration) : undefined;

    if (month < 1 || month > 12) {
      res.status(400).json({ error: "Invalid month" });
      return;
    }

    const summary = await getMonthCalendarSummary(owner.id, year, month, duration);
    res.json(summary);
  } catch (err) {
    console.error("[Public Calendar Error]:", err);
    res.status(500).json({ error: "Failed to load calendar availability" });
  }
});

publicRouter.get("/slots", async (req, res) => {
  try {
    const date = String(req.query.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: "Valid date (YYYY-MM-DD) is required" });
      return;
    }

    const owner = await ensureDefaultOwnerExists();
    const duration = req.query.duration ? Number(req.query.duration) : undefined;
    const result = await getSlotsForDate(owner.id, date, duration);
    res.json(result);
  } catch (err) {
    console.error("[Public Slots Error]:", err);
    res.status(500).json({ error: "Failed to load available time slots" });
  }
});

publicRouter.post(
  "/parse-resume",
  bookingLimiter,
  upload.single("resume"),
  async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: "Please attach a PDF or DOCX resume file" });
        return;
      }
      if (!isAllowedResumeFile(req.file.mimetype, req.file.originalname)) {
        res.status(400).json({ error: "Only PDF and DOCX files are supported" });
        return;
      }

      const extractedText = await extractResumeText(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );

      res.json({
        fileName: req.file.originalname,
        mimeType: normalizeResumeMime(req.file.mimetype, req.file.originalname),
        fileSize: req.file.size,
        extractedText,
      });
    } catch (err) {
      console.error("[Parse Resume Error]:", err);
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : "Failed to read the uploaded resume file",
      });
    }
  }
);

publicRouter.post(
  "/bookings",
  requireStudent,
  bookingLimiter,
  upload.single("resume"),
  async (req: StudentAuthenticatedRequest, res) => {
  try {
    if (req.student!.profileStatus !== "APPROVED") {
      res.status(403).json({
        error:
          "Interview booking is restricted until your student profile is approved by the admin.",
        profileStatus: req.student!.profileStatus,
      });
      return;
    }

    const parsed = createBookingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid candidate details",
      });
      return;
    }

    const data = parsed.data;
    const startTime = new Date(data.startTime);
    if (Number.isNaN(startTime.getTime())) {
      res.status(400).json({ error: "Invalid slot start time" });
      return;
    }

    const owner = await ensureDefaultOwnerExists();
    const fullOwner = await prisma.owner.findUnique({
      where: { id: owner.id },
      include: { settings: true, googleConnection: true },
    });

    if (!fullOwner || !fullOwner.settings) {
      res.status(404).json({ error: "Interviewer settings not configured" });
      return;
    }

    const settings = fullOwner.settings;
    const timezone = "Asia/Kolkata";
    const effectiveDuration = data.durationMinutes || settings.interviewDuration;
    const endTime = addMinutes(startTime, effectiveDuration);
    const bookingDate = formatInTimeZone(startTime, timezone, "yyyy-MM-dd");

    // 1. Validate slot is genuinely available
    const slotResult = await getSlotsForDate(
      fullOwner.id,
      bookingDate,
      effectiveDuration
    );
    const matching = slotResult.slots.find(
      (s) =>
        new Date(s.startTime).getTime() === startTime.getTime() &&
        s.status === "available"
    );

    if (!matching) {
      res.status(409).json({
        error:
          "This slot is no longer available. Please choose another available slot.",
      });
      return;
    }

    // 2. Immediate Google Calendar FreeBusy recheck before locking
    if (fullOwner.googleConnection?.isConnected) {
      try {
        const fb = await isSlotFreeOnGoogleCalendar(
          fullOwner.id,
          startTime,
          endTime
        );
        if (fb.connected && !fb.isFree) {
          res.status(409).json({
            error:
              "This time slot was just reserved on the interviewer's Google Calendar.",
          });
          return;
        }
      } catch (err) {
        console.error("[Booking FreeBusy Recheck Error]:", err);
        res.status(503).json({
          error:
            "Unable to verify Google Calendar availability right now. Please try again.",
        });
        return;
      }
    }

    const activeSlotKey = `${fullOwner.id}_${startTime.toISOString()}`;
    const bufferMs = settings.bufferMinutes * 60 * 1000;

    let uploadedFileMeta: {
      fileName: string;
      mimeType: string;
      fileSize: number;
      buffer: Buffer;
      extractedText: string;
    } | null = null;

    if (req.file) {
      if (!isAllowedResumeFile(req.file.mimetype, req.file.originalname)) {
        res.status(400).json({ error: "Only PDF and DOCX resume files are supported" });
        return;
      }
      const extractedText = await extractResumeText(
        req.file.buffer,
        req.file.mimetype,
        req.file.originalname
      );
      uploadedFileMeta = {
        fileName: req.file.originalname,
        mimeType: normalizeResumeMime(req.file.mimetype, req.file.originalname),
        fileSize: req.file.size,
        buffer: req.file.buffer,
        extractedText,
      };
    }

    const finalResumeText = uploadedFileMeta
      ? uploadedFileMeta.extractedText || data.resumeText || null
      : data.resumeText || null;
    const finalResumeSource = uploadedFileMeta
      ? "UPLOAD"
      : finalResumeText
        ? "PASTE"
        : null;
    const now = new Date();

    let reservedBooking;
    let candidate;

    // 3. Atomic PostgreSQL Serializable Transaction + activeSlotKey unique lock
    try {
      const tx = await prisma.$transaction(
        async (prismaTx) => {
          const overlap = await prismaTx.booking.findFirst({
            where: {
              ownerId: fullOwner.id,
              status: { in: ["PENDING", "CONFIRMED"] },
              startTime: { lt: new Date(endTime.getTime() + bufferMs) },
              endTime: { gt: new Date(startTime.getTime() - bufferMs) },
            },
          });

          if (overlap) {
            throw new Error("SLOT_TAKEN");
          }

          const year = new Date().getFullYear();
          const codePrefix = `QS-${year}-`;
          const existingCodes = await prismaTx.booking.findMany({
            where: { bookingCode: { startsWith: codePrefix } },
            select: { bookingCode: true },
          });
          let maxNum = 0;
          for (const row of existingCodes) {
            const suffix = row.bookingCode.slice(codePrefix.length);
            if (/^\d{4}$/.test(suffix)) {
              const n = Number(suffix);
              if (n > maxNum) maxNum = n;
            }
          }
          const nextNum = (maxNum % 9999) + 1;
          const bookingCode = `${codePrefix}${String(nextNum).padStart(4, "0")}`;

          const cand = await prismaTx.candidate.create({
            data: {
              fullName: data.fullName,
              email: data.email.toLowerCase(),
              phone: data.phone,
              companyName: data.companyName,
              rolePosition: data.rolePosition,
              round: data.round,
              message: data.message || null,
              jobDescription: data.jobDescription || null,
              introduction: data.introduction || null,
              resumeText: finalResumeText,
              resumeSource: finalResumeSource,
              resumeFileName: uploadedFileMeta?.fileName || null,
              resumeMimeType: uploadedFileMeta?.mimeType || null,
              resumeFileSize: uploadedFileMeta?.fileSize || null,
              resumeUpdatedAt: finalResumeSource ? now : null,
              jdUpdatedAt: data.jobDescription ? now : null,
              introUpdatedAt: data.introduction ? now : null,
              ...(uploadedFileMeta
                ? {
                    resumeFile: {
                      create: {
                        fileName: uploadedFileMeta.fileName,
                        mimeType: uploadedFileMeta.mimeType,
                        fileSize: uploadedFileMeta.fileSize,
                        fileData: new Uint8Array(uploadedFileMeta.buffer),
                      },
                    },
                  }
                : {}),
            },
          });

          const booking = await prismaTx.booking.create({
            data: {
              bookingCode,
              ownerId: fullOwner.id,
              candidateId: cand.id,
              studentAccountId: req.student!.id,
              bookingDate,
              startTime,
              endTime,
              durationMinutes: effectiveDuration,
              timezone,
              status: fullOwner.googleConnection?.isConnected
                ? "PENDING"
                : "CONFIRMED",
              activeSlotKey,
            },
          });

          return { booking, cand };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      reservedBooking = tx.booking;
      candidate = tx.cand;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === "P2002" || err.code === "P2034")
      ) {
        res.status(409).json({
          error:
            "This slot was just booked by another candidate. Please select another time.",
        });
        return;
      }
      if (err instanceof Error) {
        if (err.message === "MAX_REACHED") {
          res.status(409).json({
            error: "Maximum interviews for this date have been reached.",
          });
          return;
        }
        if (err.message === "SLOT_TAKEN") {
          res.status(409).json({
            error: "This slot is already booked. Please select another time.",
          });
          return;
        }
      }
      throw err;
    }

    // 4. Create Google Calendar event if connected; never show false confirmation on failure
    let finalBooking = reservedBooking;
    if (fullOwner.googleConnection?.isConnected) {
      try {
        const googleEventId = await createGoogleCalendarEvent({
          ownerId: fullOwner.id,
          bookingCode: reservedBooking.bookingCode,
          startTime,
          endTime,
          timezone,
          candidateName: candidate.fullName,
          candidateEmail: candidate.email,
          candidatePhone: candidate.phone,
          companyName: candidate.companyName,
          round: candidate.round,
          message: candidate.message,
        });

        finalBooking = await prisma.booking.update({
          where: { id: reservedBooking.id },
          data: {
            status: "CONFIRMED",
            googleEventId,
          },
        });
      } catch (err) {
        console.error("[Google Calendar Event Create Failed]:", err);
        await prisma.booking.update({
          where: { id: reservedBooking.id },
          data: {
            status: "SYNC_FAILED",
            activeSlotKey: null,
          },
        });
        res.status(502).json({
          error:
            "Failed to sync booking with the interviewer's Google Calendar. No booking was confirmed—please try again.",
        });
        return;
      }
    }

    // 5. Send confirmation email (non-blocking if SMTP unconfigured)
    invalidateGoogleBusyCache(fullOwner.id);
    await sendBookingEmail("CONFIRMATION", {
      bookingCode: finalBooking.bookingCode,
      candidateName: candidate.fullName,
      candidateEmail: candidate.email,
      companyName: candidate.companyName,
      round: candidate.round,
      startTime: finalBooking.startTime,
      endTime: finalBooking.endTime,
      timezone: finalBooking.timezone,
      interviewerName: fullOwner.name,
    });

    const editToken = await signBookingEditToken(
      finalBooking.bookingCode,
      candidate.id
    );

    res.status(201).json({
      booking: {
        bookingCode: finalBooking.bookingCode,
        bookingDate: finalBooking.bookingDate,
        startTime: finalBooking.startTime,
        endTime: finalBooking.endTime,
        timezone: finalBooking.timezone,
        status: finalBooking.status,
        candidateName: candidate.fullName,
      },
      editToken,
    });
  } catch (err) {
    console.error("[Public Booking Error]:", err);
    res.status(500).json({ error: "Failed to complete booking" });
  }
});

publicRouter.get("/bookings/:bookingCode", async (req, res) => {
  try {
    const booking = await prisma.booking.findUnique({
      where: { bookingCode: req.params.bookingCode },
      select: {
        bookingCode: true,
        bookingDate: true,
        startTime: true,
        endTime: true,
        timezone: true,
        status: true,
        candidate: {
          select: { fullName: true },
        },
      },
    });

    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    res.json({
      booking: {
        bookingCode: booking.bookingCode,
        bookingDate: booking.bookingDate,
        startTime: booking.startTime,
        endTime: booking.endTime,
        timezone: booking.timezone,
        status: booking.status,
        candidateName: booking.candidate.fullName,
      },
    });
  } catch (err) {
    console.error("[Get Confirmation Error]:", err);
    res.status(500).json({ error: "Failed to fetch confirmation" });
  }
});

async function authorizeCandidateSubmissionAccess(
  bookingCode: string,
  auth: { email?: string; editToken?: string }
) {
  const booking = await prisma.booking.findUnique({
    where: { bookingCode },
    include: { candidate: true },
  });
  if (!booking) return { error: "Booking not found", status: 404 as const, booking: null };

  const tokenOk = auth.editToken
    ? await verifyBookingEditToken(auth.editToken, bookingCode)
    : false;
  const emailOk =
    Boolean(auth.email) &&
    auth.email!.trim().toLowerCase() === booking.candidate.email.toLowerCase();

  if (!tokenOk && !emailOk) {
    return {
      error: "Please verify with the email address used for this booking.",
      status: 403 as const,
      booking: null,
    };
  }
  return { booking, error: null, status: 200 as const };
}

publicRouter.post("/bookings/:bookingCode/submission", async (req, res) => {
  try {
    const authResult = await authorizeCandidateSubmissionAccess(
      String(req.params.bookingCode),
      {
        email: typeof req.body?.email === "string" ? req.body.email : undefined,
        editToken:
          typeof req.body?.editToken === "string" ? req.body.editToken : undefined,
      }
    );

    if (!authResult.booking) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    const { booking } = authResult;
    const c = booking.candidate;
    const editToken = await signBookingEditToken(booking.bookingCode, c.id);

    res.json({
      editToken,
      submission: {
        companyName: c.companyName || "",
        rolePosition: c.rolePosition || "",
        round: c.round || "",
        jobDescription: c.jobDescription || "",
        introduction: c.introduction || "",
        resumeSource: c.resumeSource,
        resumeFileName: c.resumeFileName,
        resumeFileSize: c.resumeFileSize,
        resumeText: c.resumeText || "",
        submissionUpdatedAt: c.submissionUpdatedAt,
      },
    });
  } catch (err) {
    console.error("[Load Submission Error]:", err);
    res.status(500).json({ error: "Failed to load submission" });
  }
});

const updateSubmissionSchema = z.object({
  email: z.string().email().optional(),
  editToken: z.string().optional(),
  companyName: z.string().trim().max(160).optional(),
  rolePosition: z.string().trim().max(160).optional(),
  round: z.string().trim().max(120).optional(),
  jobDescription: z.string().trim().max(25000).optional(),
  introduction: z.string().trim().max(6000).optional(),
  resumeText: z.string().trim().max(40000).optional(),
  resumeSource: z.enum(["UPLOAD", "PASTE", "NONE"]).optional(),
});

publicRouter.put(
  "/bookings/:bookingCode/submission",
  bookingLimiter,
  upload.single("resume"),
  async (req, res) => {
    try {
      const parsed = updateSubmissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || "Invalid submission data",
        });
        return;
      }

      const data = parsed.data;
      const authResult = await authorizeCandidateSubmissionAccess(
        String(req.params.bookingCode),
        { email: data.email, editToken: data.editToken }
      );

      if (!authResult.booking) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const { booking } = authResult;
      const c = booking.candidate;
      const now = new Date();

      const updateData: Prisma.CandidateUpdateInput = {
        submissionUpdatedAt: now,
      };

      if (data.companyName !== undefined) {
        updateData.companyName = data.companyName || null;
      }
      if (data.rolePosition !== undefined) {
        updateData.rolePosition = data.rolePosition || null;
      }
      if (data.round !== undefined) {
        updateData.round = data.round || null;
      }
      if (data.jobDescription !== undefined && data.jobDescription !== (c.jobDescription || "")) {
        updateData.jobDescription = data.jobDescription || null;
        updateData.jdUpdatedAt = now;
      }
      if (data.introduction !== undefined && data.introduction !== (c.introduction || "")) {
        updateData.introduction = data.introduction || null;
        updateData.introUpdatedAt = now;
      }

      if (req.file) {
        if (!isAllowedResumeFile(req.file.mimetype, req.file.originalname)) {
          res.status(400).json({ error: "Only PDF and DOCX files are supported" });
          return;
        }
        const extractedText = await extractResumeText(
          req.file.buffer,
          req.file.mimetype,
          req.file.originalname
        );
        const mimeType = normalizeResumeMime(req.file.mimetype, req.file.originalname);

        updateData.resumeSource = "UPLOAD";
        updateData.resumeFileName = req.file.originalname;
        updateData.resumeMimeType = mimeType;
        updateData.resumeFileSize = req.file.size;
        updateData.resumeText = extractedText || data.resumeText || null;
        updateData.resumeUpdatedAt = now;

        await prisma.candidateResumeFile.upsert({
          where: { candidateId: c.id },
          create: {
            candidateId: c.id,
            fileName: req.file.originalname,
            mimeType,
            fileSize: req.file.size,
            fileData: new Uint8Array(req.file.buffer),
          },
          update: {
            fileName: req.file.originalname,
            mimeType,
            fileSize: req.file.size,
            fileData: new Uint8Array(req.file.buffer),
          },
        });
      } else if (data.resumeSource === "NONE") {
        updateData.resumeSource = null;
        updateData.resumeFileName = null;
        updateData.resumeMimeType = null;
        updateData.resumeFileSize = null;
        updateData.resumeText = null;
        updateData.resumeUpdatedAt = now;
        await prisma.candidateResumeFile.deleteMany({ where: { candidateId: c.id } });
      } else if (data.resumeSource === "PASTE" && data.resumeText !== undefined) {
        updateData.resumeSource = data.resumeText ? "PASTE" : null;
        updateData.resumeFileName = null;
        updateData.resumeMimeType = null;
        updateData.resumeFileSize = null;
        updateData.resumeText = data.resumeText || null;
        updateData.resumeUpdatedAt = now;
        await prisma.candidateResumeFile.deleteMany({ where: { candidateId: c.id } });
      }

      const updated = await prisma.candidate.update({
        where: { id: c.id },
        data: updateData,
      });

      res.json({
        submission: {
          companyName: updated.companyName || "",
          rolePosition: updated.rolePosition || "",
          round: updated.round || "",
          jobDescription: updated.jobDescription || "",
          introduction: updated.introduction || "",
          resumeSource: updated.resumeSource,
          resumeFileName: updated.resumeFileName,
          resumeFileSize: updated.resumeFileSize,
          resumeText: updated.resumeText || "",
          submissionUpdatedAt: updated.submissionUpdatedAt,
        },
      });
    } catch (err) {
      console.error("[Update Submission Error]:", err);
      res.status(500).json({ error: "Failed to update submission" });
    }
  }
);

publicRouter.post(
  "/bookings/:bookingCode/cancel",
  bookingLimiter,
  async (req, res) => {
    try {
      const authResult = await authorizeCandidateSubmissionAccess(
        String(req.params.bookingCode),
        {
          email: typeof req.body?.email === "string" ? req.body.email : undefined,
          editToken:
            typeof req.body?.editToken === "string"
              ? req.body.editToken
              : undefined,
        }
      );

      if (!authResult.booking) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const booking = authResult.booking;
      if (booking.status === "CANCELLED") {
        res.status(400).json({ error: "Booking is already cancelled" });
        return;
      }

      if (booking.googleEventId) {
        try {
          await deleteGoogleCalendarEvent(
            booking.ownerId,
            booking.googleEventId
          );
        } catch (err) {
          console.error("[Candidate Cancel GCal Error]:", err);
          res.status(502).json({
            error: "Failed to remove event from Google Calendar",
          });
          return;
        }
      }

      const owner = await prisma.owner.findUnique({
        where: { id: booking.ownerId },
        select: { name: true },
      });

      const updated = await prisma.booking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          activeSlotKey: null,
        },
      });
      invalidateGoogleBusyCache(booking.ownerId);

      await sendBookingEmail("CANCELLATION", {
        bookingCode: updated.bookingCode,
        candidateName: booking.candidate.fullName,
        candidateEmail: booking.candidate.email,
        companyName: booking.candidate.companyName,
        round: booking.candidate.round,
        startTime: updated.startTime,
        endTime: updated.endTime,
        timezone: updated.timezone,
        interviewerName: owner?.name || "Interviewer",
      });

      res.json({
        booking: {
          bookingCode: updated.bookingCode,
          status: updated.status,
        },
      });
    } catch (err) {
      console.error("[Candidate Cancel Booking Error]:", err);
      res.status(500).json({ error: "Failed to cancel appointment" });
    }
  }
);
