import { Router } from "express";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import multer from "multer";
import { z } from "zod";
import { Prisma, ProfileStatus } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { AuthenticatedRequest, requireOwner } from "../lib/auth";
import {
  ensureActiveAgreement,
  MAX_STUDENT_DOC_BYTES,
  notifyStudent,
  recordAdminAudit,
} from "../lib/studentHelpers";
import { decryptToken } from "../lib/crypto";
import { deleteGoogleCalendarEvent } from "../lib/googleCalendar";
import { invalidateGoogleBusyCache } from "../lib/slots";

export const adminStudentsRouter = Router();
adminStudentsRouter.use(requireOwner);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STUDENT_DOC_BYTES },
});

function generateTempPassword(): string {
  return `Trn@${crypto.randomBytes(4).toString("hex")}`;
}

async function generateUniqueStudentId(): Promise<string> {
  const existing = await prisma.studentAccount.findMany({
    where: { studentId: { startsWith: "C-" } },
    select: { studentId: true },
  });
  let maxNum = 0;
  for (const row of existing) {
    const suffix = row.studentId.slice(2);
    if (/^\d{4}$/.test(suffix)) {
      const n = Number(suffix);
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = (maxNum % 9999) + 1;
  return `C-${String(nextNum).padStart(4, "0")}`;
}

// GET /api/admin/students — List + Search + Stats
adminStudentsRouter.get("/students", async (req: AuthenticatedRequest, res) => {
  try {
    const ownerId = req.owner!.ownerId;
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "ALL").trim();

    const allAccounts = await prisma.studentAccount.findMany({
      where: { ownerId },
      select: { profileStatus: true },
    });

    const stats = {
      total: allAccounts.length,
      incomplete: allAccounts.filter(
        (s) =>
          s.profileStatus === "ACCOUNT_CREATED" ||
          s.profileStatus === "PROFILE_INCOMPLETE"
      ).length,
      awaitingApproval: allAccounts.filter(
        (s) =>
          s.profileStatus === "PROFILE_SUBMITTED" ||
          s.profileStatus === "UNDER_ADMIN_REVIEW"
      ).length,
      approved: allAccounts.filter((s) => s.profileStatus === "APPROVED").length,
      rejected: allAccounts.filter((s) => s.profileStatus === "REJECTED").length,
      changesRequested: allAccounts.filter(
        (s) => s.profileStatus === "CHANGES_REQUESTED"
      ).length,
    };

    const where: Prisma.StudentAccountWhereInput = { ownerId };
    if (status && status !== "ALL") {
      if (status === "AWAITING_APPROVAL") {
        where.profileStatus = {
          in: ["PROFILE_SUBMITTED", "UNDER_ADMIN_REVIEW"],
        };
      } else if (status === "INCOMPLETE") {
        where.profileStatus = {
          in: ["ACCOUNT_CREATED", "PROFILE_INCOMPLETE"],
        };
      } else {
        where.profileStatus = status as ProfileStatus;
      }
    }

    if (search) {
      where.OR = [
        { fullName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { studentId: { contains: search, mode: "insensitive" } },
      ];
    }

    const students = await prisma.studentAccount.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        studentId: true,
        fullName: true,
        email: true,
        isActive: true,
        mustChangePassword: true,
        hasLoggedIn: true,
        profileStatus: true,
        lastLoginAt: true,
        createdAt: true,
        profile: {
          select: {
            completionPercent: true,
            collegeName: true,
            course: true,
            branch: true,
            panMasked: true,
            submittedAt: true,
          },
        },
        _count: {
          select: { documents: true, bookings: true },
        },
      },
    });

    res.json({ stats, students });
  } catch (err) {
    console.error("[Admin List Students Error]:", err);
    res.status(500).json({ error: "Failed to load student accounts" });
  }
});

// POST /api/admin/students — Create Student Account
const createStudentSchema = z.object({
  fullName: z.string().trim().min(2, "Student name is required").max(120),
  email: z.string().trim().email("Valid student email is required"),
  studentId: z.string().trim().min(3).max(40).optional().or(z.literal("")),
  temporaryPassword: z.string().min(6).max(64).optional().or(z.literal("")),
});

adminStudentsRouter.post(
  "/students",
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = createStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || "Invalid student details",
        });
        return;
      }

      const data = parsed.data;
      const normalizedEmail = data.email.toLowerCase();
      const existingEmail = await prisma.studentAccount.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (existingEmail) {
        res.status(409).json({
          error: "A student account with this email already exists.",
        });
        return;
      }

      const studentId = data.studentId
        ? data.studentId.toUpperCase()
        : await generateUniqueStudentId();

      const existingStudentId = await prisma.studentAccount.findUnique({
        where: { studentId },
        select: { id: true },
      });
      if (existingStudentId) {
        res.status(409).json({
          error: "This Student ID is already assigned to another student.",
        });
        return;
      }

      const temporaryPassword =
        data.temporaryPassword || generateTempPassword();
      const passwordHash = await bcrypt.hash(temporaryPassword, 12);

      const student = await prisma.studentAccount.create({
        data: {
          ownerId: req.owner!.ownerId,
          studentId,
          fullName: data.fullName,
          email: normalizedEmail,
          passwordHash,
          isActive: true,
          mustChangePassword: true,
          hasLoggedIn: false,
          profileStatus: "ACCOUNT_CREATED",
          profile: {
            create: {
              fullName: data.fullName,
              primaryEmail: normalizedEmail,
              completionPercent: 0,
            },
          },
        },
        select: {
          id: true,
          studentId: true,
          fullName: true,
          email: true,
          isActive: true,
          profileStatus: true,
          createdAt: true,
        },
      });

      await notifyStudent({
        studentAccountId: student.id,
        title: "Student Account Created",
        message: `Welcome ${student.fullName}! Your Student ID is ${student.studentId}. Please complete your profile and accept the agreement to request approval for interview booking.`,
        type: "ACCOUNT_CREATED",
        email: student.email,
      });

      await recordAdminAudit({
        ownerId: req.owner!.ownerId,
        ownerEmail: req.owner!.email,
        action: "CREATE_STUDENT_ACCOUNT",
        targetStudentId: student.studentId,
        details: `Created account for ${student.fullName} (${student.email})`,
      });

      res.status(201).json({
        student,
        temporaryPassword,
      });
    } catch (err) {
      console.error("[Admin Create Student Error]:", err);
      res.status(500).json({ error: "Failed to create student account" });
    }
  }
);

// PATCH /api/admin/students/:id/status — Activate / Deactivate
adminStudentsRouter.patch(
  "/students/:id/status",
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "isActive boolean is required" });
      return;
    }

    const student = await prisma.studentAccount.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
    });
    if (!student) {
      res.status(404).json({ error: "Student account not found" });
      return;
    }

    const updated = await prisma.studentAccount.update({
      where: { id: student.id },
      data: { isActive: parsed.data.isActive },
      select: { id: true, studentId: true, isActive: true },
    });

    await recordAdminAudit({
      ownerId: req.owner!.ownerId,
      ownerEmail: req.owner!.email,
      action: parsed.data.isActive
        ? "ACTIVATE_STUDENT_ACCOUNT"
        : "DEACTIVATE_STUDENT_ACCOUNT",
      targetStudentId: student.studentId,
    });

    res.json({ student: updated });
  }
);

// POST /api/admin/students/:id/reset-password — Reset Password
adminStudentsRouter.post(
  "/students/:id/reset-password",
  async (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      newPassword: z.string().min(6).max(64).optional().or(z.literal("")),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: "Password must be at least 6 characters" });
      return;
    }

    const student = await prisma.studentAccount.findFirst({
      where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
    });
    if (!student) {
      res.status(404).json({ error: "Student account not found" });
      return;
    }

    const temporaryPassword =
      parsed.data.newPassword || generateTempPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);

    await prisma.studentAccount.update({
      where: { id: student.id },
      data: { passwordHash, mustChangePassword: true },
    });

    await recordAdminAudit({
      ownerId: req.owner!.ownerId,
      ownerEmail: req.owner!.email,
      action: "RESET_STUDENT_PASSWORD",
      targetStudentId: student.studentId,
    });

    res.json({ temporaryPassword });
  }
);

// DELETE /api/admin/students/:id — Permanently Delete Candidate Account
adminStudentsRouter.delete(
  "/students/:id",
  async (req: AuthenticatedRequest, res) => {
    try {
      const ownerId = req.owner!.ownerId;
      const student = await prisma.studentAccount.findFirst({
        where: { id: String(req.params.id), ownerId },
        select: { id: true, studentId: true, fullName: true, email: true },
      });

      if (!student) {
        res.status(404).json({ error: "Candidate account not found" });
        return;
      }

      const bookings = await prisma.booking.findMany({
        where: { studentAccountId: student.id, ownerId },
        select: { id: true, googleEventId: true, status: true },
      });

      for (const b of bookings) {
        if (b.googleEventId && b.status !== "CANCELLED") {
          try {
            await deleteGoogleCalendarEvent(ownerId, b.googleEventId);
          } catch (err) {
            console.error("[Delete Candidate GCal Error]:", err);
          }
        }
      }

      await prisma.$transaction([
        prisma.booking.deleteMany({
          where: { studentAccountId: student.id, ownerId },
        }),
        prisma.studentAccount.delete({
          where: { id: student.id },
        }),
      ]);

      invalidateGoogleBusyCache(ownerId);

      await recordAdminAudit({
        ownerId,
        ownerEmail: req.owner!.email,
        action: "DELETE_CANDIDATE_ACCOUNT",
        targetStudentId: student.studentId,
        details: `Permanently deleted ${student.fullName} (${student.email})`,
      });

      res.json({ success: true });
    } catch (err) {
      console.error("[Admin Delete Candidate Error]:", err);
      res.status(500).json({ error: "Failed to delete candidate account" });
    }
  }
);

// GET /api/admin/students/:id — Complete Student Profile Review Details
adminStudentsRouter.get(
  "/students/:id",
  async (req: AuthenticatedRequest, res) => {
    try {
      const student = await prisma.studentAccount.findFirst({
        where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
        select: {
          id: true,
          studentId: true,
          fullName: true,
          email: true,
          isActive: true,
          hasLoggedIn: true,
          profileStatus: true,
          lastLoginAt: true,
          createdAt: true,
          profile: {
            select: {
              id: true,
              fullName: true,
              fatherName: true,
              motherName: true,
              dateOfBirth: true,
              gender: true,
              primaryEmail: true,
              mobileNumber: true,
              alternateMobileNumber: true,
              currentAddress: true,
              permanentAddress: true,
              state: true,
              city: true,
              pinCode: true,
              collegeName: true,
              course: true,
              branch: true,
              currentSemester: true,
              graduationYear: true,
              cgpaOrPercentage: true,
              tenthMarks: true,
              twelfthMarks: true,
              backlogs: true,
              panEncrypted: true,
              panMasked: true,
              panPasswordEncrypted: true,
              hasPanPassword: true,
              submitted10th: true,
              reason10th: true,
              submitted12th: true,
              reason12th: true,
              submittedHigherGrad: true,
              reasonHigherGrad: true,
              submittedBankDetails: true,
              reasonBankDetails: true,
              submittedMobile: true,
              mobileMissingReason: true,
              completionPercent: true,
              submittedAt: true,
              updatedAt: true,
            },
          },
          documents: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              docType: true,
              label: true,
              fileName: true,
              mimeType: true,
              fileSize: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          acceptances: {
            orderBy: { acceptedAt: "desc" },
            select: {
              id: true,
              agreementVersion: true,
              accepted: true,
              acceptedAt: true,
            },
          },
          approvals: {
            orderBy: { reviewedAt: "desc" },
            select: {
              id: true,
              status: true,
              adminComments: true,
              rejectionReason: true,
              reviewedByName: true,
              reviewedAt: true,
            },
          },
        },
      });

      if (!student) {
        res.status(404).json({ error: "Student account not found" });
        return;
      }

      let panNumber: string | null = null;
      let panPassword: string | null = null;
      if (student.profile?.panEncrypted) {
        try {
          panNumber = decryptToken(student.profile.panEncrypted);
        } catch {
          panNumber = student.profile.panMasked || null;
        }
      }
      if (student.profile?.panPasswordEncrypted) {
        try {
          panPassword = decryptToken(student.profile.panPasswordEncrypted);
        } catch {
          panPassword = null;
        }
      }

      const safeProfile = student.profile
        ? (() => {
            const {
              panEncrypted: _pe,
              panPasswordEncrypted: _ppe,
              ...rest
            } = student.profile;
            return {
              ...rest,
              panNumber,
              panPassword,
            };
          })()
        : null;

      res.json({
        student: {
          ...student,
          profile: safeProfile,
        },
      });
    } catch (err) {
      console.error("[Admin Get Student Detail Error]:", err);
      res.status(500).json({ error: "Failed to load student profile" });
    }
  }
);

// GET /api/admin/students/:id/documents/:docId — Authorized Admin Private Document Download
adminStudentsRouter.get(
  "/students/:id/documents/:docId",
  async (req: AuthenticatedRequest, res) => {
    const doc = await prisma.studentDocument.findFirst({
      where: {
        id: String(req.params.docId),
        studentAccount: {
          id: String(req.params.id),
          ownerId: req.owner!.ownerId,
        },
      },
    });

    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }

    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(doc.fileName)}"`
    );
    res.send(Buffer.from(doc.fileData));
  }
);

// POST /api/admin/students/:id/review — Approve, Reject, Request Changes, or Mark Under Review
const reviewSchema = z.object({
  decision: z.enum([
    "UNDER_ADMIN_REVIEW",
    "APPROVED",
    "REJECTED",
    "CHANGES_REQUESTED",
  ]),
  adminComments: z.string().trim().max(2000).optional().or(z.literal("")),
  rejectionReason: z.string().trim().max(2000).optional().or(z.literal("")),
});

adminStudentsRouter.post(
  "/students/:id/review",
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid review decision" });
        return;
      }

      const { decision, adminComments, rejectionReason } = parsed.data;
      if (decision === "REJECTED" && !rejectionReason?.trim()) {
        res.status(400).json({ error: "Rejection reason is required" });
        return;
      }
      if (decision === "CHANGES_REQUESTED" && !adminComments?.trim()) {
        res
          .status(400)
          .json({ error: "Comments are required when requesting changes" });
        return;
      }

      const student = await prisma.studentAccount.findFirst({
        where: { id: String(req.params.id), ownerId: req.owner!.ownerId },
      });
      if (!student) {
        res.status(404).json({ error: "Student account not found" });
        return;
      }

      const [updatedStudent, approval] = await prisma.$transaction([
        prisma.studentAccount.update({
          where: { id: student.id },
          data: { profileStatus: decision },
          select: { id: true, studentId: true, profileStatus: true },
        }),
        prisma.profileApproval.create({
          data: {
            studentAccountId: student.id,
            status: decision,
            adminComments: adminComments || null,
            rejectionReason: rejectionReason || null,
            reviewedByOwnerId: req.owner!.ownerId,
            reviewedByName: req.owner!.name,
          },
        }),
      ]);

      if (decision === "APPROVED") {
        await notifyStudent({
          studentAccountId: student.id,
          title: "Profile Approved",
          message:
            "Your student profile has been approved! You can now access and book placement interviews.",
          type: "APPROVED",
          email: student.email,
        });
      } else if (decision === "REJECTED") {
        await notifyStudent({
          studentAccountId: student.id,
          title: "Profile Rejected",
          message: `Your profile was rejected. Reason: ${rejectionReason}. Please update your profile and resubmit.`,
          type: "REJECTED",
          email: student.email,
        });
      } else if (decision === "CHANGES_REQUESTED") {
        await notifyStudent({
          studentAccountId: student.id,
          title: "Profile Corrections Requested",
          message: `Admin requested changes to your profile: ${adminComments}`,
          type: "CHANGES_REQUESTED",
          email: student.email,
        });
      }

      await recordAdminAudit({
        ownerId: req.owner!.ownerId,
        ownerEmail: req.owner!.email,
        action: `REVIEW_PROFILE_${decision}`,
        targetStudentId: student.studentId,
        details: rejectionReason || adminComments || `Marked as ${decision}`,
      });

      res.json({ student: updatedStudent, approval });
    } catch (err) {
      console.error("[Admin Review Student Error]:", err);
      res.status(500).json({ error: "Failed to save profile review" });
    }
  }
);

// GET /api/admin/agreement
adminStudentsRouter.get(
  "/agreement",
  async (req: AuthenticatedRequest, res) => {
    const agreement = await ensureActiveAgreement(req.owner!.ownerId);
    res.json({
      agreement: {
        id: agreement.id,
        version: agreement.version,
        title: agreement.title,
        contentText: agreement.contentText,
        pdfFileName: agreement.pdfFileName,
        pdfFileSize: agreement.pdfFileSize,
        updatedAt: agreement.updatedAt,
      },
    });
  }
);

// GET /api/admin/agreement/pdf
adminStudentsRouter.get(
  "/agreement/pdf",
  async (req: AuthenticatedRequest, res) => {
    const agreement = await ensureActiveAgreement(req.owner!.ownerId);
    if (!agreement.pdfFileData) {
      res.status(404).json({ error: "No agreement PDF uploaded" });
      return;
    }
    res.setHeader("Content-Type", agreement.pdfMimeType || "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(agreement.pdfFileName || "agreement.pdf")}"`
    );
    res.send(Buffer.from(agreement.pdfFileData));
  }
);

// PUT /api/admin/agreement — Upload/Update Configurable Agreement
adminStudentsRouter.put(
  "/agreement",
  upload.single("agreementPdf"),
  async (req: AuthenticatedRequest, res) => {
    try {
      const schema = z.object({
        title: z.string().trim().min(2).max(160),
        version: z.string().trim().min(1).max(40),
        contentText: z.string().trim().max(40000).optional().or(z.literal("")),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || "Invalid agreement details",
        });
        return;
      }

      if (req.file) {
        const isPdf =
          req.file.mimetype === "application/pdf" ||
          req.file.originalname.toLowerCase().endsWith(".pdf");
        if (!isPdf) {
          res.status(400).json({ error: "Agreement file must be a PDF" });
          return;
        }
      }

      const ownerId = req.owner!.ownerId;
      await prisma.studentAgreement.updateMany({
        where: { ownerId, isActive: true },
        data: { isActive: false },
      });

      const created = await prisma.studentAgreement.create({
        data: {
          ownerId,
          title: parsed.data.title,
          version: parsed.data.version,
          contentText: parsed.data.contentText || null,
          pdfFileName: req.file?.originalname || null,
          pdfMimeType: req.file ? "application/pdf" : null,
          pdfFileSize: req.file?.size || null,
          pdfFileData: req.file ? new Uint8Array(req.file.buffer) : null,
          isActive: true,
        },
        select: {
          id: true,
          version: true,
          title: true,
          contentText: true,
          pdfFileName: true,
          pdfFileSize: true,
          updatedAt: true,
        },
      });

      await recordAdminAudit({
        ownerId,
        ownerEmail: req.owner!.email,
        action: "UPDATE_STUDENT_AGREEMENT",
        details: `Published agreement ${created.title} (${created.version})`,
      });

      res.json({ agreement: created });
    } catch (err) {
      console.error("[Admin Update Agreement Error]:", err);
      res.status(500).json({ error: "Failed to update student agreement" });
    }
  }
);

// GET /api/admin/audit-logs
adminStudentsRouter.get(
  "/audit-logs",
  async (req: AuthenticatedRequest, res) => {
    const logs = await prisma.adminAuditLog.findMany({
      where: { ownerId: req.owner!.ownerId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({ logs });
  }
);
