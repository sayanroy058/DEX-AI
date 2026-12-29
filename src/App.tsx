import { preloadChartLibrary } from "@/lib/preloadChart";
import { useLayoutEffect, useEffect, useState, lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { setAuthExpiredHandler } from "@/lib/apiClient";
import { stashPendingReferralCode } from "@/lib/useWallet";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { readTheme, type ThemeMode } from "@/lib/theme";

const Maintenance = lazy(() => import("./pages/Maintenance.tsx"));

const queryClient = new QueryClient();

function ScrollToTop() {
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    document.querySelector("main")?.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname]);

  return null;
}

/** Captures a "?ref=CODE" referral/affiliate signup code from the URL on
 *  first load and stashes it for the next wallet login to consume — see
 *  stashPendingReferralCode/consumePendingReferralCode in useWallet.ts. Only
 *  meaningful for a brand-new user's first login; harmless if the visitor
 *  already has an account (the backend never re-links a returning user). */
function ReferralCodeCapture() {
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("ref");
    if (code) stashPendingReferralCode(code.trim());
  }, []);
  return null;
}

/** Surfaces a session-expiry notice when any API call gets a 401/403. The
 *  stale token is already cleared inside apiClient; here we just tell the user. */
function AuthExpiryWatcher() {
  useEffect(() => {
    // The API client still clears expired sessions, but expiry is handled
    // silently instead of showing a notification on every failed request.
    setAuthExpiredHandler(() => {});
    return () => setAuthExpiredHandler(null);
  }, []);
  return null;
}

function ThemeAwareSonner() {
  const [theme, setTheme] = useState<ThemeMode>(readTheme);

  useEffect(() => {
    const onThemeChange = (event: Event) => {
      setTheme((event as CustomEvent<ThemeMode>).detail);
    };

    window.addEventListener("dex-theme-change", onThemeChange);
    return () => window.removeEventListener("dex-theme-change", onThemeChange);
  }, []);

  return <Sonner theme={theme === "light" ? "light" : "dark"} position="top-right" />;
}

/** Minimal full-viewport loading state shown only while a lazy route chunk
 *  is actually being fetched/parsed (React only renders this fallback for
 *  chunks not already cached by the browser/module loader) — deliberately
 *  unstyled/near-invisible rather than a branded spinner, since it's on
 *  screen for a very short time on a fast connection and must not itself
 *  cause layout shift against whatever the page below renders. */
function RouteFallback() {
  return <div className="min-h-screen" aria-hidden="true" />;
}

const App = () => {
  useEffect(() => { preloadChartLibrary(); }, []);
  return (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider delayDuration={200}>
      <Toaster />
      <ThemeAwareSonner />
      <BrowserRouter>
        <ScrollToTop />
        <AuthExpiryWatcher />
        <ReferralCodeCapture />
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Maintenance />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
  );
};

export default App;
