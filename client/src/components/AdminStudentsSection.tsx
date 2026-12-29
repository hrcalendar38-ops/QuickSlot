import React, { useCallback, useEffect, useState } from "react";
import {
  Users,
  UserPlus,
  Search,
  CheckCircle2,
  XCircle,
  KeyRound,
  Eye,
  FileText,
  AlertCircle,
  Loader2,
  Upload,
  X,
  Power,
  MessageSquareWarning,
  Trash2,
} from "lucide-react";
import { apiFetch, apiUrl } from "../lib/api";

interface StudentSummary {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  isActive: boolean;
  hasLoggedIn: boolean;
  profileStatus: string;
  createdAt: string;
  profile: {
    completionPercent: number;
    collegeName: string | null;
    course: string | null;
    branch: string | null;
    panMasked: string | null;
  } | null;
  _count: { documents: number; bookings: number };
}

interface StudentStats {
  total: number;
  incomplete: number;
  awaitingApproval: number;
  approved: number;
  rejected: number;
  changesRequested: number;
}

interface StudentDetail {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  isActive: boolean;
  profileStatus: string;
  profile: Record<string, string | number | boolean | null> | null;
  documents: Array<{
    id: string;
    docType: string;
    fileName: string;
    fileSize: number;
  }>;
  acceptances: Array<{
    agreementVersion: string;
    accepted: boolean;
    acceptedAt: string;
  }>;
  approvals: Array<{
    id: string;
    status: string;
    adminComments: string | null;
    rejectionReason: string | null;
    reviewedByName: string | null;
    reviewedAt: string;
  }>;
}

interface AgreementInfo {
  id: string;
  version: string;
  title: string;
  contentText: string | null;
  pdfFileName: string | null;
}

export function AdminStudentsSection() {
  const [stats, setStats] = useState<StudentStats | null>(null);
  const [students, setStudents] = useState<StudentSummary[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);

  // Create student form
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newStudentId, setNewStudentId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [creating, setCreating] = useState(false);
  const [createdCreds, setCreatedCreds] = useState<{
    studentId: string;
    email: string;
    password: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Review Modal
  const [selectedDetail, setSelectedDetail] = useState<StudentDetail | null>(
    null
  );
  const [reviewComment, setReviewComment] = useState("");
  const [reviewing, setReviewing] = useState(false);

  // Agreement Editor
  const [agreement, setAgreement] = useState<AgreementInfo | null>(null);
  const [agTitle, setAgTitle] = useState("");
  const [agVersion, setAgVersion] = useState("");
  const [agContent, setAgContent] = useState("");
  const [agPdf, setAgPdf] = useState<File | null>(null);
  const [savingAgreement, setSavingAgreement] = useState(false);

  const loadStudents = useCallback(async () => {
    const params = new URLSearchParams({ status: statusFilter });
    if (search.trim()) params.set("search", search.trim());
    const [sRes, agRes] = await Promise.all([
      apiFetch<{ stats: StudentStats; students: StudentSummary[] }>(
        `/api/admin/students?${params.toString()}`
      ),
      apiFetch<{ agreement: AgreementInfo }>("/api/admin/agreement"),
    ]);
    setStats(sRes.stats);
    setStudents(sRes.students);
    setAgreement(agRes.agreement);
    setAgTitle(agRes.agreement.title);
    setAgVersion(agRes.agreement.version);
    setAgContent(agRes.agreement.contentText || "");
    setLoading(false);
  }, [search, statusFilter]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  async function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setCreatedCreds(null);
    try {
      const res = await apiFetch<{
        student: { studentId: string; email: string };
        temporaryPassword: string;
      }>("/api/admin/students", {
        method: "POST",
        body: JSON.stringify({
          fullName: newName,
          email: newEmail,
          studentId: newStudentId,
          temporaryPassword: newPassword,
        }),
      });
      setCreatedCreds({
        studentId: res.student.studentId,
        email: res.student.email,
        password: res.temporaryPassword,
      });
      setNewName("");
      setNewEmail("");
      setNewStudentId("");
      setNewPassword("");
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create student");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleActive(s: StudentSummary) {
    await apiFetch(`/api/admin/students/${s.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ isActive: !s.isActive }),
    });
    setFeedback(
      `${s.studentId} ${!s.isActive ? "activated" : "deactivated"}.`
    );
    await loadStudents();
  }

  async function handleResetPassword(s: StudentSummary) {
    const res = await apiFetch<{ temporaryPassword: string }>(
      `/api/admin/students/${s.id}/reset-password`,
      { method: "POST", body: JSON.stringify({}) }
    );
    setCreatedCreds({
      studentId: s.studentId,
      email: s.email,
      password: res.temporaryPassword,
    });
    setFeedback(`Password reset for ${s.studentId}.`);
  }

  async function handleDeleteStudent(s: StudentSummary) {
    if (
      !window.confirm(
        `Permanently delete candidate ${s.fullName} (${s.studentId})? This will remove their profile, approvals, and any associated bookings and cannot be undone.`
      )
    ) {
      return;
    }
    setError(null);
    try {
      await apiFetch(`/api/admin/students/${s.id}`, { method: "DELETE" });
      setFeedback(`Candidate ${s.studentId} permanently deleted.`);
      await loadStudents();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete candidate"
      );
    }
  }

  async function handleOpenReview(id: string) {
    const res = await apiFetch<{ student: StudentDetail }>(
      `/api/admin/students/${id}`
    );
    setSelectedDetail(res.student);
    setReviewComment("");
  }

  async function handleReviewDecision(
    decision:
      | "UNDER_ADMIN_REVIEW"
      | "APPROVED"
      | "REJECTED"
      | "CHANGES_REQUESTED"
  ) {
    if (!selectedDetail) return;
    setReviewing(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/students/${selectedDetail.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          adminComments:
            decision === "CHANGES_REQUESTED" || decision === "APPROVED"
              ? reviewComment
              : undefined,
          rejectionReason:
            decision === "REJECTED" ? reviewComment : undefined,
        }),
      });
      setSelectedDetail(null);
      setFeedback(`Candidate profile updated to ${decision}.`);
      await loadStudents();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save review");
    } finally {
      setReviewing(false);
    }
  }

  async function handleSaveAgreement(e: React.FormEvent) {
    e.preventDefault();
    setSavingAgreement(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("title", agTitle);
      fd.append("version", agVersion);
      fd.append("contentText", agContent);
      if (agPdf) fd.append("agreementPdf", agPdf);
      await apiFetch("/api/admin/agreement", { method: "PUT", body: fd });
      setAgPdf(null);
      setFeedback("Candidate agreement updated!");
      await loadStudents();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update agreement"
      );
    } finally {
      setSavingAgreement(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {createdCreds && (
        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-xs text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
          <p className="font-bold">Candidate Credentials Ready (Share with Candidate):</p>
          <p className="mt-1 font-mono">
            Candidate ID: <strong>{createdCreds.studentId}</strong> • Email:{" "}
            <strong>{createdCreds.email}</strong> • Temporary Password:{" "}
            <strong>{createdCreds.password}</strong>
          </p>
        </div>
      )}

      {/* Approval Dashboard Stats */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Total Candidates", val: stats.total, filter: "ALL" },
            { label: "Incomplete", val: stats.incomplete, filter: "INCOMPLETE" },
            {
              label: "Awaiting Approval",
              val: stats.awaitingApproval,
              filter: "AWAITING_APPROVAL",
            },
            { label: "Approved", val: stats.approved, filter: "APPROVED" },
            { label: "Rejected", val: stats.rejected, filter: "REJECTED" },
            {
              label: "Changes Req.",
              val: stats.changesRequested,
              filter: "CHANGES_REQUESTED",
            },
          ].map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => setStatusFilter(c.filter)}
              className={`rounded-2xl border p-4 text-left transition-colors cursor-pointer ${
                statusFilter === c.filter
                  ? "border-blue-600 bg-blue-50/70 dark:bg-blue-950/40"
                  : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
              }`}
            >
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {c.label}
              </p>
              <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                {c.val}
              </p>
            </button>
          ))}
        </div>
      )}

      {/* Create Student Account */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white mb-4">
          <UserPlus className="h-4 w-4 text-blue-600" />
          Candidate Management — Create Candidate Account
        </h2>
        <form
          onSubmit={handleCreateStudent}
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        >
          <input
            type="text"
            required
            placeholder="Candidate Full Name *"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <input
            type="email"
            required
            placeholder="Candidate Email *"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <input
            type="text"
            placeholder="Candidate ID (auto if blank)"
            value={newStudentId}
            onChange={(e) => setNewStudentId(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <input
            type="text"
            placeholder="Temp Password (auto if blank)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="submit"
            disabled={creating}
            className="h-10 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            {creating ? "Creating..." : "Create Account"}
          </button>
        </form>
      </section>

      {/* Student List & Approval Table */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
            <Users className="h-4 w-4 text-blue-600" />
            Registered Candidates &amp; Approval Queue
          </h2>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search name, email, Candidate ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 rounded-xl border border-slate-200 pl-8 pr-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        {loading ? (
          <div className="py-8 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
          </div>
        ) : students.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            No candidate accounts found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 pr-4">Candidate ID</th>
                  <th className="py-2.5 pr-4">Candidate</th>
                  <th className="py-2.5 pr-4">Completion</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {students.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 pr-4 font-mono text-xs font-bold text-slate-900 dark:text-white">
                      {s.studentId}
                    </td>
                    <td className="py-3 pr-4">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {s.fullName}{" "}
                        {!s.isActive && (
                          <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-[10px] text-red-700">
                            Deactivated
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500">
                        {s.email}
                        {s.profile?.collegeName
                          ? ` • ${s.profile.collegeName}`
                          : ""}
                      </p>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700 dark:text-slate-300">
                      {s.profile?.completionPercent ?? 0}%
                    </td>
                    <td className="py-3 pr-4">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {s.profileStatus}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenReview(s.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Review
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResetPassword(s)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Reset Pwd
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(s)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 cursor-pointer"
                        >
                          <Power className="h-3.5 w-3.5" />
                          {s.isActive ? "Deactivate" : "Activate"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStudent(s)}
                          title="Permanently delete candidate account"
                          aria-label="Permanently delete candidate account"
                          className="inline-flex items-center justify-center rounded-lg bg-red-50 p-1.5 text-red-600 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Configurable Student Agreement */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Configurable Candidate Agreement
          </h2>
          {agreement?.pdfFileName && (
            <a
              href={apiUrl("/api/admin/agreement/pdf")}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              View Current PDF ({agreement.pdfFileName})
            </a>
          )}
        </div>
        <form onSubmit={handleSaveAgreement} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder="Agreement Title"
              value={agTitle}
              onChange={(e) => setAgTitle(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              required
              placeholder="Version (e.g. v1.1)"
              value={agVersion}
              onChange={(e) => setAgVersion(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
          <textarea
            rows={4}
            placeholder="Paste agreement text (or upload a PDF below)..."
            value={agContent}
            onChange={(e) => setAgContent(e.target.value)}
            className="w-full rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 cursor-pointer dark:border-slate-700 dark:text-slate-300">
              <Upload className="h-4 w-4 text-blue-600" />
              {agPdf ? agPdf.name : "Upload Agreement PDF (Optional)"}
              <input
                type="file"
                accept=".pdf"
                className="hidden"
                onChange={(e) => setAgPdf(e.target.files?.[0] || null)}
              />
            </label>
            <button
              type="submit"
              disabled={savingAgreement}
              className="rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              {savingAgreement ? "Publishing..." : "Publish Agreement"}
            </button>
          </div>
        </form>
      </section>

      {/* Profile Review Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-5">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {selectedDetail.fullName} ({selectedDetail.studentId})
                </h3>
                <p className="text-xs text-slate-500">
                  Status: <strong>{selectedDetail.profileStatus}</strong> •{" "}
                  {selectedDetail.email} • Completion:{" "}
                  <strong>{selectedDetail.profile?.completionPercent ?? 0}%</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                {[
                  { label: "Full Name", val: selectedDetail.profile?.fullName },
                  { label: "Date of Birth", val: selectedDetail.profile?.dateOfBirth },
                  { label: "Gender", val: selectedDetail.profile?.gender },
                  { label: "Primary Email", val: selectedDetail.profile?.primaryEmail },
                  { label: "Mobile Number", val: selectedDetail.profile?.mobileNumber },
                  { label: "Current Address", val: selectedDetail.profile?.currentAddress },
                  { label: "City", val: selectedDetail.profile?.city },
                  { label: "State", val: selectedDetail.profile?.state },
                  { label: "PIN Code", val: selectedDetail.profile?.pinCode },
                  { label: "Highest Qualification", val: selectedDetail.profile?.course },
                  { label: "Passing Year", val: selectedDetail.profile?.graduationYear },
                  {
                    label: "PAN Card Number",
                    val:
                      selectedDetail.profile?.panNumber ||
                      selectedDetail.profile?.panMasked,
                  },
                  {
                    label: "PAN Card Password",
                    val:
                      selectedDetail.profile?.panPassword ||
                      (selectedDetail.profile?.hasPanPassword
                        ? "Saved (Unable to decrypt)"
                        : null),
                  },
                  {
                    label: "10th Document",
                    val:
                      selectedDetail.profile?.submitted10th === true
                        ? "Yes"
                        : selectedDetail.profile?.submitted10th === false
                          ? `No — ${selectedDetail.profile?.reason10th || "No reason"}`
                          : null,
                  },
                  {
                    label: "12th Degree",
                    val:
                      selectedDetail.profile?.submitted12th === true
                        ? "Yes"
                        : selectedDetail.profile?.submitted12th === false
                          ? `No — ${selectedDetail.profile?.reason12th || "No reason"}`
                          : null,
                  },
                  {
                    label: "Higher Graduation Degree",
                    val:
                      selectedDetail.profile?.submittedHigherGrad === true
                        ? "Yes"
                        : selectedDetail.profile?.submittedHigherGrad === false
                          ? `No — ${selectedDetail.profile?.reasonHigherGrad || "No reason"}`
                          : null,
                  },
                  {
                    label: "Bank Details & Access",
                    val:
                      selectedDetail.profile?.submittedBankDetails === true
                        ? "Yes"
                        : selectedDetail.profile?.submittedBankDetails === false
                          ? `No — ${selectedDetail.profile?.reasonBankDetails || "No reason"}`
                          : null,
                  },
                  {
                    label: "Mobile Submitted",
                    val:
                      selectedDetail.profile?.submittedMobile === true
                        ? "Yes"
                        : selectedDetail.profile?.submittedMobile === false
                          ? `No — ${selectedDetail.profile?.mobileMissingReason || "No reason"} (To be adjusted from first salary)`
                          : null,
                  },
                ].map((item) => (
                  <div key={item.label}>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                      {item.label}
                    </p>
                    <p className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200 break-words">
                      {item.val === null || item.val === undefined || item.val === ""
                        ? "—"
                        : String(item.val)}
                    </p>
                  </div>
                ))}
              </div>

              {/* Agreement Status */}
              <div className="rounded-xl bg-slate-50 px-4 py-2.5 dark:bg-slate-800">
                <strong>Agreement Acceptance:</strong>{" "}
                {selectedDetail.acceptances[0]?.accepted
                  ? `Accepted (${selectedDetail.acceptances[0].agreementVersion}) on ${new Date(
                      selectedDetail.acceptances[0].acceptedAt
                    ).toLocaleString()}`
                  : "Not accepted yet"}
              </div>
            </div>

            {/* Pinned Review Decision Footer */}
            <div className="space-y-3 border-t border-slate-200 bg-slate-50/70 px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
              <textarea
                rows={2}
                placeholder="Admin comments or rejection reason (required for Reject or Request Changes)..."
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => handleReviewDecision("APPROVED")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Approve Profile
                </button>
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => handleReviewDecision("CHANGES_REQUESTED")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                >
                  <MessageSquareWarning className="h-4 w-4" />
                  Request Changes
                </button>
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => handleReviewDecision("REJECTED")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
                >
                  <XCircle className="h-4 w-4" />
                  Reject Profile
                </button>
                <button
                  type="button"
                  disabled={reviewing}
                  onClick={() => handleReviewDecision("UNDER_ADMIN_REVIEW")}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                >
                  Mark Under Review
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
