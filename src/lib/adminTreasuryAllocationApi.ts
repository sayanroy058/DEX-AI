import { getSession } from "@/lib/Auth";
import { configuredClearingApiBase } from "@/lib/adminOrdinaryClearingApi";
import { ORDINARY_CLEARING_PATH } from "@/lib/ordinaryClearingSnapshot";
import {
  exactTreasuryAmount, isTreasuryIntent, treasuryContract, type TreasuryIntent, type TreasuryReceipt,
} from "@/lib/treasuryAllocation";

const treasuryPath = ORDINARY_CLEARING_PATH + "/treasury-allocations";
type Market = { symbol: string; maximumAmount: string };

export type TreasuryCapability = { available: boolean; retryAvailable: boolean; retryMarkets: string[]; markets: Market[] };

export class AdminTreasuryError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function treasurySession() {
  if (import.meta.env.VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_TREASURY_ENABLED !== "true") return null;
  const base = configuredClearingApiBase();
  const session = getSession();
  if (!base || !session?.token || session.user?.role !== "Super Admin" || !session.user.loginId) return null;
  // Distinct from the lab storage. Do not store the bearer or an account ID in the intent.
  const scope = "bitdx.standard.ordinary-clearing.pending.v1:" + JSON.stringify([base, session.user.loginId]);
  return { base, scope, token: session.token };
}

export function adminTreasuryStorageScope() {
  return treasurySession()?.scope ?? null;
}

function auth(scope: string) {
  const session = treasurySession();
  if (session?.scope !== scope) throw new AdminTreasuryError(403, "This admin session no longer authorizes Treasury access.");
  return session;
}

async function jsonObject(response: Response, message: string): Promise<Record<string, unknown>> {
  try {
    if (response.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") throw new Error();
    const data: unknown = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch {
    throw new AdminTreasuryError(502, message);
  }
}

export async function readAdminTreasuryCapability(scope: string, signal: AbortSignal): Promise<TreasuryCapability> {
  const { base, token } = auth(scope);
  const response = await fetch(base + treasuryPath, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store", signal,
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  });
  if (response.status !== 200) throw new AdminTreasuryError(response.status, "No authorized Treasury capability is available.");
  const message = "The gateway returned an invalid Treasury capability.";
  const data = await jsonObject(response, message);
  if (data.currency !== "BI2XUSD" || typeof data.available !== "boolean" ||
    typeof data.retryAvailable !== "boolean" || !Array.isArray(data.markets) || data.markets.length > 1000 ||
    !Array.isArray(data.retryMarkets) || data.retryMarkets.length > 1000 ||
    data.retryAvailable !== (data.retryMarkets.length > 0) || data.available !== (data.markets.length > 0)) {
    throw new AdminTreasuryError(502, message);
  }
  const seen = new Set<string>();
  const markets: Market[] = data.markets.map((market: unknown) => {
    if (!market || typeof market !== "object") throw new AdminTreasuryError(502, message);
    const { symbol, maximumAmount } = market as Record<string, unknown>;
    if (typeof symbol !== "string" || !treasuryContract.test(symbol) || seen.has(symbol) ||
      typeof maximumAmount !== "string" || exactTreasuryAmount(maximumAmount) !== maximumAmount) {
      throw new AdminTreasuryError(502, message);
    }
    seen.add(symbol);
    return { symbol, maximumAmount };
  });
  const retryMarkets: string[] = [];
  const seenRetry = new Set<string>();
  for (const candidate of data.retryMarkets) {
    if (typeof candidate !== "string" || !treasuryContract.test(candidate) || seenRetry.has(candidate)) {
      throw new AdminTreasuryError(502, message);
    }
    seenRetry.add(candidate);
    retryMarkets.push(candidate);
  }
  if (markets.some(({ symbol }) => !seenRetry.has(symbol))) throw new AdminTreasuryError(502, message);
  return { available: data.available, retryAvailable: data.retryAvailable, retryMarkets, markets };
}

export function allowsTreasuryAmount(capability: TreasuryCapability | null, symbol: string, amount: string | null) {
  if (!capability?.available || !amount || exactTreasuryAmount(amount) !== amount) return false;
  const market = capability.markets.find((item) => item.symbol === symbol);
  return !!market && BigInt(amount.replace(".", "")) <= BigInt(market.maximumAmount.replace(".", ""));
}

export async function allocateAdminTreasury(scope: string, intent: TreasuryIntent, signal: AbortSignal): Promise<TreasuryReceipt> {
  const { base, token } = auth(scope);
  if (!isTreasuryIntent(intent)) throw new AdminTreasuryError(400, "The Treasury request is invalid.");
  const response = await fetch(base + treasuryPath, {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store", signal,
    headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ requestId: intent.requestId, symbol: intent.symbol, amount: intent.amount }),
  });
  if (response.status !== 200) {
    const errors: Record<number, string> = {
      400: "The request was rejected.",
      401: "Sign in to the admin panel again.",
      403: "The gateway did not authorize this allocation.",
      404: "The gateway did not enable Treasury allocation.",
      409: "This attempt was rejected. Treasury funds or the approved limit may be insufficient, or the contract is already configured.",
    };
    throw new AdminTreasuryError(response.status, errors[response.status] ?? "The gateway did not confirm the allocation.");
  }
  const message = "The allocation receipt could not be verified.";
  const receipt = await jsonObject(response, message);
  const { status, replayed } = receipt;
  if (!isTreasuryIntent(receipt) || receipt.requestId !== intent.requestId || receipt.symbol !== intent.symbol ||
    receipt.amount !== intent.amount || status !== "allocated" || typeof replayed !== "boolean") {
    throw new AdminTreasuryError(502, message);
  }
  return { ...intent, status, replayed };
}
