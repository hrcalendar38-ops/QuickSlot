import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
} from "react-router-dom";
import { BookingPage } from "./pages/BookingPage";
import { ConfirmationPage } from "./pages/ConfirmationPage";
import { AdminPage } from "./pages/AdminPage";
import { StudentLoginPage } from "./pages/StudentLoginPage";
import { StudentDashboardPage } from "./pages/StudentDashboardPage";
import { StudentProfilePage } from "./pages/StudentProfilePage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<BookingPage />} />
        <Route path="/student" element={<BookingPage />} />
        <Route path="/student/login" element={<StudentLoginPage />} />
        <Route path="/student/dashboard" element={<StudentDashboardPage />} />
        <Route path="/student/profile" element={<StudentProfilePage />} />
        <Route path="/student/book" element={<BookingPage />} />
        <Route path="/candidate" element={<BookingPage />} />
        <Route path="/candidate/login" element={<StudentLoginPage />} />
        <Route path="/candidate/dashboard" element={<StudentDashboardPage />} />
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
    </BrowserRouter>
  );
}
export default App;
