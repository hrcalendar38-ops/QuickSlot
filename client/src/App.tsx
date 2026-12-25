import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";

const BookingPage = lazy(() =>
  import("./pages/BookingPage").then((m) => ({ default: m.BookingPage }))
);
const ConfirmationPage = lazy(() =>
  import("./pages/ConfirmationPage").then((m) => ({
    default: m.ConfirmationPage,
  }))
);
const AdminPage = lazy(() =>
  import("./pages/AdminPage").then((m) => ({ default: m.AdminPage }))
);
const StudentLoginPage = lazy(() =>
  import("./pages/StudentLoginPage").then((m) => ({
    default: m.StudentLoginPage,
  }))
);
const StudentDashboardPage = lazy(() =>
  import("./pages/StudentDashboardPage").then((m) => ({
    default: m.StudentDashboardPage,
  }))
);
const StudentProfilePage = lazy(() =>
  import("./pages/StudentProfilePage").then((m) => ({
    default: m.StudentProfilePage,
  }))
);

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
      <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<BookingPage />} />
          <Route path="/student" element={<BookingPage />} />
          <Route path="/student/login" element={<StudentLoginPage />} />
          <Route path="/student/dashboard" element={<StudentDashboardPage />} />
          <Route path="/student/profile" element={<StudentProfilePage />} />
          <Route path="/student/book" element={<BookingPage />} />
          <Route path="/candidate" element={<BookingPage />} />
          <Route path="/candidate/login" element={<StudentLoginPage />} />
          <Route
            path="/candidate/dashboard"
            element={<StudentDashboardPage />}
          />
          <Route path="/candidate/profile" element={<StudentProfilePage />} />
          <Route path="/candidate/book" element={<BookingPage />} />
          <Route path="/book" element={<BookingPage />} />
          <Route
            path="/confirmation/:bookingCode"
            element={<ConfirmationPage />}
          />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/student/login" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
export default App;
