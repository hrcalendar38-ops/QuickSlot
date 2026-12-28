import React, { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Save,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  FileText,
  X,
} from "lucide-react";
import { apiFetch, apiUrl } from "../lib/api";
import { ThemeToggle } from "../components/ThemeToggle";
import { PasswordInput } from "../components/PasswordInput";

interface MePayload {
  id: string;
  studentId: string;
  fullName: string;
  email: string;
  profileStatus: string;
  completionPercent: number;
  missingFields: string[];
  profile: Record<string, string | number | boolean | null> | null;
  agreement: {
    id: string;
    version: string;
    title: string;
    contentText: string | null;
    hasPdf: boolean;
    pdfFileName: string | null;
    accepted: boolean;
    acceptedAt: string | null;
  };
}

export function StudentProfilePage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<MePayload | null>(null);

  const [form, setForm] = useState({
    fullName: "",
    fatherName: "",
    motherName: "",
    dateOfBirth: "",
    gender: "",
    primaryEmail: "",
    mobileNumber: "",
    alternateMobileNumber: "",
    currentAddress: "",
    state: "",
    city: "",
    pinCode: "",
    collegeName: "",
    course: "",
    graduationYear: "",
    panNumber: "",
    panPassword: "",
    submitted10th: null as boolean | null,
    reason10th: "",
    submitted12th: null as boolean | null,
    reason12th: "",
    submittedHigherGrad: null as boolean | null,
    reasonHigherGrad: "",
    submittedBankDetails: null as boolean | null,
    reasonBankDetails: "",
    submittedMobile: null as boolean | null,
    mobileMissingReason: "",
  });

  const [agreementChecked, setAgreementChecked] = useState(false);
  const [showAgreementModal, setShowAgreementModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    try {
      const res = await apiFetch<{ student: MePayload }>("/api/student/me");
      const s = res.student;
      setMe(s);
      const p = s.profile || {};
      setForm({
        fullName: String(p.fullName || s.fullName || ""),
        fatherName: String(p.fatherName || ""),
        motherName: String(p.motherName || ""),
        dateOfBirth: String(p.dateOfBirth || ""),
        gender: String(p.gender || ""),
        primaryEmail: String(p.primaryEmail || s.email || ""),
        mobileNumber: String(p.mobileNumber || ""),
        alternateMobileNumber: String(p.alternateMobileNumber || ""),
        currentAddress: String(p.currentAddress || ""),
        state: String(p.state || ""),
        city: String(p.city || ""),
        pinCode: String(p.pinCode || ""),
        collegeName: String(p.collegeName || ""),
        course: String(p.course || ""),
        graduationYear: String(p.graduationYear || ""),
        panNumber: "",
        panPassword: "",
        submitted10th:
          typeof p.submitted10th === "boolean" ? p.submitted10th : null,
        reason10th: String(p.reason10th || ""),
        submitted12th:
          typeof p.submitted12th === "boolean" ? p.submitted12th : null,
        reason12th: String(p.reason12th || ""),
        submittedHigherGrad:
          typeof p.submittedHigherGrad === "boolean"
            ? p.submittedHigherGrad
            : null,
        reasonHigherGrad: String(p.reasonHigherGrad || ""),
        submittedBankDetails:
          typeof p.submittedBankDetails === "boolean"
            ? p.submittedBankDetails
            : null,
        reasonBankDetails: String(p.reasonBankDetails || ""),
        submittedMobile:
          typeof p.submittedMobile === "boolean" ? p.submittedMobile : null,
        mobileMissingReason: String(p.mobileMissingReason || ""),
      });
      setAgreementChecked(s.agreement.accepted);
    } catch {
      navigate("/student/login");
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  async function handleSaveDraft(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch<{ requiresReapproval?: boolean }>(
        "/api/student/profile",
        {
          method: "PUT",
          body: JSON.stringify(form),
        }
      );
      setFeedback(
        res.requiresReapproval
          ? "Profile saved. Critical details changed, so admin re-approval is required."
          : "Profile draft saved successfully."
      );
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  }

  async function handleAcceptAgreement(checked: boolean) {
    setAgreementChecked(checked);
    if (checked) {
      await apiFetch("/api/student/agreement/accept", { method: "POST" });
      await loadProfile();
    }
  }

  async function handleSubmitForApproval() {
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await apiFetch("/api/student/profile", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      await apiFetch("/api/student/profile/submit", { method: "POST" });
      navigate("/student/dashboard");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Submission failed");
      await loadProfile();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || !me) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
      </div>
    );
  }

  const inputCls =
    "h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100";
  const labelCls =
    "mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300";

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-16 transition-colors">
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link
            to="/student/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-blue-600 dark:text-slate-300"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Dashboard
          </Link>
          <div className="flex items-center gap-3">
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              {me.studentId} • {me.completionPercent}% Complete
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
        {me.profileStatus === "APPROVED" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
            <strong>Approved Profile Policy:</strong> Changes to critical identity or academic eligibility fields (name, DOB, college, marks, PAN) will require admin re-approval before booking new interviews.
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/50 dark:text-red-300">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        )}

        <form onSubmit={handleSaveDraft} className="space-y-6">
          {/* A. Personal Information */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              A. Personal Information
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className={labelCls}>Full Name *</label>
                <input
                  className={inputCls}
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Father&apos;s Name *</label>
                <input
                  className={inputCls}
                  value={form.fatherName}
                  onChange={(e) => setForm({ ...form, fatherName: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Mother&apos;s Name *</label>
                <input
                  className={inputCls}
                  value={form.motherName}
                  onChange={(e) => setForm({ ...form, motherName: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Date of Birth *</label>
                <input
                  type="date"
                  className={inputCls}
                  value={form.dateOfBirth}
                  onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Gender *</label>
                <select
                  className={inputCls}
                  value={form.gender}
                  onChange={(e) => setForm({ ...form, gender: e.target.value })}
                >
                  <option value="">Select gender...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Non-Binary">Non-Binary</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </div>
          </section>

          {/* B. Contact Information */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              B. Contact Information
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className={labelCls}>Primary Email *</label>
                <input
                  type="email"
                  className={inputCls}
                  value={form.primaryEmail}
                  onChange={(e) =>
                    setForm({ ...form, primaryEmail: e.target.value })
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Mobile Number *</label>
                <input
                  type="tel"
                  className={inputCls}
                  value={form.mobileNumber}
                  onChange={(e) =>
                    setForm({ ...form, mobileNumber: e.target.value })
                  }
                />
              </div>
              <div>
                <label className={labelCls}>Alternate Mobile Number</label>
                <input
                  type="tel"
                  className={inputCls}
                  value={form.alternateMobileNumber}
                  onChange={(e) =>
                    setForm({ ...form, alternateMobileNumber: e.target.value })
                  }
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className={labelCls}>Current Address *</label>
                <input
                  className={inputCls}
                  value={form.currentAddress}
                  onChange={(e) =>
                    setForm({ ...form, currentAddress: e.target.value })
                  }
                />
              </div>
              <div>
                <label className={labelCls}>City *</label>
                <input
                  className={inputCls}
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>State *</label>
                <input
                  className={inputCls}
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>PIN Code *</label>
                <input
                  className={inputCls}
                  value={form.pinCode}
                  onChange={(e) => setForm({ ...form, pinCode: e.target.value })}
                />
              </div>
            </div>
          </section>

          {/* C. Educational Information */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              C. Educational Information
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
              <div>
                <label className={labelCls}>Highest Course Qualification *</label>
                <input
                  placeholder="e.g. B.Tech, MCA, B.Sc, MBA"
                  className={inputCls}
                  value={form.course}
                  onChange={(e) => setForm({ ...form, course: e.target.value })}
                />
              </div>
              <div>
                <label className={labelCls}>Passing Year *</label>
                <input
                  placeholder="e.g. 2026"
                  className={inputCls}
                  value={form.graduationYear}
                  onChange={(e) =>
                    setForm({ ...form, graduationYear: e.target.value })
                  }
                />
              </div>
            </div>
          </section>

          {/* D. Identity Information */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              D. Identity Information (Encrypted &amp; Restricted)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Provide PAN details only if required for placement. All identity fields are encrypted at rest and masked in listings.
            </p>
            <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
              <div>
                <label className={labelCls}>
                  PAN Card Number{" "}
                  {me.profile?.panMasked ? `(Saved: ${me.profile.panMasked})` : "(Optional)"}
                </label>
                <input
                  placeholder="ABCDE1234F"
                  value={form.panNumber}
                  onChange={(e) =>
                    setForm({ ...form, panNumber: e.target.value.toUpperCase() })
                  }
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>
                  PAN Card Password{" "}
                  {me.profile?.hasPanPassword ? "(Saved: ••••••••)" : "(Optional)"}
                </label>
                <PasswordInput
                  placeholder="Enter PAN password if applicable"
                  value={form.panPassword}
                  onChange={(e) =>
                    setForm({ ...form, panPassword: e.target.value })
                  }
                  className={inputCls}
                />
              </div>
            </div>
          </section>

          {/* Submission Verification */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Submission Verification
            </h2>

            {/* Individual Document Questions */}
            {(
              [
                {
                  key: "submitted10th",
                  reasonKey: "reason10th",
                  question: "Did you submit your 10th Marksheet / Certificate? *",
                  placeholder: "Please explain why your 10th document is not submitted...",
                },
                {
                  key: "submitted12th",
                  reasonKey: "reason12th",
                  question: "Did you submit your 12th Marksheet / Degree? *",
                  placeholder: "Please explain why your 12th degree is not submitted...",
                },
                {
                  key: "submittedHigherGrad",
                  reasonKey: "reasonHigherGrad",
                  question: "Did you submit your Higher Graduation Degree? *",
                  placeholder: "Please explain why your higher graduation degree is not submitted...",
                },
                {
                  key: "submittedBankDetails",
                  reasonKey: "reasonBankDetails",
                  question: "Did you submit your Bank Details & Access? *",
                  placeholder: "Please explain why your bank details & access are not submitted...",
                },
              ] as const
            ).map((item, idx) => {
              const val = form[item.key];
              const reasonVal = form[item.reasonKey];
              return (
                <div
                  key={item.key}
                  className={`space-y-2.5 ${
                    idx > 0 ? "border-t border-slate-100 pt-4 dark:border-slate-800" : ""
                  }`}
                >
                  <label className={labelCls}>{item.question}</label>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { label: "Yes", flag: true },
                      { label: "No", flag: false },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            [item.key]: opt.flag,
                            [item.reasonKey]: opt.flag ? "" : reasonVal,
                          })
                        }
                        className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          val === opt.flag
                            ? opt.flag
                              ? "border-emerald-600 bg-emerald-600 text-white"
                              : "border-red-600 bg-red-600 text-white"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  {val === true && (
                    <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      ✓ Marked as submitted.
                    </p>
                  )}
                  {val === false && (
                    <div className="space-y-2.5">
                      <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                        <span>
                          Document Compliance Notice: All pending documents must be submitted prior to your company joining date to complete onboarding without delays.
                        </span>
                      </div>
                      <div>
                        <label className={labelCls}>Reason *</label>
                        <textarea
                          rows={2}
                          required
                          placeholder={item.placeholder}
                          value={reasonVal}
                          onChange={(e) =>
                            setForm({ ...form, [item.reasonKey]: e.target.value })
                          }
                          className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Question 2: Mobile */}
            <div className="space-y-2.5 border-t border-slate-100 pt-4 dark:border-slate-800">
              <label className={labelCls}>Did you submit Mobile? *</label>
              <div className="flex flex-wrap gap-2">
                {[
                  { label: "Yes", val: true },
                  { label: "No", val: false },
                ].map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        submittedMobile: opt.val,
                        mobileMissingReason: opt.val
                          ? ""
                          : form.mobileMissingReason,
                      })
                    }
                    className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      form.submittedMobile === opt.val
                        ? opt.val
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-red-600 bg-red-600 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {form.submittedMobile === true && (
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  ✓ Great! Mobile marked as submitted.
                </p>
              )}
              {form.submittedMobile === false && (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>
                      Policy Notice: If you have not submitted a mobile device, a mobile phone will be arranged for you and its cost will be adjusted against your first month&apos;s salary.
                    </span>
                  </div>
                  <div>
                    <label className={labelCls}>
                      Reason for not submitting mobile *
                    </label>
                    <textarea
                      rows={2}
                      required
                      placeholder="Please explain why mobile is not submitted..."
                      value={form.mobileMissingReason}
                      onChange={(e) =>
                        setForm({ ...form, mobileMissingReason: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 cursor-pointer"
            >
              <Save className="h-4 w-4" />
              {saving ? "Saving Draft..." : "Save Profile Draft"}
            </button>
          </div>
        </form>

        {/* E. Student Agreement & Submit */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                E. {me.agreement.title} ({me.agreement.version})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Open the agreement in full view, read it carefully, and accept before submitting your profile.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAgreementModal(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/50 dark:text-blue-300 cursor-pointer"
              >
                <FileText className="h-4 w-4" />
                View Full Agreement
              </button>
              {me.agreement.hasPdf && (
                <a
                  href={apiUrl("/api/student/agreement/pdf")}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  Open PDF
                </a>
              )}
            </div>
          </div>

          <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={agreementChecked}
              onChange={(e) => handleAcceptAgreement(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            <span>
              I have read and accept the Candidate Placement Agreement ({me.agreement.version}).
              {me.agreement.acceptedAt && (
                <span className="ml-1.5 text-emerald-600 font-semibold">
                  (Accepted {new Date(me.agreement.acceptedAt).toLocaleString()})
                </span>
              )}
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <p className="text-xs text-slate-500">
              {me.missingFields.length > 0
                ? `Remaining mandatory items: ${me.missingFields.slice(0, 4).join(", ")}${
                    me.missingFields.length > 4 ? ` (+${me.missingFields.length - 4} more)` : ""
                  }`
                : "All mandatory fields are complete."}
            </p>
            <button
              type="button"
              onClick={handleSubmitForApproval}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              <Send className="h-4 w-4" />
              {submitting ? "Submitting..." : "Submit Profile for Approval"}
            </button>
          </div>
        </section>
      </main>

      {/* Full-Visible Floating Agreement Modal */}
      {showAgreementModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-6">
          <div className="flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {me.agreement.title} ({me.agreement.version})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Please read the complete agreement below before accepting.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAgreementModal(false)}
                className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close agreement"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {me.agreement.contentText && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
                  {me.agreement.contentText}
                </div>
              )}
              {me.agreement.hasPdf && (
                <iframe
                  src={apiUrl("/api/student/agreement/pdf")}
                  title={me.agreement.title}
                  className="h-[65vh] w-full rounded-xl border border-slate-200 dark:border-slate-800"
                />
              )}
              {!me.agreement.contentText && !me.agreement.hasPdf && (
                <p className="text-sm text-slate-500">
                  No agreement content has been uploaded yet.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 px-6 py-4 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowAgreementModal(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleAcceptAgreement(true);
                  setShowAgreementModal(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                I Have Read &amp; Accept Agreement
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
