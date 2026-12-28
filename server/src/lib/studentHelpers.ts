import nodemailer from "nodemailer";
import { DocumentType } from "@prisma/client";
import { prisma } from "./prisma";
import { decryptToken, encryptToken } from "./crypto";

export const MAX_STUDENT_DOC_BYTES = 5 * 1024 * 1024; // 5 MB

export function isValidPan(pan: string): boolean {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan.trim().toUpperCase());
}

export function maskPan(pan: string): string {
  const clean = pan.trim().toUpperCase();
  if (clean.length !== 10) return "**********";
  return `${clean.slice(0, 2)}*****${clean.slice(7)}`;
}

export function encryptPan(pan: string): string {
  return encryptToken(pan.trim().toUpperCase());
}

export function decryptPan(encrypted: string): string {
  return decryptToken(encrypted);
}

export const CRITICAL_PROFILE_FIELDS = [
  "fullName",
  "dateOfBirth",
  "course",
  "graduationYear",
] as const;

export interface ProfileCompletionCheck {
  percent: number;
  missingFields: string[];
}

export function evaluateProfileCompletion(
  profile: {
    fullName?: string | null;
    fatherName?: string | null;
    motherName?: string | null;
    dateOfBirth?: string | null;
    gender?: string | null;
    primaryEmail?: string | null;
    mobileNumber?: string | null;
    currentAddress?: string | null;
    permanentAddress?: string | null;
    state?: string | null;
    city?: string | null;
    pinCode?: string | null;
    collegeName?: string | null;
    course?: string | null;
    branch?: string | null;
    currentSemester?: string | null;
    graduationYear?: string | null;
    cgpaOrPercentage?: string | null;
    tenthMarks?: string | null;
    twelfthMarks?: string | null;
    submittedAllDocuments?: boolean | null;
    documentsMissingReason?: string | null;
    submitted10th?: boolean | null;
    reason10th?: string | null;
    submitted12th?: boolean | null;
    reason12th?: string | null;
    submittedHigherGrad?: boolean | null;
    reasonHigherGrad?: string | null;
    submittedBankDetails?: boolean | null;
    reasonBankDetails?: string | null;
    submittedMobile?: boolean | null;
    mobileMissingReason?: string | null;
  } | null,
  docTypes: DocumentType[]
): ProfileCompletionCheck {
  const checks: Array<{ label: string; ok: boolean }> = [
    { label: "Full Name", ok: Boolean(profile?.fullName?.trim()) },
    { label: "Father's Name", ok: Boolean(profile?.fatherName?.trim()) },
    { label: "Mother's Name", ok: Boolean(profile?.motherName?.trim()) },
    { label: "Date of Birth", ok: Boolean(profile?.dateOfBirth?.trim()) },
    { label: "Gender", ok: Boolean(profile?.gender?.trim()) },
    { label: "Primary Email", ok: Boolean(profile?.primaryEmail?.trim()) },
    { label: "Mobile Number", ok: Boolean(profile?.mobileNumber?.trim()) },
    { label: "Current Address", ok: Boolean(profile?.currentAddress?.trim()) },
    { label: "State", ok: Boolean(profile?.state?.trim()) },
    { label: "City", ok: Boolean(profile?.city?.trim()) },
    { label: "PIN Code", ok: Boolean(profile?.pinCode?.trim()) },
    { label: "Highest Course Qualification", ok: Boolean(profile?.course?.trim()) },
    { label: "Passing Year", ok: Boolean(profile?.graduationYear?.trim()) },
    {
      label: "10th Marksheet / Certificate",
      ok:
        profile?.submitted10th === true ||
        (profile?.submitted10th === false &&
          Boolean(profile?.reason10th?.trim())),
    },
    {
      label: "12th Marksheet / Degree",
      ok:
        profile?.submitted12th === true ||
        (profile?.submitted12th === false &&
          Boolean(profile?.reason12th?.trim())),
    },
    {
      label: "Higher Graduation Degree",
      ok:
        profile?.submittedHigherGrad === true ||
        (profile?.submittedHigherGrad === false &&
          Boolean(profile?.reasonHigherGrad?.trim())),
    },
    {
      label: "Bank Details & Access",
      ok:
        profile?.submittedBankDetails === true ||
        (profile?.submittedBankDetails === false &&
          Boolean(profile?.reasonBankDetails?.trim())),
    },
    {
      label: "Mobile Submitted",
      ok:
        profile?.submittedMobile === true ||
        (profile?.submittedMobile === false &&
          Boolean(profile?.mobileMissingReason?.trim())),
    },
  ];

  const completed = checks.filter((c) => c.ok).length;
  const missingFields = checks.filter((c) => !c.ok).map((c) => c.label);
  const percent = Math.round((completed / checks.length) * 100);

  return { percent, missingFields };
}

function isSmtpConfigured(): boolean {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  return Boolean(
    user &&
      pass &&
      !user.includes("your-email") &&
      !pass.includes("your-app-password")
  );
}

export async function notifyStudent(input: {
  studentAccountId: string;
  title: string;
  message: string;
  type:
    | "ACCOUNT_CREATED"
    | "PROFILE_SUBMITTED"
    | "APPROVED"
    | "REJECTED"
    | "CHANGES_REQUESTED";
  email?: string;
}) {
  await prisma.studentNotification.create({
    data: {
      studentAccountId: input.studentAccountId,
      title: input.title,
      message: input.message,
      type: input.type,
    },
  });

  if (input.email && isSmtpConfigured()) {
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST || "smtp.gmail.com",
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === "true",
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
      await transporter.sendMail({
        from: process.env.EMAIL_FROM || process.env.SMTP_USER,
        to: input.email,
        subject: `Trainify Placement — ${input.title}`,
        html: `
          <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 20px;">
            <h2 style="margin:0 0 10px; color:#0f172a;">${input.title}</h2>
            <p style="color:#475569; line-height:1.5;">${input.message}</p>
            <p style="margin-top:20px; font-size:12px; color:#94a3b8;">Trainify Placement Portal</p>
          </div>
        `,
      });
    } catch (err) {
      console.error("[Student Notification Email Error]:", err);
    }
  }
}

export async function recordAdminAudit(input: {
  ownerId: string;
  ownerEmail: string;
  action: string;
  targetStudentId?: string;
  details?: string;
}) {
  await prisma.adminAuditLog.create({
    data: {
      ownerId: input.ownerId,
      ownerEmail: input.ownerEmail,
      action: input.action,
      targetStudentId: input.targetStudentId || null,
      details: input.details || null,
    },
  });
}

export async function ensureActiveAgreement(ownerId: string) {
  const existing = await prisma.studentAgreement.findFirst({
    where: { ownerId, isActive: true },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return existing;

  return prisma.studentAgreement.create({
    data: {
      ownerId,
      version: "v1.0",
      title: "Student Placement Agreement",
      contentText:
        "[Placeholder Agreement] The administrator has not uploaded the final placement agreement text or PDF yet. By checking the box below, you acknowledge that you will abide by the placement guidelines once finalized.",
      isActive: true,
    },
  });
}
