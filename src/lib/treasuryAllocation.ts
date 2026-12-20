const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const treasuryContract = /^[A-Z0-9][A-Z0-9_-]{0,63}$/;

export type TreasuryIntent = { requestId: string; symbol: string; amount: string };
export type TreasuryReceipt = TreasuryIntent & { status: "allocated"; replayed: boolean };

export function exactTreasuryAmount(input: string) {
  if (!/^(?:0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(input)) return null;
  const [whole, fraction = ""] = input.split(".");
  const raw = BigInt(whole + fraction.padEnd(6, "0"));
  if (raw <= 0n || raw > 9_223_372_036_854_775_807n) return null;
  return `${whole}.${fraction.padEnd(6, "0")}`;
}

export function isTreasuryIntent(value: unknown): value is TreasuryIntent {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.requestId === "string" && uuidV4.test(v.requestId) &&
    typeof v.symbol === "string" && treasuryContract.test(v.symbol) &&
    typeof v.amount === "string" && exactTreasuryAmount(v.amount) === v.amount;
}
