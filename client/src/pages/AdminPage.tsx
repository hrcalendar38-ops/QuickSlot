import React, { useEffect, useState, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Calendar,
  Lock,
  LogOut,
  Trash2,
  Ban,
  Plus,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Link2,
  Unplug,
  ArrowLeft,
  Save,
  Search,
  RefreshCw,
  CalendarClock,
  FileText,
  KeyRound,
} from "lucide-react";
import { apiFetch, apiUrl } from "../lib/api";
import { ThemeToggle } from "../components/ThemeToggle";
import { PasswordInput } from "../components/PasswordInput";
import {
  AdminBookingDetail,
  CandidateDetailsModal,
} from "../components/CandidateDetailsModal";
import { AdminStudentsSection } from "../components/AdminStudentsSection";

interface Owner {
  id: string;
  email: string;
  name: string;
}

interface GoogleStatus {
  configured: boolean;
  redirectUri: string;
  connection: {
    googleEmail: string;
    isConnected: boolean;
  } | null;
}

type Booking = AdminBookingDetail;

interface Settings {
  workingDays: number[];
  startTime: string;
  endTime: string;
  interviewDuration: number;
  breakStartTime: string | null;
  breakEndTime: string | null;
  bufferMinutes: number;
  maxInterviewsPerDay: number;
  bookingWindowDays: number;
  timezone: string;
}

interface BlockedDate {
  id: string;
  blockedDate: string;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

const DAYS = [
  { v: 0, l: "Sun" },
  { v: 1, l: "Mon" },
  { v: 2, l: "Tue" },
  { v: 3, l: "Wed" },
  { v: 4, l: "Thu" },
  { v: 5, l: "Fri" },
  { v: 6, l: "Sat" },
];

export function AdminPage() {
  const [searchParams] = useSearchParams();
  const [owner, setOwner] = useState<Owner | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Login form
  const [email, setEmail] = useState("admin@interviewportal.dev");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Owner data
  const [activeTab, setActiveTab] = useState<"bookings" | "students">("bookings");
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingFilter, setBookingFilter] = useState<"all" | "upcoming" | "sync_failed">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>([]);

  // Forms & modals
  const [blockDateInput, setBlockDateInput] = useState("");
  const [blockFullDay, setBlockFullDay] = useState(true);
  const [blockStartTime, setBlockStartTime] = useState("13:00");
  const [blockEndTime, setBlockEndTime] = useState("14:00");
  const [blockReasonInput, setBlockReasonInput] = useState("");
  const [rescheduleTarget, setRescheduleTarget] = useState<Booking | null>(null);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [rescheduleDateTime, setRescheduleDateTime] = useState("");
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [changingPwd, setChangingPwd] = useState(false);

  const loadOwnerData = useCallback(async () => {
    const params = new URLSearchParams({ filter: bookingFilter });
    if (searchQuery.trim()) params.set("search", searchQuery.trim());

    const [gRes, bRes, sRes, bdRes] = await Promise.all([
      apiFetch<GoogleStatus>("/api/google/status"),
      apiFetch<{ bookings: Booking[] }>(`/api/admin/bookings?${params.toString()}`),
      apiFetch<{ settings: Settings }>("/api/admin/settings"),
      apiFetch<{ blockedDates: BlockedDate[] }>("/api/admin/blocked-dates"),
    ]);
    setGoogleStatus(gRes);
    setBookings(bRes.bookings);
    setSettings(sRes.settings);
    setBlockedDates(bdRes.blockedDates);
  }, [bookingFilter, searchQuery]);

  useEffect(() => {
    apiFetch<{ owner: Owner }>("/api/auth/me")
      .then((d) => setOwner(d.owner))
      .catch(() => setOwner(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (owner) {
      loadOwnerData();
    }
  }, [owner, loadOwnerData]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    try {
      const res = await apiFetch<{ owner: Owner }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setOwner(res.owner);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await apiFetch("/api/auth/logout", { method: "POST" });
    setOwner(null);
  }

  async function handleChangeAdminPassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError(null);
    if (newPwd !== confirmPwd) {
      setPwdError("New password and confirmation do not match.");
      return;
    }
    setChangingPwd(true);
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: currentPwd,
          newPassword: newPwd,
        }),
      });
      setShowPwdModal(false);
      setCurrentPwd("");
      setNewPwd("");
      setConfirmPwd("");
      setFeedback("Admin password updated successfully!");
      setTimeout(() => setFeedback(null), 4000);
    } catch (err) {
      setPwdError(
        err instanceof Error ? err.message : "Failed to change password"
      );
    } finally {
      setChangingPwd(false);
    }
  }

  async function handleSyncNow() {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ updated: number; cancelled: number }>(
        "/api/admin/sync",
        { method: "POST" }
      );
      setFeedback(
        `Google Calendar synced (${res.updated} updated, ${res.cancelled} cancelled).`
      );
      await loadOwnerData();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  async function handleCancelBooking(id: string) {
    if (!window.confirm("Cancel this booking and remove from Google Calendar?")) {
      return;
    }
    await apiFetch(`/api/admin/bookings/${id}/cancel`, { method: "POST" });
    await loadOwnerData();
  }

  async function handleRetrySync(id: string) {
    try {
      await apiFetch(`/api/admin/bookings/${id}/retry-sync`, { method: "POST" });
      setFeedback("Booking synced with Google Calendar!");
      await loadOwnerData();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Retry sync failed");
    }
  }

  async function handleRescheduleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleDateTime) return;
    setRescheduleError(null);
    try {
      await apiFetch(`/api/admin/bookings/${rescheduleTarget.id}/reschedule`, {
        method: "POST",
        body: JSON.stringify({
          startTime: new Date(rescheduleDateTime).toISOString(),
        }),
      });
      setRescheduleTarget(null);
      setRescheduleDateTime("");
      setFeedback("Interview rescheduled and candidate notified!");
      await loadOwnerData();
    } catch (err) {
      setRescheduleError(
        err instanceof Error ? err.message : "Failed to reschedule"
      );
    }
  }

  async function handleDisconnectGoogle() {
    if (!window.confirm("Disconnect Google Calendar?")) return;
    await apiFetch("/api/google/disconnect", { method: "POST" });
    await loadOwnerData();
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      await apiFetch("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...settings,
          timezone: "Asia/Kolkata",
          breakStartTime: null,
          breakEndTime: null,
        }),
      });
      setFeedback("Availability settings saved!");
      setTimeout(() => setFeedback(null), 3000);
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleBlockDate(e: React.FormEvent) {
    e.preventDefault();
    if (!blockDateInput) return;
    if (!blockFullDay && (!blockStartTime || !blockEndTime || blockEndTime <= blockStartTime)) {
      setFeedback("End time must be after start time.");
      return;
    }
    await apiFetch("/api/admin/blocked-dates", {
      method: "POST",
      body: JSON.stringify({
        blockedDate: blockDateInput,
        startTime: blockFullDay ? null : blockStartTime,
        endTime: blockFullDay ? null : blockEndTime,
        reason: blockReasonInput || "Blocked by owner",
      }),
    });
    setBlockDateInput("");
    setBlockReasonInput("");
    setFeedback("Date/time block added.");
    await loadOwnerData();
  }

  async function handleRemoveBlockedDate(id: string) {
    await apiFetch(`/api/admin/blocked-dates/${id}`, { method: "DELETE" });
    await loadOwnerData();
  }

  async function handleDeleteBooking(id: string) {
    if (!window.confirm("Permanently delete this booking record?")) return;
    await apiFetch(`/api/admin/bookings/${id}`, { method: "DELETE" });
    setFeedback("Booking record deleted.");
    await loadOwnerData();
  }

  async function handleClearAllBookings() {
    if (
      !window.confirm(
        "Permanently clear ALL booking history? Active Google Calendar events will also be removed."
      )
    ) {
      return;
    }
    await apiFetch("/api/admin/bookings", { method: "DELETE" });
    setFeedback("All booking history cleared.");
    await loadOwnerData();
  }

  async function handleClearAllBlockedDates() {
    if (!window.confirm("Clear ALL blocked dates?")) return;
    await apiFetch("/api/admin/blocked-dates", { method: "DELETE" });
    setFeedback("All blocked dates cleared.");
    await loadOwnerData();
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!owner) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-4 transition-colors">
        <div className="mb-4 flex w-full max-w-md items-center justify-between">
          <Link
            to="/student"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Booking Portal
          </Link>
          <ThemeToggle />
        </div>

        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white">
              <Lock className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              QuickSlot — Owner
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Sign in to manage Google Calendar &amp; availability
            </p>
          </div>

          {loginError && (
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {loginError}
            </div>
          )}

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Owner Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Password
              </label>
              <PasswordInput
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="flex h-10 w-full items-center justify-center rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              {loggingIn ? "Signing in..." : "Sign In"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 transition-colors">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold text-slate-900 dark:text-white">
              Quick<span className="text-blue-600 dark:text-blue-400">Slot</span>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => {
                setPwdError(null);
                setShowPwdModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Password
            </button>
            <Link
              to="/student"
              className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              View Public Portal
            </Link>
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
        {searchParams.get("gcal_connected") === "true" && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            Google Calendar connected successfully!
          </div>
        )}
        {searchParams.get("gcal_error") && (
          <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300">
            <AlertCircle className="h-4 w-4" />
            Google OAuth Error: {searchParams.get("gcal_error")}
          </div>
        )}
        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
            {feedback}
          </div>
        )}

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab("bookings")}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "bookings"
                ? "bg-blue-600 text-white"
                : "bg-white text-slate-600 border border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800"
            }`}
          >
            Bookings &amp; Availability
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("students")}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === "students"
                ? "bg-blue-600 text-white"
                : "bg-white text-slate-600 border border-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800"
            }`}
          >
            Candidate Management &amp; Approvals
          </button>
        </div>

        {activeTab === "students" ? (
          <AdminStudentsSection />
        ) : (
          <>

        {/* Google Calendar Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-400">
                <Calendar className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Google Calendar Connection
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {googleStatus?.connection?.isConnected
                    ? `Connected as ${googleStatus.connection.googleEmail}`
                    : "Not connected — connect your Google account to sync FreeBusy and create events."}
                </p>
              </div>
            </div>

            {googleStatus?.connection?.isConnected ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSyncNow}
                  disabled={syncing}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
                  Sync Calendar Now
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectGoogle}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                >
                  <Unplug className="h-4 w-4" />
                  Disconnect
                </button>
              </div>
            ) : googleStatus?.configured ? (
              <a
                href={apiUrl("/api/google/auth")}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Link2 className="h-4 w-4" />
                Connect Google Calendar
              </a>
            ) : (
              <span className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                Set <code>GOOGLE_CLIENT_ID</code> &amp;{" "}
                <code>GOOGLE_CLIENT_SECRET</code> in <code>.env</code> (Redirect URI:{" "}
                <code>{googleStatus?.redirectUri}</code>)
              </span>
            )}
          </div>
        </section>

        {/* Bookings List */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Interview Bookings
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search name, company, ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <button
                type="button"
                onClick={() => setBookingFilter("upcoming")}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  bookingFilter === "upcoming"
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                Upcoming
              </button>
              <button
                type="button"
                onClick={() => setBookingFilter("all")}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  bookingFilter === "all"
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setBookingFilter("sync_failed")}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  bookingFilter === "sync_failed"
                    ? "bg-amber-600 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                Sync Failed
              </button>
              {bookings.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllBookings}
                  className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear All
                </button>
              )}
            </div>
          </div>

          {bookings.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">
              No bookings found.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 pr-4">Booking ID</th>
                    <th className="py-2.5 pr-4">Candidate</th>
                    <th className="py-2.5 pr-4">Company &amp; Round</th>
                    <th className="py-2.5 pr-4">Date &amp; Time</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {bookings.map((b) => {
                    const rawRound = b.candidate.round?.trim();
                    const formattedRound = rawRound
                      ? /^\d+$/.test(rawRound)
                        ? `Round ${rawRound}`
                        : rawRound
                      : null;

                    return (
                      <tr key={b.id}>
                        <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-200">
                          {b.bookingCode}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {b.candidate.fullName}
                            </p>
                            {b.candidate.submissionUpdatedAt && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                Updated
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {b.candidate.email} • {b.candidate.phone}
                          </p>
                          {b.candidate.message && (
                            <p className="mt-1 text-xs italic text-slate-600 dark:text-slate-400">
                              &ldquo;{b.candidate.message}&rdquo;
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex flex-col items-start gap-1">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              Company: {b.candidate.companyName || "Not specified"}
                            </span>
                            {formattedRound && (
                              <span className="inline-flex items-center rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                                {formattedRound}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-700 dark:text-slate-300">
                          <p className="font-medium">
                            {b.bookingDate} ({b.durationMinutes}m)
                          </p>
                          <p>
                            {new Date(b.startTime).toLocaleTimeString("en-US", {
                              timeStyle: "short",
                              timeZone: b.timezone,
                            })}{" "}
                            –{" "}
                            {new Date(b.endTime).toLocaleTimeString("en-US", {
                              timeStyle: "short",
                              timeZone: b.timezone,
                            })}
                          </p>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              b.status === "CONFIRMED"
                                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                : b.status === "CANCELLED"
                                  ? "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300"
                                  : "bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                            }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3 text-right align-middle whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedBooking(b)}
                              className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300 cursor-pointer transition-colors"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              Details
                            </button>
                            {b.status === "SYNC_FAILED" && (
                              <button
                                type="button"
                                onClick={() => handleRetrySync(b.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 cursor-pointer transition-colors"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Retry
                              </button>
                            )}
                            {b.status !== "CANCELLED" &&
                              b.status !== "SYNC_FAILED" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRescheduleTarget(b);
                                    setRescheduleError(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-400 cursor-pointer transition-colors"
                                >
                                  <CalendarClock className="h-3.5 w-3.5" />
                                  Reschedule
                                </button>
                              )}
                            {b.status !== "CANCELLED" && (
                              <button
                                type="button"
                                onClick={() => handleCancelBooking(b.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-400 cursor-pointer transition-colors"
                              >
                                Cancel
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteBooking(b.id)}
                              title="Delete booking record"
                              aria-label="Delete booking record"
                              className="inline-flex items-center justify-center rounded-lg bg-red-50 p-1.5 text-red-600 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-400 dark:hover:bg-red-900/60 cursor-pointer transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Availability Settings + Blocked & Special Dates */}
        <div className="grid gap-6 lg:grid-cols-12">
          {settings && (
            <form
              onSubmit={handleSaveSettings}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-6 space-y-4"
            >
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Availability Settings
              </h2>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Working Days
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map((d) => {
                    const active = settings.workingDays.includes(d.v);
                    return (
                      <button
                        key={d.v}
                        type="button"
                        onClick={() =>
                          setSettings({
                            ...settings,
                            workingDays: active
                              ? settings.workingDays.filter((x) => x !== d.v)
                              : [...settings.workingDays, d.v].sort(),
                          })
                        }
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                          active
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {d.l}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Daily Start Time
                  </label>
                  <input
                    type="time"
                    value={settings.startTime}
                    onChange={(e) =>
                      setSettings({ ...settings, startTime: e.target.value })
                    }
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Daily End Time
                  </label>
                  <input
                    type="time"
                    value={settings.endTime}
                    onChange={(e) =>
                      setSettings({ ...settings, endTime: e.target.value })
                    }
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Default Duration
                  </label>
                  <select
                    value={settings.interviewDuration}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        interviewDuration: Number(e.target.value),
                      })
                    }
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value={15}>15 min</option>
                    <option value={30}>30 min</option>
                    <option value={60}>60 min</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Window (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={settings.bookingWindowDays}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        bookingWindowDays: Number(e.target.value),
                      })
                    }
                    className="h-9 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                {savingSettings ? "Saving..." : "Save Availability"}
              </button>
            </form>
          )}

          {/* Block Dates */}
          <div className="lg:col-span-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
                  <Ban className="h-4 w-4 text-red-500" />
                  Block a Date
                </h2>
                {blockedDates.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllBlockedDates}
                    className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear All
                  </button>
                )}
              </div>

              <form onSubmit={handleBlockDate} className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    required
                    value={blockDateInput}
                    onChange={(e) => setBlockDateInput(e.target.value)}
                    className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 h-9 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={blockFullDay}
                      onChange={(e) => setBlockFullDay(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Full Day
                  </label>
                  {!blockFullDay && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="time"
                        required
                        value={blockStartTime}
                        onChange={(e) => setBlockStartTime(e.target.value)}
                        className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                      <span className="text-xs text-slate-400">to</span>
                      <input
                        type="time"
                        required
                        value={blockEndTime}
                        onChange={(e) => setBlockEndTime(e.target.value)}
                        className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      />
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    placeholder="Reason (optional)"
                    value={blockReasonInput}
                    onChange={(e) => setBlockReasonInput(e.target.value)}
                    className="h-9 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Block
                  </button>
                </div>
              </form>

              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {blockedDates.length === 0 ? (
                  <p className="text-xs text-slate-400">No blocked dates.</p>
                ) : (
                  blockedDates.map((bd) => (
                    <div
                      key={bd.id}
                      className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-800"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {bd.blockedDate}
                        </span>
                        <span className="rounded-md bg-red-50 border border-red-200 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
                          {bd.startTime && bd.endTime
                            ? `${bd.startTime} – ${bd.endTime}`
                            : "Full Day"}
                        </span>
                        {bd.reason && (
                          <span className="text-slate-500 dark:text-slate-400">
                            — {bd.reason}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveBlockedDate(bd.id)}
                        className="text-red-600 hover:text-red-700 dark:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Candidate Details Modal */}
        {selectedBooking && (
          <CandidateDetailsModal
            booking={selectedBooking}
            onClose={() => setSelectedBooking(null)}
          />
        )}

        {/* Reschedule Modal */}
        {rescheduleTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Reschedule Interview
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {rescheduleTarget.candidate.fullName} ({rescheduleTarget.bookingCode})
              </p>

              {rescheduleError && (
                <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  {rescheduleError}
                </p>
              )}

              <form onSubmit={handleRescheduleSubmit} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    New Date &amp; Start Time
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={rescheduleDateTime}
                    onChange={(e) => setRescheduleDateTime(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRescheduleTarget(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Confirm Reschedule
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
          </>
        )}

        {/* Change Admin Password Modal */}
        {showPwdModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Change Admin Password
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Update the password for {owner.email}
              </p>

              {pwdError && (
                <p className="mt-3 flex items-center gap-1.5 rounded-xl bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {pwdError}
                </p>
              )}

              <form onSubmit={handleChangeAdminPassword} className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Current Password
                  </label>
                  <PasswordInput
                    required
                    placeholder="Enter current password"
                    value={currentPwd}
                    onChange={(e) => setCurrentPwd(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    New Password
                  </label>
                  <PasswordInput
                    required
                    minLength={6}
                    placeholder="Min 6 characters"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Confirm New Password
                  </label>
                  <PasswordInput
                    required
                    minLength={6}
                    placeholder="Re-enter new password"
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowPwdModal(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={changingPwd}
                    className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
                  >
                    {changingPwd ? "Updating..." : "Update Password"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
