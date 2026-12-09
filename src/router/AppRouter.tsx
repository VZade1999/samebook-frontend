import { Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import React, { Suspense, lazy, useEffect } from "react";
import PublicRoutes from "./PublicRoutes";
import PrivateRoutes from "./PrivateRoutes";
import LandingPage from "../pages/Landing";
import { useSelector } from "react-redux";

// A meeting's guest link: people outside the company, no login.
const GuestMeetPage = lazy(() => import("../modules/connect/meetings/GuestMeetPage"));

const AppRouter = () => {
  const authDetails = useSelector((state: any) => state.authn);
  const navigate = useNavigate();
  const location = useLocation();

  // Only bounce an already-logged-in visitor away from the login form itself.
  // The landing page ("/") and any other public route must stay reachable
  // regardless of auth state — this used to unconditionally redirect on every
  // mount, which hijacked any route (including a public marketing page).
  useEffect(() => {
    if (authDetails?.isLoggedIn && location.pathname === "/login") {
      navigate("/app/dashboard");
    }
  }, [authDetails?.isLoggedIn, location.pathname]);

  return (
    <Routes>
      {/* Public marketing page — no auth required */}
      <Route path="/" element={<LandingPage />} />

      {/* Meeting guest link — works signed in or not */}
      <Route
        path="/meet/:token"
        element={
          <Suspense fallback={null}>
            <GuestMeetPage />
          </Suspense>
        }
      />

      {/* Public Routes (login, etc.) */}
      <Route path="/*" element={<PublicRoutes />} />

      {/* Private Routes */}
      <Route path="/app/*" element={<PrivateRoutes />} />

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

export default AppRouter;
