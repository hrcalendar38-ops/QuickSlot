import { Router } from "express";
import bcrypt from "bcryptjs";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { DocumentType } from "@prisma/client";
import { prisma } from "../lib/prisma";
import {
  requireStudent,
  signStudentSession,
  STUDENT_COOKIE_NAME,
  StudentAuthenticatedRequest,
} from "../lib/studentAuth";
import {
  CRITICAL_PROFILE_FIELDS,
  encryptPan,
  ensureActiveAgreement,
  evaluateProfileCompletion,
  isValidPan,
  maskPan,
  MAX_STUDENT_DOC_BYTES,
  notifyStudent,
} from "../lib/studentHelpers";
import { deleteGoogleCalendarEvent } from "../lib/googleCalendar";
import { sendBookingEmail } from "../lib/email";
import { invalidateGoogleBusyCache } from "../lib/slots";
import { encryptToken } from "../lib/crypto";

export const studentRouter = Router();

const studentLoginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 12,
  message: { error: "Too many login attempts. Please wait a minute." },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_STUDENT_DOC_BYTES },
});

// POST /api/student/login — Admin-created accounts only (no public registration)
studentRouter.post("/login", studentLoginLimiter, async (req, res) => {
  try {
    const schema = z.object({
      identifier: z.string().trim().min(2, "Student ID or email is required"),
      password: z.string().min(4, "Password is required"),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid login credentials",
      });
      return;
    }

    const rawId = parsed.data.identifier.trim();
    const account = await prisma.studentAccount.findFirst({
      where: {
        OR: [
          { email: rawId.toLowerCase() },
          { studentId: rawId.toUpperCase() },
        ],
      },
    });

    if (!account) {
      res.status(401).json({ error: "Invalid Student ID/email or password" });
      return;
    }

    if (!account.isActive) {
      res.status(403).json({
        error: "Your account is deactivated. Please contact the administrator.",
      });
      return;
    }

    const valid = await bcrypt.compare(
      parsed.data.password,
      account.passwordHash
    );
    if (!valid) {
      res.status(401).json({ error: "Invalid Student ID/email or password" });
      return;
    }

    const isFirstLogin = !account.hasLoggedIn;
    const nextStatus =
      account.profileStatus === "ACCOUNT_CREATED"
        ? "PROFILE_INCOMPLETE"
        : account.profileStatus;

    const updated = await prisma.studentAccount.update({
      where: { id: account.id },
      data: {
        hasLoggedIn: true,
        lastLoginAt: new Date(),
        profileStatus: nextStatus,
      },
      select: {
        id: true,
        studentId: true,
        email: true,
        fullName: true,
        profileStatus: true,
        mustChangePassword: true,
      },
    });

    const token = await signStudentSession({
      studentAccountId: updated.id,
      studentId: updated.studentId,
      email: updated.email,
      fullName: updated.fullName,
    });

    const isProd =
      process.env.NODE_ENV === "production" || process.env.RENDER === "true";
    res.cookie(STUDENT_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isProd ? "none" : "lax",
      secure: isProd,
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
    });

    res.json({
      student: updated,
      isFirstLogin,
    });
  } catch (err) {
    console.error("[Student Login Error]:", err);
    res.status(500).json({ error: "Student authentication failed" });
  }
});

// POST /api/student/logout
studentRouter.post("/logout", (_req, res) => {
  res.clearCookie(STUDENT_COOKIE_NAME, { path: "/" });
  res.json({ success: true });
});

// GET /api/student/me — Full Student Dashboard & Profile Data (own data only)
studentRouter.get(
  "/me",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    try {
      const studentId = req.student!.id;
      const agreement = await ensureActiveAgreement(req.student!.ownerId);

      const account = await prisma.studentAccount.findUnique({
        where: { id: studentId },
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
              panMasked: true,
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
            where: { agreementId: agreement.id },
            take: 1,
          },
          approvals: {
            orderBy: { reviewedAt: "desc" },
            take: 5,
            select: {
              id: true,
              status: true,
              adminComments: true,
              rejectionReason: true,
              reviewedByName: true,
              reviewedAt: true,
            },
          },
          notifications: {
            orderBy: { createdAt: "desc" },
            take: 15,
          },
          bookings: {
            orderBy: { startTime: "desc" },
            select: {
              id: true,
              bookingCode: true,
              bookingDate: true,
              startTime: true,
              endTime: true,
              durationMinutes: true,
              timezone: true,
              status: true,
            },
          },
        },
      });

      if (!account) {
        res.status(404).json({ error: "Student account not found" });
        return;
      }

      const completion = evaluateProfileCompletion(
        account.profile,
        account.documents.map((d) => d.docType)
      );

      res.json({
        student: {
          ...account,
          completionPercent: completion.percent,
          missingFields: completion.missingFields,
          agreement: {
            id: agreement.id,
            version: agreement.version,
            title: agreement.title,
            contentText: agreement.contentText,
            hasPdf: Boolean(agreement.pdfFileName),
            pdfFileName: agreement.pdfFileName,
            accepted: Boolean(account.acceptances[0]?.accepted),
            acceptedAt: account.acceptances[0]?.acceptedAt || null,
          },
        },
      });
    } catch (err) {
      console.error("[Student Me Error]:", err);
      res.status(500).json({ error: "Failed to load student profile" });
    }
  }
);

// PUT /api/student/profile — Save Draft / Update Profile
const profileSchema = z.object({
  fullName: z.string().trim().max(120).optional().or(z.literal("")),
  fatherName: z.string().trim().max(120).optional().or(z.literal("")),
  motherName: z.string().trim().max(120).optional().or(z.literal("")),
  dateOfBirth: z.string().trim().max(30).optional().or(z.literal("")),
  gender: z.string().trim().max(40).optional().or(z.literal("")),
  primaryEmail: z.string().trim().email().optional().or(z.literal("")),
  mobileNumber: z.string().trim().max(25).optional().or(z.literal("")),
  alternateMobileNumber: z.string().trim().max(25).optional().or(z.literal("")),
  currentAddress: z.string().trim().max(500).optional().or(z.literal("")),
  permanentAddress: z.string().trim().max(500).optional().or(z.literal("")),
  state: z.string().trim().max(100).optional().or(z.literal("")),
  city: z.string().trim().max(100).optional().or(z.literal("")),
  pinCode: z.string().trim().max(15).optional().or(z.literal("")),
  collegeName: z.string().trim().max(200).optional().or(z.literal("")),
  course: z.string().trim().max(120).optional().or(z.literal("")),
  branch: z.string().trim().max(120).optional().or(z.literal("")),
  currentSemester: z.string().trim().max(40).optional().or(z.literal("")),
  graduationYear: z.string().trim().max(10).optional().or(z.literal("")),
  cgpaOrPercentage: z.string().trim().max(20).optional().or(z.literal("")),
  tenthMarks: z.string().trim().max(20).optional().or(z.literal("")),
  twelfthMarks: z.string().trim().max(20).optional().or(z.literal("")),
  backlogs: z.string().trim().max(20).optional().or(z.literal("")),
  panNumber: z.string().trim().max(20).optional().or(z.literal("")),
  panPassword: z.string().trim().max(100).optional().or(z.literal("")),
  submitted10th: z.boolean().nullable().optional(),
  reason10th: z.string().trim().max(1000).optional().or(z.literal("")),
  submitted12th: z.boolean().nullable().optional(),
  reason12th: z.string().trim().max(1000).optional().or(z.literal("")),
  submittedHigherGrad: z.boolean().nullable().optional(),
  reasonHigherGrad: z.string().trim().max(1000).optional().or(z.literal("")),
  submittedBankDetails: z.boolean().nullable().optional(),
  reasonBankDetails: z.string().trim().max(1000).optional().or(z.literal("")),
  submittedMobile: z.boolean().nullable().optional(),
  mobileMissingReason: z.string().trim().max(1000).optional().or(z.literal("")),
});

studentRouter.put(
  "/profile",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    try {
      const parsed = profileSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || "Invalid profile fields",
        });
        return;
      }

      const d = parsed.data;
      if (d.panNumber && !isValidPan(d.panNumber)) {
        res.status(400).json({
          error: "Invalid PAN format. Expected 10 characters (e.g. ABCDE1234F)",
        });
        return;
      }

      const docChecks = [
        { flag: d.submitted10th, reason: d.reason10th, label: "10th document" },
        { flag: d.submitted12th, reason: d.reason12th, label: "12th degree" },
        {
          flag: d.submittedHigherGrad,
          reason: d.reasonHigherGrad,
          label: "Higher Graduation degree",
        },
        {
          flag: d.submittedBankDetails,
          reason: d.reasonBankDetails,
          label: "Bank Details & Access",
        },
      ];
      for (const item of docChecks) {
        if (item.flag === false && !item.reason?.trim()) {
          res.status(400).json({
            error: `Please provide a reason for not submitting ${item.label}.`,
          });
          return;
        }
      }

      if (d.submittedMobile === false && !d.mobileMissingReason?.trim()) {
        res.status(400).json({
          error: "Please provide a reason for not submitting mobile.",
        });
        return;
      }

      const existingProfile = await prisma.studentProfile.findUnique({
        where: { studentAccountId: req.student!.id },
      });
      const docs = await prisma.studentDocument.findMany({
        where: { studentAccountId: req.student!.id },
        select: { docType: true },
      });

      const merged = {
        fullName: d.fullName ?? existingProfile?.fullName ?? req.student!.fullName,
        fatherName: d.fatherName ?? existingProfile?.fatherName ?? null,
        motherName: d.motherName ?? existingProfile?.motherName ?? null,
        dateOfBirth: d.dateOfBirth ?? existingProfile?.dateOfBirth ?? null,
        gender: d.gender ?? existingProfile?.gender ?? null,
        primaryEmail:
          d.primaryEmail || existingProfile?.primaryEmail || req.student!.email,
        mobileNumber: d.mobileNumber ?? existingProfile?.mobileNumber ?? null,
        alternateMobileNumber:
          d.alternateMobileNumber ?? existingProfile?.alternateMobileNumber ?? null,
        currentAddress:
          d.currentAddress ?? existingProfile?.currentAddress ?? null,
        permanentAddress:
          d.permanentAddress ?? existingProfile?.permanentAddress ?? null,
        state: d.state ?? existingProfile?.state ?? null,
        city: d.city ?? existingProfile?.city ?? null,
        pinCode: d.pinCode ?? existingProfile?.pinCode ?? null,
        collegeName: d.collegeName ?? existingProfile?.collegeName ?? null,
        course: d.course ?? existingProfile?.course ?? null,
        branch: d.branch ?? existingProfile?.branch ?? null,
        currentSemester:
          d.currentSemester ?? existingProfile?.currentSemester ?? null,
        graduationYear:
          d.graduationYear ?? existingProfile?.graduationYear ?? null,
        cgpaOrPercentage:
          d.cgpaOrPercentage ?? existingProfile?.cgpaOrPercentage ?? null,
        tenthMarks: d.tenthMarks ?? existingProfile?.tenthMarks ?? null,
        twelfthMarks: d.twelfthMarks ?? existingProfile?.twelfthMarks ?? null,
        backlogs: d.backlogs ?? existingProfile?.backlogs ?? null,
        submitted10th:
          d.submitted10th !== undefined
            ? d.submitted10th
            : existingProfile?.submitted10th ?? null,
        reason10th:
          d.submitted10th === true
            ? null
            : d.reason10th ?? existingProfile?.reason10th ?? null,
        submitted12th:
          d.submitted12th !== undefined
            ? d.submitted12th
            : existingProfile?.submitted12th ?? null,
        reason12th:
          d.submitted12th === true
            ? null
            : d.reason12th ?? existingProfile?.reason12th ?? null,
        submittedHigherGrad:
          d.submittedHigherGrad !== undefined
            ? d.submittedHigherGrad
            : existingProfile?.submittedHigherGrad ?? null,
        reasonHigherGrad:
          d.submittedHigherGrad === true
            ? null
            : d.reasonHigherGrad ?? existingProfile?.reasonHigherGrad ?? null,
        submittedBankDetails:
          d.submittedBankDetails !== undefined
            ? d.submittedBankDetails
            : existingProfile?.submittedBankDetails ?? null,
        reasonBankDetails:
          d.submittedBankDetails === true
            ? null
            : d.reasonBankDetails ?? existingProfile?.reasonBankDetails ?? null,
        submittedMobile:
          d.submittedMobile !== undefined
            ? d.submittedMobile
            : existingProfile?.submittedMobile ?? null,
        mobileMissingReason:
          d.submittedMobile === true
            ? null
            : d.mobileMissingReason ?? existingProfile?.mobileMissingReason ?? null,
      };

      const completion = evaluateProfileCompletion(
        merged,
        docs.map((x) => x.docType)
      );

      let panEncrypted = existingProfile?.panEncrypted ?? null;
      let panMasked = existingProfile?.panMasked ?? null;
      let panPasswordEncrypted = existingProfile?.panPasswordEncrypted ?? null;
      let hasPanPassword = existingProfile?.hasPanPassword ?? false;
      let panChanged = false;
      if (d.panNumber && d.panNumber.trim()) {
        const nextMasked = maskPan(d.panNumber);
        if (nextMasked !== existingProfile?.panMasked) {
          panChanged = true;
        }
        panEncrypted = encryptPan(d.panNumber);
        panMasked = nextMasked;
      }
      if (d.panPassword && d.panPassword.trim()) {
        panPasswordEncrypted = encryptToken(d.panPassword.trim());
        hasPanPassword = true;
      }

      // Check if an approved student modified critical identity/eligibility fields
      let nextStatus = req.student!.profileStatus;
      let requiresReapproval = false;
      if (nextStatus === "APPROVED" && existingProfile) {
        const criticalChanged =
          panChanged ||
          CRITICAL_PROFILE_FIELDS.some(
            (field) => (merged[field] || "") !== (existingProfile[field] || "")
          );
        if (criticalChanged) {
          nextStatus = "PROFILE_SUBMITTED";
          requiresReapproval = true;
        }
      } else if (nextStatus === "ACCOUNT_CREATED") {
        nextStatus = "PROFILE_INCOMPLETE";
      }

      const [updatedProfile] = await prisma.$transaction([
        prisma.studentProfile.upsert({
          where: { studentAccountId: req.student!.id },
          create: {
            studentAccountId: req.student!.id,
            ...merged,
            panEncrypted,
            panMasked,
            panPasswordEncrypted,
            hasPanPassword,
            completionPercent: completion.percent,
          },
          update: {
            ...merged,
            panEncrypted,
            panMasked,
            panPasswordEncrypted,
            hasPanPassword,
            completionPercent: completion.percent,
          },
          select: {
            id: true,
            completionPercent: true,
            panMasked: true,
            hasPanPassword: true,
          },
        }),
        prisma.studentAccount.update({
          where: { id: req.student!.id },
          data: {
            fullName: merged.fullName || req.student!.fullName,
            profileStatus: nextStatus,
          },
        }),
      ]);

      if (requiresReapproval) {
        await notifyStudent({
          studentAccountId: req.student!.id,
          title: "Re-Approval Required",
          message:
            "You updated critical identity or academic details. Your profile has been sent back for admin re-approval before booking new interviews.",
          type: "PROFILE_SUBMITTED",
        });
      }

      res.json({
        profile: updatedProfile,
        profileStatus: nextStatus,
        requiresReapproval,
        missingFields: completion.missingFields,
      });
    } catch (err) {
      console.error("[Student Save Profile Error]:", err);
      res.status(500).json({ error: "Failed to save student profile" });
    }
  }
);

// POST /api/student/documents — Upload Resume (PDF), Photo, PAN Card, Certificate, or Other
function isAllowedStudentDoc(
  docType: DocumentType,
  mimeType: string,
  fileName: string
): boolean {
  const lower = fileName.toLowerCase();
  const isPdf = mimeType === "application/pdf" || lower.endsWith(".pdf");
  const isImage =
    ["image/png", "image/jpeg", "image/jpg", "image/webp"].includes(mimeType) ||
    /\.(png|jpe?g|webp)$/.test(lower);

  if (docType === "RESUME") return isPdf;
  if (docType === "PHOTO") return isImage;
  return isPdf || isImage;
}

studentRouter.post(
  "/documents",
  requireStudent,
  upload.single("file"),
  async (req: StudentAuthenticatedRequest, res) => {
    try {
      const docType = String(req.body?.docType || "") as DocumentType;
      const validTypes: DocumentType[] = [
        "RESUME",
        "PHOTO",
        "PAN_CARD",
        "CERTIFICATE",
        "OTHER",
      ];
      if (!validTypes.includes(docType)) {
        res.status(400).json({ error: "Invalid document type" });
        return;
      }

      if (!req.file) {
        res.status(400).json({ error: "Please attach a file to upload" });
        return;
      }

      if (
        !isAllowedStudentDoc(docType, req.file.mimetype, req.file.originalname)
      ) {
        res.status(400).json({
          error:
            docType === "RESUME"
              ? "Resume must be a PDF file"
              : docType === "PHOTO"
                ? "Profile photograph must be PNG, JPG, or WEBP"
                : "Document must be PDF, PNG, JPG, or WEBP",
        });
        return;
      }

      const singleTypes: DocumentType[] = ["RESUME", "PHOTO", "PAN_CARD"];
      if (singleTypes.includes(docType)) {
        await prisma.studentDocument.deleteMany({
          where: { studentAccountId: req.student!.id, docType },
        });
      }

      const doc = await prisma.studentDocument.create({
        data: {
          studentAccountId: req.student!.id,
          docType,
          label:
            typeof req.body?.label === "string" ? req.body.label.trim() : null,
          fileName: req.file.originalname,
          mimeType: req.file.mimetype,
          fileSize: req.file.size,
          fileData: new Uint8Array(req.file.buffer),
        },
        select: {
          id: true,
          docType: true,
          label: true,
          fileName: true,
          mimeType: true,
          fileSize: true,
          createdAt: true,
        },
      });

      const [profile, allDocs] = await Promise.all([
        prisma.studentProfile.findUnique({
          where: { studentAccountId: req.student!.id },
        }),
        prisma.studentDocument.findMany({
          where: { studentAccountId: req.student!.id },
          select: { docType: true },
        }),
      ]);

      const completion = evaluateProfileCompletion(
        profile,
        allDocs.map((d) => d.docType)
      );

      if (profile) {
        await prisma.studentProfile.update({
          where: { id: profile.id },
          data: { completionPercent: completion.percent },
        });
      }

      if (
        req.student!.profileStatus === "APPROVED" &&
        (docType === "PAN_CARD" || docType === "CERTIFICATE")
      ) {
        await prisma.studentAccount.update({
          where: { id: req.student!.id },
          data: { profileStatus: "PROFILE_SUBMITTED" },
        });
      }

      res.status(201).json({
        document: doc,
        completionPercent: completion.percent,
      });
    } catch (err) {
      console.error("[Student Document Upload Error]:", err);
      res.status(500).json({ error: "Failed to upload document" });
    }
  }
);

// GET /api/student/documents/:docId — Own Private Document View
studentRouter.get(
  "/documents/:docId",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    const doc = await prisma.studentDocument.findFirst({
      where: {
        id: String(req.params.docId),
        studentAccountId: req.student!.id,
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

// DELETE /api/student/documents/:docId — Remove Own Document
studentRouter.delete(
  "/documents/:docId",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    await prisma.studentDocument.deleteMany({
      where: {
        id: String(req.params.docId),
        studentAccountId: req.student!.id,
      },
    });
    res.json({ success: true });
  }
);

// GET /api/student/agreement/pdf
studentRouter.get(
  "/agreement/pdf",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    const agreement = await ensureActiveAgreement(req.student!.ownerId);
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

// POST /api/student/agreement/accept
studentRouter.post(
  "/agreement/accept",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    const agreement = await ensureActiveAgreement(req.student!.ownerId);
    const acceptance = await prisma.agreementAcceptance.upsert({
      where: {
        studentAccountId_agreementId: {
          studentAccountId: req.student!.id,
          agreementId: agreement.id,
        },
      },
      create: {
        studentAccountId: req.student!.id,
        agreementId: agreement.id,
        agreementVersion: agreement.version,
        accepted: true,
        ipAddress: req.ip || null,
      },
      update: {
        agreementVersion: agreement.version,
        accepted: true,
        acceptedAt: new Date(),
        ipAddress: req.ip || null,
      },
    });
    res.json({ acceptance });
  }
);

// POST /api/student/profile/submit — Submit Complete Profile for Admin Approval
studentRouter.post(
  "/profile/submit",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    try {
      const studentId = req.student!.id;
      const agreement = await ensureActiveAgreement(req.student!.ownerId);
      const [profile, docs, acceptance] = await Promise.all([
        prisma.studentProfile.findUnique({
          where: { studentAccountId: studentId },
        }),
        prisma.studentDocument.findMany({
          where: { studentAccountId: studentId },
          select: { docType: true },
        }),
        prisma.agreementAcceptance.findUnique({
          where: {
            studentAccountId_agreementId: {
              studentAccountId: studentId,
              agreementId: agreement.id,
            },
          },
        }),
      ]);

      const completion = evaluateProfileCompletion(
        profile,
        docs.map((d) => d.docType)
      );

      if (completion.missingFields.length > 0) {
        res.status(400).json({
          error: `Please complete all mandatory fields before submitting: ${completion.missingFields
            .slice(0, 5)
            .join(", ")}${completion.missingFields.length > 5 ? "..." : ""}`,
          missingFields: completion.missingFields,
        });
        return;
      }

      if (!acceptance || !acceptance.accepted) {
        res.status(400).json({
          error: "You must accept the Student Agreement before submitting.",
        });
        return;
      }

      await prisma.$transaction([
        prisma.studentAccount.update({
          where: { id: studentId },
          data: { profileStatus: "PROFILE_SUBMITTED" },
        }),
        prisma.studentProfile.update({
          where: { studentAccountId: studentId },
          data: {
            completionPercent: 100,
            submittedAt: new Date(),
          },
        }),
      ]);

      await notifyStudent({
        studentAccountId: studentId,
        title: "Profile Submitted for Review",
        message:
          "Your profile and documents have been submitted. You will be notified once the administrator reviews and approves your profile.",
        type: "PROFILE_SUBMITTED",
        email: req.student!.email,
      });

      res.json({
        success: true,
        profileStatus: "PROFILE_SUBMITTED",
      });
    } catch (err) {
      console.error("[Student Submit Profile Error]:", err);
      res.status(500).json({ error: "Failed to submit profile" });
    }
  }
);

// POST /api/student/notifications/read-all
studentRouter.post(
  "/notifications/read-all",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    await prisma.studentNotification.updateMany({
      where: { studentAccountId: req.student!.id, isRead: false },
      data: { isRead: true },
    });
    res.json({ success: true });
  }
);

// POST /api/student/bookings/:bookingId/cancel — Student cancels their own booking
studentRouter.post(
  "/bookings/:bookingId/cancel",
  requireStudent,
  async (req: StudentAuthenticatedRequest, res) => {
    try {
      const booking = await prisma.booking.findFirst({
        where: {
          id: String(req.params.bookingId),
          studentAccountId: req.student!.id,
        },
        include: {
          candidate: true,
          owner: { select: { name: true } },
        },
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
            booking.ownerId,
            booking.googleEventId
          );
        } catch (err) {
          console.error("[Student Cancel GCal Error]:", err);
          res.status(502).json({
            error: "Failed to remove event from Google Calendar. Please try again.",
          });
          return;
        }
      }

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
        interviewerName: booking.owner.name,
      });

      res.json({ booking: updated });
    } catch (err) {
      console.error("[Student Cancel Booking Error]:", err);
      res.status(500).json({ error: "Failed to cancel appointment" });
    }
  }
);
