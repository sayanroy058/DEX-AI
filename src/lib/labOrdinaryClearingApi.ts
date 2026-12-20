import { authHeader, getSession } from "@/lib/Auth";
import { isolatedLabAdminApiOrigin } from "@/lib/labProfitCapApi";
import { decodeOrdinaryClearingResponse, ORDINARY_CLEARING_PATH, OrdinaryClearingError } from "@/lib/ordinaryClearingSnapshot";

export { ORDINARY_CLEARING_PATH } from "@/lib/ordinaryClearingSnapshot";

export function canViewOrdinaryClearing() {
  if (!isolatedLabAdminApiOrigin()) return false;
  const session = getSession();
  return Boolean(session?.token && session.user?.role === "Super Admin");
}

export async function getLabOrdinaryClearing(signal?: AbortSignal) {
  const origin = isolatedLabAdminApiOrigin();
  if (!origin) throw new OrdinaryClearingError(404, "The isolated lab is not configured.");
  if (!canViewOrdinaryClearing()) throw new OrdinaryClearingError(403, "Only an isolated lab Super Admin can view clearing.");
  const headers = new Headers(authHeader());
  if (!headers.has("Authorization")) throw new OrdinaryClearingError(401, "Sign in to the isolated lab again.");
  headers.set("Accept", "application/json");
  const response = await fetch(origin + ORDINARY_CLEARING_PATH, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store", signal, headers,
  });
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "Sign in to the isolated lab again.",
      403: "Only an isolated lab Super Admin can view clearing.",
      404: "This gateway does not expose the isolated clearing snapshot.",
      503: "The clearing ledger is temporarily unavailable.",
    };
    throw new OrdinaryClearingError(response.status, messages[response.status] ?? "Could not read ordinary Futures clearing.");
  }
  return decodeOrdinaryClearingResponse(response);
}
