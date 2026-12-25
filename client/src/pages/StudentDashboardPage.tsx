import React, { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  GraduationCap,
  LogOut,
  CheckCircle2,
  Clock,
  XCircle,
  FileEdit,
  CalendarCheck,
  Loader2,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { ThemeToggle } from "../components/ThemeToggle";

interface StudentDashboardData {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  mustChangePassword: boolean;
  profileStatus:
    | "ACCOUNT_CREATED"
    | "PROFILE_INCOMPLETE"
    | "PROFILE_SUBMITTED"
    | "UNDER_ADMIN_REVIEW"
    | "APPROVED"
    | "REJECTED"
    | "CHANGES_REQUESTED";
  completionPercent: number;
  missingFields: string[];
  documents: Array<{ id: string; docType: string; fileName: string }>;
  agreement: {
    version: string;
    accepted: boolean;
    acceptedAt: string | null;
  };
  approvals: Array<{
    id: string;
    status: string;
    adminComments: string | null;
    rejectionReason: string | null;
    reviewedByName: string | null;
    reviewedAt: string;
  }>;
  bookings: Array<{
    id: string;
    bookingCode: string;
    bookingDate: string;
    startTime: string;
    endTime: string;
    timezone: string;
    status: string;
  }>;
}

const STATUS_META: Record<
  string,
  { label: string; badgeClass: string; description: string }
> = {
  ACCOUNT_CREATED: {
    label: "Account Created",
    badgeClass: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
    description: "Please complete your profile and submit it for admin approval.",
  },
  PROFILE_INCOMPLETE: {
    label: "Profile Incomplete",
    badgeClass: "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
    description: "Complete all mandatory profile sections, upload documents, and accept the agreement.",
  },
  PROFILE_SUBMITTED: {
    label: "Profile Submitted",
    badgeClass: "bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800",
    description: "Your profile is awaiting admin approval.",
  },
  UNDER_ADMIN_REVIEW: {
    label: "Under Admin Review",
    badgeClass: "bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800",
    description: "Your profile is awaiting admin approval.",
  },
  APPROVED: {
    label: "Approved",
    badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800",
    description: "Your candidate profile has been approved! You can now access and book placement interviews.",
  },
  REJECTED: {
    label: "Rejected",
    badgeClass: "bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800",
    description: "Your profile was rejected. Please review the reason, update your details, and resubmit.",
  },
  CHANGES_REQUESTED: {
    label: "Changes Requested",
    badgeClass: "bg-orange-50 text-orange-700 border border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800",
    description: "The administrator requested corrections. Please edit your profile and resubmit.",
  },
};

export function StudentDashboardPage() {
  const navigate = useNavigate();
  const [student, setStudent] = useState<StudentDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [bookingFeedback, setBookingFeedback] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    try {
      const res = await apiFetch<{ student: StudentDashboardData }>("/api/student/me");
      setStudent(res.student);
    } catch {
      navigate("/student/login");
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  async function handleLogout() {
    await apiFetch("/api/student/logout", { method: "POST" });
    navigate("/student/login");
  }

  async function handleCancelBooking(bookingId: string, bookingCode: string) {
    if (
      !window.confirm(
        `Are you sure you want to cancel appointment ${bookingCode}?`
      )
    ) {
      return;
    }
    setCancellingId(bookingId);
    setBookingFeedback(null);
    try {
      await apiFetch(`/api/student/bookings/${bookingId}/cancel`, {
        method: "POST",
      });
      setBookingFeedback(`Appointment ${bookingCode} has been cancelled.`);
      await loadMe();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to cancel booking");
    } finally {
      setCancellingId(null);
    }
  }

  if (loading || !student) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  const meta = STATUS_META[student.profileStatus] || STATUS_META.PROFILE_INCOMPLETE;
  const latestApproval = student.approvals[0];
  const isApproved = student.profileStatus === "APPROVED";

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 transition-colors">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <span className="font-bold text-slate-900 dark:text-white">
                Trainify <span className="text-blue-600 dark:text-blue-400">Placement</span>
              </span>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-1">
                Candidate Dashboard
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {/* Welcome & Status Banner */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
                  Welcome, {student.fullName}
                </h1>
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                  {student.studentId}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {student.email}
              </p>
              <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">
                {meta.description}
              </p>
            </div>

            <div className="flex flex-col items-end gap-2">
              <span className={`rounded-full px-3.5 py-1 text-xs font-bold ${meta.badgeClass}`}>
                {meta.label}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Profile Completion: <strong>{student.completionPercent}%</strong>
              </span>
            </div>
          </div>

          <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-blue-600 transition-all duration-300"
              style={{ width: `${student.completionPercent}%` }}
            />
          </div>

          {/* Admin Feedback */}
          {latestApproval &&
            (student.profileStatus === "REJECTED" ||
              student.profileStatus === "CHANGES_REQUESTED") && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <p className="font-bold flex items-center gap-1.5">
                  <XCircle className="h-4 w-4" />
                  Admin Feedback ({new Date(latestApproval.reviewedAt).toLocaleString()}):
                </p>
                <p className="mt-1">
                  {latestApproval.rejectionReason || latestApproval.adminComments}
                </p>
              </div>
            )}

          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              to="/student/profile"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FileEdit className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              {student.profileStatus === "APPROVED"
                ? "View / Edit Profile"
                : "Complete / Edit Profile"}
            </Link>

            {isApproved ? (
              <Link
                to="/student/book"
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 shadow-sm"
              >
                <CalendarCheck className="h-4 w-4" />
                Book Interview Slot
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-2 rounded-xl bg-slate-200 px-5 py-2.5 text-xs font-semibold text-slate-500 cursor-not-allowed dark:bg-slate-800 dark:text-slate-500"
              >
                <Clock className="h-4 w-4" />
                Interview Booking Locked Until Approved
              </button>
            )}
          </div>
        </section>

        {/* Status Cards */}
        <div className="grid gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-500">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Candidate Agreement
            </div>
            <p className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
              {student.agreement.accepted ? "Accepted" : "Pending Acceptance"}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Version: {student.agreement.version}
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-slate-500">
              <CalendarCheck className="h-4 w-4 text-indigo-600" />
              My Interview Bookings
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
              {student.bookings.length}
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {isApproved ? "Booking access enabled" : "Requires admin approval"}
            </p>
          </div>
        </div>

        {/* Scheduled Interviews */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Scheduled Interviews
            </h2>
            {bookingFeedback && (
              <p className="rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                {bookingFeedback}
              </p>
            )}
            {student.bookings.length === 0 ? (
              <p className="text-xs text-slate-400">
                No interviews booked yet.
              </p>
            ) : (
              <div className="space-y-2">
                {student.bookings.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          {b.bookingCode}
                        </p>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            b.status === "CANCELLED"
                              ? "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          }`}
                        >
                          {b.status}
                        </span>
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        {b.bookingDate} •{" "}
                        {new Date(b.startTime).toLocaleTimeString("en-US", {
                          timeStyle: "short",
                          timeZone: b.timezone,
                        })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/confirmation/${b.bookingCode}`}
                        className="rounded-lg bg-blue-50 px-2.5 py-1.5 font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300"
                      >
                        View
                      </Link>
                      {b.status !== "CANCELLED" && (
                        <button
                          type="button"
                          disabled={cancellingId === b.id}
                          onClick={() => handleCancelBooking(b.id, b.bookingCode)}
                          className="rounded-lg bg-red-50 px-2.5 py-1.5 font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50 dark:bg-red-950/50 dark:text-red-400 cursor-pointer"
                        >
                          {cancellingId === b.id ? "Cancelling..." : "Cancel"}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
      </main>
    </div>
  );
}
