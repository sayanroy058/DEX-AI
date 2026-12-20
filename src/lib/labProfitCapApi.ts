import { authHeader } from "@/lib/Auth";

// The laboratory gateway's tagged handler is intentionally not wired in
// standard builds. Defense in depth: neither the page nor the API caller accepts
// a non-loopback host, and production bundling cannot opt into the lab route.
export function isolatedLabAdminApiOrigin() {
  if (!import.meta.env.DEV || import.meta.env.VITE_BITDX_ISOLATED_LAB_ADMIN !== "1" ||
    typeof window === "undefined") return null;
  const loopback = (u: URL) => u.protocol === "http:" &&
    (u.hostname === "127.0.0.1" || u.hostname === "localhost") &&
    !u.username && !u.password;
  try {
    const browser = new URL(window.location.origin);
    const api = new URL(import.meta.env.VITE_AUTH_API_URL || "");
    if (!loopback(browser) || !loopback(api) || api.pathname !== "/" || api.search || api.hash) return null;
    return api.origin;
  } catch {
    return null;
  }
}

export type LabProfitCap = { version: number; enabled: boolean; capRate: string; symbol?: string };

export class LabProfitCapError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function percentToCapRate(value: string): string | null {
  if (!/^\d{1,3}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const millionths = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
  if (millionths > 100_000_000) return null;
  return (millionths / 100_000_000).toFixed(8).replace(/\.?0+$/, "");
}

export function capRateToPercent(value: string): string | null {
  if (!/^\d(?:\.\d{1,8})?$/.test(value) || Number(value) > 1) return null;
  return (Number(value) * 100).toFixed(6).replace(/\.?0+$/, "");
}

async function requestLabProfitCap(method: "GET" | "PUT", body?: object, signal?: AbortSignal): Promise<LabProfitCap> {
  const origin = isolatedLabAdminApiOrigin();
  if (!origin) throw new LabProfitCapError(404, "The isolated lab is not configured.");
  const headers = new Headers(authHeader());
  if (!headers.has("Authorization")) throw new LabProfitCapError(401, "Sign in using the isolated lab admin session.");
  headers.set("Content-Type", "application/json");
  const response = await fetch(origin + "/admin/isolated-lab/profit-cap", {
    method, cache: "no-store", redirect: "error", credentials: "omit", signal,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const errors: Record<number, string> = {
      400: "The lab rejected that cap.",
      401: "The isolated lab admin session is not authenticated.",
      403: "Only an isolated lab Super Admin can manage this cap.",
      404: "This gateway has no isolated lab cap route.",
      409: "The cap changed on the server. Reload the latest version before saving.",
    };
    throw new LabProfitCapError(response.status, errors[response.status] ?? "The isolated lab cap request failed.");
  }
  const result: LabProfitCap = await response.json();
  if (!result || !Number.isSafeInteger(result.version) || result.version < 1 ||
    typeof result.enabled !== "boolean" || typeof result.capRate !== "string" || capRateToPercent(result.capRate) === null ||
    (result.symbol !== undefined && (typeof result.symbol !== "string" || !/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(result.symbol)))) {
    throw new LabProfitCapError(500, "The isolated lab returned an invalid policy response.");
  }
  return result;
}

export function getLabProfitCap(signal?: AbortSignal) {
  return requestLabProfitCap("GET", undefined, signal);
}

export function setLabProfitCap(expectedVersion: number, capRate: string, requestId: string, signal?: AbortSignal) {
  return requestLabProfitCap("PUT", { expectedVersion, capRate, requestId }, signal);
}
