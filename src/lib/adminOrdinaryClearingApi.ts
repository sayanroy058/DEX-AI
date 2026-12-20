import { getSession } from "@/lib/Auth";
import {
  decodeOrdinaryClearingResponse, ORDINARY_CLEARING_PATH, OrdinaryClearingError,
} from "@/lib/ordinaryClearingSnapshot";

export function configuredClearingApiBase() {
  if (!import.meta.env.PROD || import.meta.env.VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_READ_ENABLED !== "true") return null;
  const base = import.meta.env.VITE_AUTH_API_URL;
  if (!base) return null;
  try {
    const u = new URL(base);
    if (u.protocol !== "https:" || !u.hostname || u.username || u.password || u.search || u.hash) return null;
    return u.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function canViewAdminOrdinaryClearing() {
  if (!configuredClearingApiBase()) return false;
  const session = getSession();
  return Boolean(session?.token && session.user?.role === "Super Admin");
}

export async function readAdminOrdinaryClearing(signal: AbortSignal) {
  const base = configuredClearingApiBase();
  if (!base) throw new OrdinaryClearingError(404, "The clearing view is disabled for this build.");
  const session = getSession();
  if (!session?.token) throw new OrdinaryClearingError(401, "Sign in to the admin panel again.");
  if (session.user?.role !== "Super Admin") throw new OrdinaryClearingError(403, "Only a Super Admin can view ordinary Futures clearing.");
  // The backend must independently validate the signed regular admin bearer and
  // current role. The stored UI role merely avoids reads for other users.
  const response = await fetch(base + ORDINARY_CLEARING_PATH, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store", signal,
    headers: { Accept: "application/json", Authorization: `Bearer ${session.token}` },
  });
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "Sign in to the admin panel again.",
      403: "Only a Super Admin can view ordinary Futures clearing.",
      404: "This gateway has not enabled the clearing view.",
      503: "No verified clearing snapshot is available.",
    };
    throw new OrdinaryClearingError(response.status, messages[response.status] ?? "Could not read ordinary Futures clearing.");
  }
  return decodeOrdinaryClearingResponse(response);
}
