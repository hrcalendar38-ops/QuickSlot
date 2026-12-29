import { Router } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { addMinutes } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { prisma } from "../lib/prisma";
import { AuthenticatedRequest, requireOwner } from "../lib/auth";
import {
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  isSlotFreeOnGoogleCalendar,
  syncGoogleCalendarBookings,
  updateGoogleCalendarEvent,
} from "../lib/googleCalendar";
import { sendBookingEmail } from "../lib/email";
import { invalidateGoogleBusyCache } from "../lib/slots";
import { invalidatePublicInfoCache } from "./public";

export const adminRouter = Router();
adminRouter.use(requireOwner);

adminRouter.get("/bookings", async (req: AuthenticatedRequest, res) => {
  const filter = String(req.query.filter || "all");
  const search = String(req.query.search || "").trim();
  const now = new Date();

  const where: Prisma.BookingWhereInput = {
    ownerId: req.owner!.ownerId,
  };

  if (filter === "upcoming") {
    where.status = { in: ["PENDING", "CONFIRMED"] };
    where.startTime = { gte: now };
  } else if (filter === "sync_failed") {
    where.status = "SYNC_FAILED";
  }

  if (search) {
    where.OR = [
      { bookingCode: { contains: search, mode: "insensitive" } },
      { candidate: { fullName: { contains: search, mode: "insensitive" } } },
      { candidate: { email: { contains: search, mode: "insensitive" } } },
      { candidate: { phone: { contains: search, mode: "insensitive" } } },
      { candidate: { companyName: { contains: search, mode: "insensitive" } } },
      { candidate: { round: { contains: search, mode: "insensitive" } } },
    ];
  }

  const bookings = await prisma.booking.findMany({
    where,
    orderBy: { startTime: filter === "upcoming" ? "asc" : "desc" },
    include: {
      candidate: true,
    },
  });

  res.json({ bookings });
});

adminRouter.get(
  "/bookings/:id/resume",
  async (req: AuthenticatedRequest, res) => {
    const booking = await prisma.booking.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
      include: {
        candidate: {
          include: { resumeFile: true },
        },
      },
    });

    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    const file = booking.candidate.resumeFile;
    if (file) {
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${encodeURIComponent(file.fileName)}"`
      );
      res.send(Buffer.from(file.fileData));
      return;
    }

    if (booking.candidate.resumeText) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="resume-${booking.bookingCode}.txt"`
      );
      res.send(booking.candidate.resumeText);
      return;
    }

    res.status(404).json({ error: "No resume available for this candidate" });
  }
);

adminRouter.post(
  "/bookings/:id/cancel",
  async (req: AuthenticatedRequest, res) => {
    const booking = await prisma.booking.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
    });

    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    if (booking.status === "CANCELLED") {
      res.status(400).json({ error: "Booking is already cancelled" });
      return;
    }

    if (booking.googleEventId) {
      try {
        await deleteGoogleCalendarEvent(
          req.owner!.ownerId,
          booking.googleEventId
        );
      } catch (err) {
        console.error("[Admin Cancel GCal Error]:", err);
        res
          .status(502)
          .json({ error: "Failed to remove event from Google Calendar" });
        return;
      }
    }

    const updated = await prisma.booking.update({
      where: { id: booking.id },
      data: {
        status: "CANCELLED",
        activeSlotKey: null,
      },
      include: { candidate: true },
    });
    invalidateGoogleBusyCache(req.owner!.ownerId);

    await sendBookingEmail("CANCELLATION", {
      bookingCode: updated.bookingCode,
      candidateName: updated.candidate.fullName,
      candidateEmail: updated.candidate.email,
      companyName: updated.candidate.companyName,
      round: updated.candidate.round,
      startTime: updated.startTime,
      endTime: updated.endTime,
      timezone: updated.timezone,
      interviewerName: req.owner!.name,
    });

    res.json({ booking: updated });
  }
);

adminRouter.post(
  "/bookings/:id/reschedule",
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      startTime: z.string().datetime("Invalid new start time"),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Valid new start time required" });
      return;
    }

    const booking = await prisma.booking.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
      include: { candidate: true },
    });

    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (booking.status === "CANCELLED") {
      res.status(400).json({ error: "Cannot reschedule a cancelled booking" });
      return;
    }

    const newStart = new Date(parsed.data.startTime);
    const newEnd = addMinutes(newStart, booking.durationMinutes);
    const newBookingDate = formatInTimeZone(newStart, booking.timezone, "yyyy-MM-dd");

    const fb = await isSlotFreeOnGoogleCalendar(req.owner!.ownerId, newStart, newEnd);
    if (fb.connected && !fb.isFree) {
      res.status(409).json({ error: "New time conflicts with Google Calendar" });
      return;
    }

    try {
      const updated = await prisma.$transaction(
        async (tx) => {
          const conflict = await tx.booking.findFirst({
            where: {
              ownerId: req.owner!.ownerId,
              id: { not: booking.id },
              status: { in: ["PENDING", "CONFIRMED"] },
              startTime: { lt: newEnd },
              endTime: { gt: newStart },
            },
          });
          if (conflict) throw new Error("CONFLICT");

          return tx.booking.update({
            where: { id: booking.id },
            data: {
              startTime: newStart,
              endTime: newEnd,
              bookingDate: newBookingDate,
              activeSlotKey: `${req.owner!.ownerId}_${newStart.toISOString()}`,
            },
            include: { candidate: true },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      if (booking.googleEventId) {
        await updateGoogleCalendarEvent(req.owner!.ownerId, booking.googleEventId, {
          startTime: newStart,
          endTime: newEnd,
          timezone: booking.timezone,
        });
      }

      await sendBookingEmail("RESCHEDULE", {
        bookingCode: updated.bookingCode,
        candidateName: updated.candidate.fullName,
        candidateEmail: updated.candidate.email,
        companyName: updated.candidate.companyName,
        round: updated.candidate.round,
        startTime: updated.startTime,
        endTime: updated.endTime,
        timezone: updated.timezone,
        interviewerName: req.owner!.name,
      });

      invalidateGoogleBusyCache(req.owner!.ownerId);
      res.json({ booking: updated });
    } catch (err) {
      if (err instanceof Error && err.message === "CONFLICT") {
        res.status(409).json({ error: "Selected time slot is already booked" });
        return;
      }
      console.error("[Reschedule Error]:", err);
      res.status(500).json({ error: "Failed to reschedule booking" });
    }
  }
);

adminRouter.post(
  "/bookings/:id/retry-sync",
  async (req: AuthenticatedRequest, res) => {
    const booking = await prisma.booking.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
      include: { candidate: true },
    });

    if (!booking || booking.status !== "SYNC_FAILED") {
      res.status(400).json({ error: "Only SYNC_FAILED bookings can be retried" });
      return;
    }

    const googleEventId = await createGoogleCalendarEvent({
      ownerId: req.owner!.ownerId,
      bookingCode: booking.bookingCode,
      startTime: booking.startTime,
      endTime: booking.endTime,
      timezone: booking.timezone,
      candidateName: booking.candidate.fullName,
      candidateEmail: booking.candidate.email,
      candidatePhone: booking.candidate.phone,
      companyName: booking.candidate.companyName,
      round: booking.candidate.round,
      message: booking.candidate.message,
    });

    if (!googleEventId) {
      res.status(400).json({ error: "Google Calendar is not connected" });
      return;
    }

    const updated = await prisma.booking.update({
      where: { id: booking.id },
      data: {
        status: "CONFIRMED",
        googleEventId,
        activeSlotKey: `${req.owner!.ownerId}_${booking.startTime.toISOString()}`,
      },
      include: { candidate: true },
    });

    res.json({ booking: updated });
  }
);

adminRouter.delete(
  "/bookings/:id",
  async (req: AuthenticatedRequest, res) => {
    const booking = await prisma.booking.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
    });

    if (!booking) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    if (booking.googleEventId && booking.status !== "CANCELLED") {
      try {
        await deleteGoogleCalendarEvent(
          req.owner!.ownerId,
          booking.googleEventId
        );
      } catch (err) {
        console.error("[Delete Booking GCal Error]:", err);
      }
    }

    await prisma.booking.delete({ where: { id: booking.id } });
    invalidateGoogleBusyCache(req.owner!.ownerId);
    res.json({ success: true });
  }
);

adminRouter.delete("/bookings", async (req: AuthenticatedRequest, res) => {
  const bookings = await prisma.booking.findMany({
    where: { ownerId: req.owner!.ownerId },
    select: { id: true, googleEventId: true, status: true },
  });

  for (const b of bookings) {
    if (b.googleEventId && b.status !== "CANCELLED") {
      try {
        await deleteGoogleCalendarEvent(req.owner!.ownerId, b.googleEventId);
      } catch (err) {
        console.error("[Clear All Bookings GCal Error]:", err);
      }
    }
  }

  await prisma.booking.deleteMany({
    where: { ownerId: req.owner!.ownerId },
  });

  res.json({ success: true, deleted: bookings.length });
});

adminRouter.post("/sync", async (req: AuthenticatedRequest, res) => {
  try {
    const result = await syncGoogleCalendarBookings(req.owner!.ownerId);
    invalidateGoogleBusyCache(req.owner!.ownerId);
    res.json(result);
  } catch (err) {
    console.error("[Admin Sync Error]:", err);
    res.status(500).json({ error: "Failed to sync with Google Calendar" });
  }
});

const settingsSchema = z.object({
  workingDays: z.array(z.number().int().min(0).max(6)).min(1),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  interviewDuration: z.number().int().min(10).max(120),
  breakStartTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  breakEndTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  bufferMinutes: z.number().int().min(0).max(60),
  maxInterviewsPerDay: z.number().int().min(1).max(50),
  bookingWindowDays: z.number().int().min(1).max(90),
  timezone: z.string().min(2),
});

adminRouter.get("/settings", async (req: AuthenticatedRequest, res) => {
  const settings = await prisma.availabilitySettings.findUnique({
    where: { ownerId: req.owner!.ownerId },
  });
  invalidateGoogleBusyCache(req.owner!.ownerId);
  invalidatePublicInfoCache();
  res.json({ settings });
});

adminRouter.put("/settings", async (req: AuthenticatedRequest, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || "Invalid settings",
    });
    return;
  }

  const d = parsed.data;
  if (d.endTime <= d.startTime) {
    res.status(400).json({ error: "End time must be after start time" });
    return;
  }

  const settings = await prisma.availabilitySettings.upsert({
    where: { ownerId: req.owner!.ownerId },
    create: {
      ownerId: req.owner!.ownerId,
      workingDays: d.workingDays,
      startTime: d.startTime,
      endTime: d.endTime,
      interviewDuration: d.interviewDuration,
      breakStartTime: d.breakStartTime || null,
      breakEndTime: d.breakEndTime || null,
      bufferMinutes: d.bufferMinutes,
      maxInterviewsPerDay: d.maxInterviewsPerDay,
      bookingWindowDays: d.bookingWindowDays,
      timezone: "Asia/Kolkata",
    },
    update: {
      workingDays: d.workingDays,
      startTime: d.startTime,
      endTime: d.endTime,
      interviewDuration: d.interviewDuration,
      breakStartTime: null,
      breakEndTime: null,
      bufferMinutes: d.bufferMinutes,
      maxInterviewsPerDay: d.maxInterviewsPerDay,
      bookingWindowDays: d.bookingWindowDays,
      timezone: "Asia/Kolkata",
    },
  });

  invalidateGoogleBusyCache(req.owner!.ownerId);
  invalidatePublicInfoCache();
  res.json({ settings });
});

adminRouter.get("/blocked-dates", async (req: AuthenticatedRequest, res) => {
  const blockedDates = await prisma.blockedDate.findMany({
    where: { ownerId: req.owner!.ownerId },
    orderBy: [{ blockedDate: "asc" }, { startTime: "asc" }],
  });
  res.json({ blockedDates });
});

adminRouter.post("/blocked-dates", async (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    blockedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .optional()
      .or(z.literal("")),
    endTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .nullable()
      .optional()
      .or(z.literal("")),
    reason: z.string().trim().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Valid YYYY-MM-DD date and HH:mm time required" });
    return;
  }

  const startTime = parsed.data.startTime || null;
  const endTime = parsed.data.endTime || null;

  if ((startTime && !endTime) || (!startTime && endTime)) {
    res.status(400).json({
      error: "Both start time and end time are required for a time-range block",
    });
    return;
  }

  if (startTime && endTime && endTime <= startTime) {
    res.status(400).json({ error: "End time must be after start time" });
    return;
  }

  const blocked = await prisma.blockedDate.create({
    data: {
      ownerId: req.owner!.ownerId,
      blockedDate: parsed.data.blockedDate,
      startTime,
      endTime,
      reason: parsed.data.reason || "Blocked by owner",
    },
  });

  invalidateGoogleBusyCache(req.owner!.ownerId);
  res.status(201).json({ blockedDate: blocked });
});

adminRouter.delete(
  "/blocked-dates/:id",
  async (req: AuthenticatedRequest, res) => {
    await prisma.blockedDate.deleteMany({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
    });
    invalidateGoogleBusyCache(req.owner!.ownerId);
    res.json({ success: true });
  }
);

adminRouter.delete("/blocked-dates", async (req: AuthenticatedRequest, res) => {
  await prisma.blockedDate.deleteMany({
    where: { ownerId: req.owner!.ownerId },
  });
  res.json({ success: true });
});
