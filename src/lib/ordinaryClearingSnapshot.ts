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

function nonnegativeExactAmount(value: unknown): value is string {
  return typeof value === "string" && /^(?:0|[1-9]\d{0,119})\.\d{6}$/.test(value);
}

function isUTCStamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return false;
  const ts = Date.parse(value);
  return Number.isFinite(ts) && new Date(ts).toISOString().slice(0, 19) === value.slice(0, 19);
}

function readOrdinaryClearingSnapshot(value: unknown): OrdinaryClearingSnapshot {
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

export async function decodeOrdinaryClearingResponse(response: Response): Promise<OrdinaryClearingSnapshot> {
  if (response.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") {
    throw new OrdinaryClearingError(502, "The gateway returned an invalid clearing snapshot.");
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new OrdinaryClearingError(502, "The gateway returned an invalid clearing snapshot.");
  }
  return readOrdinaryClearingSnapshot(json);
}
