import { authHeader, getSession } from "@/lib/Auth";
import { isolatedLabAdminApiOrigin } from "@/lib/labProfitCapApi";

export const ORDINARY_CLEARING_PATH = "/admin/futures-v2/ordinary-clearing";

const balanceKeys = [
  "prefundedPrincipal", "outstandingAdvance", "remainingPrincipal", "heldSurplus", "totalAvailable",
] as const;
const historyKeys = ["totalAdvanced", "totalRepaid"] as const;
type BalanceKey = (typeof balanceKeys)[number];
type HistoryKey = (typeof historyKeys)[number];

export type OrdinaryClearingRow = {
  symbol: string;
  status: "configured" | "unconfigured";
  lastActivityAt: string | null;
} & Record<BalanceKey, string | null> & Partial<Record<HistoryKey, string | null>>;

export type OrdinaryClearingSnapshot = { currency: "BI2XUSD"; rows: OrdinaryClearingRow[] };

export class OrdinaryClearingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function canViewOrdinaryClearing() {
  if (!isolatedLabAdminApiOrigin()) return false;
  const session = getSession();
  return Boolean(session?.token && session.user?.role === "Super Admin");
}

function nonnegativeExactAmount(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,119})\.\d{6}$/.test(value);
}

function isUTCStamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return false;
  const ts = Date.parse(value);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 19) === value.slice(0, 19);
}

function readSnapshot(value: unknown): OrdinaryClearingSnapshot {
  const bad = () => new OrdinaryClearingError(502, "The gateway returned an invalid clearing snapshot.");
  if (!value || typeof value !== "object") throw bad();
  const data = value as Record<string, unknown>;
  if (data.currency !== "BI2XUSD" || !Array.isArray(data.rows) || data.rows.length > 1000) throw bad();
  const seen = new Set<string>();
  const rows = data.rows.map((value): OrdinaryClearingRow => {
    if (!value || typeof value !== "object") throw bad();
    const row = value as Record<string, unknown>;
    if (typeof row.symbol !== "string" || !/^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(row.symbol) ||
      seen.has(row.symbol) || (row.status !== "configured" && row.status !== "unconfigured")) throw bad();
    seen.add(row.symbol);
    const configured = row.status === "configured";
    const hasHistory = historyKeys.some((key) => Object.prototype.hasOwnProperty.call(row, key));
    const keys = hasHistory ? [...balanceKeys, ...historyKeys] : balanceKeys;
    for (const key of keys) {
      if (configured ? !nonnegativeExactAmount(row[key]) : row[key] !== null) throw bad();
    }
    if (row.lastActivityAt !== null && (!configured || !isUTCStamp(row.lastActivityAt))) throw bad();
    return {
      symbol: row.symbol,
      status: row.status,
      lastActivityAt: row.lastActivityAt as string | null,
      prefundedPrincipal: row.prefundedPrincipal as string | null,
      outstandingAdvance: row.outstandingAdvance as string | null,
      remainingPrincipal: row.remainingPrincipal as string | null,
      heldSurplus: row.heldSurplus as string | null,
      totalAvailable: row.totalAvailable as string | null,
      ...(hasHistory ? {
        totalAdvanced: row.totalAdvanced as string | null,
        totalRepaid: row.totalRepaid as string | null,
      } : {}),
    };
  });
  return { currency: "BI2XUSD", rows };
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
  if (response.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") {
    throw new OrdinaryClearingError(502, "The gateway returned an invalid clearing snapshot.");
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new OrdinaryClearingError(502, "The gateway returned an invalid clearing snapshot.");
  }
  return readSnapshot(json);
}
