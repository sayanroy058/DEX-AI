import { authHeader, getSession } from "@/lib/Auth";
import { isolatedLabAdminApiOrigin } from "@/lib/labProfitCapApi";
import { canViewOrdinaryClearing, ORDINARY_CLEARING_PATH } from "@/lib/labOrdinaryClearingApi";

import { isTreasuryIntent, type TreasuryIntent, type TreasuryReceipt } from "@/lib/treasuryAllocation";
export { exactTreasuryAmount, isTreasuryIntent, type TreasuryIntent, type TreasuryReceipt } from "@/lib/treasuryAllocation";

const definite = new Set([400, 401, 403, 404, 405, 409]);
export class TreasuryAllocationError extends Error {
  constructor(public status: number, message: string) { super(message); }
  get definite() { return definite.has(this.status); }
}

export function canAllocateLabTreasury() {
  return import.meta.env.DEV && import.meta.env.VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE === "1" &&
    canViewOrdinaryClearing();
}

// Never persist a bearer or other credential. Only a scoped, immutable
// pending request survives a reload in this same browser tab.
export function treasuryIntentStorageKey() {
  const session = getSession();
  const origin = isolatedLabAdminApiOrigin();
  return canAllocateLabTreasury() && origin && session?.user.loginId
    ? `bitdx.ordinary-clearing.pending.v1:${origin}:${session.user.loginId}` : null;
}

export async function allocateLabTreasury(intent: TreasuryIntent, signal: AbortSignal): Promise<TreasuryReceipt> {
  const origin = isolatedLabAdminApiOrigin();
  if (!origin || !canAllocateLabTreasury()) throw new TreasuryAllocationError(404, "Treasury allocation is disabled in this isolated lab.");
  if (!isTreasuryIntent(intent)) throw new TreasuryAllocationError(400, "The Treasury request is invalid.");
  const headers = new Headers(authHeader());
  if (!headers.has("Authorization")) throw new TreasuryAllocationError(401, "Sign in to the isolated lab again.");
  headers.set("Content-Type", "application/json");
  headers.set("Accept", "application/json");
  const response = await fetch(origin + ORDINARY_CLEARING_PATH + "/treasury-allocations", {
    method: "POST", signal, cache: "no-store", redirect: "error", credentials: "omit", headers,
    body: JSON.stringify({requestId: intent.requestId, symbol: intent.symbol, amount: intent.amount}),
  });
  if (response.status !== 200) {
    const errors: Record<number, string> = {
      400: "The contract or amount was rejected.",
      401: "Sign in to the isolated lab again.",
      403: "Only an authorized isolated lab Super Admin can allocate Treasury funds.",
      404: "Treasury allocation is disabled in this isolated gateway.",
      405: "This gateway does not accept Treasury allocations.",
      409: "No allocation was made by this attempt. Treasury funds or the approved limit may be insufficient, or this contract is already configured.",
    };
    throw new TreasuryAllocationError(response.status, errors[response.status] ?? "The gateway did not confirm the allocation.");
  }
  if (response.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json") {
    throw new TreasuryAllocationError(502, "The allocation receipt could not be verified.");
  }
  let receipt: unknown;
  try { receipt = await response.json(); } catch {
    throw new TreasuryAllocationError(502, "The allocation receipt could not be verified.");
  }
  if (!isTreasuryIntent(receipt) || receipt.requestId !== intent.requestId || receipt.symbol !== intent.symbol ||
    receipt.amount !== intent.amount || (receipt as TreasuryReceipt).status !== "allocated" ||
    typeof (receipt as TreasuryReceipt).replayed !== "boolean") {
    throw new TreasuryAllocationError(502, "The allocation receipt could not be verified.");
  }
  return receipt as TreasuryReceipt;
}
