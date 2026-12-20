// The quote's three buckets use whole micro-units. Round each up for a
// conservative estimate, then round size down to the largest affordable lot.
const WALLET_UNITS = 1_000_000n;
const DECIMAL_UNITS = 1_000_000_000_000n;
function nonnegativeFixed(value: string, decimals: number): bigint | null {
  if (value.startsWith(".")) value = "0" + value;
  if (!/^\d{1,20}(?:\.\d{0,20})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (/[1-9]/.test(fraction.slice(decimals))) return null;
  return BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, "0"));
}
function fixedRate(rate: number): bigint | null {
  if (!Number.isFinite(rate) || rate < 0 || rate >= 1) return null;
  const decimal = rate.toFixed(12);
  return Number(decimal) === rate ? nonnegativeFixed(decimal, 12) : null;
}
const ceilDiv = (value: bigint, divisor: bigint) => (value + divisor - 1n) / divisor;
export function lockedLimitEstimate(args: {
  wallet: number;
  percent: number;
  desiredMargin?: string;
  price: string;
  lotSize: string;
  maxQuantity: string;
  maxPrice: string;
  tickSize: string;
  leverage: number;
  openingRate: number;
  reserveRate: number;
}) {
  const { wallet, percent, desiredMargin, leverage } = args;
  const price = nonnegativeFixed(args.price, 12);
  const tick = nonnegativeFixed(args.tickSize, 12);
  const lot = nonnegativeFixed(args.lotSize, 12);
  const max = nonnegativeFixed(args.maxQuantity, 12);
  const maxPrice = nonnegativeFixed(args.maxPrice, 12);
  const opening = fixedRate(args.openingRate);
  const reserve = fixedRate(args.reserveRate);
  const walletRaw = Math.round(wallet * Number(WALLET_UNITS));
  const pctRaw = Math.round(percent * 1e6);
  if (price === null || tick === null || lot === null || max === null || maxPrice === null ||
    opening === null || reserve === null || !price || !lot || !tick || !maxPrice ||
    price > maxPrice || price % tick !== 0n ||
    !Number.isSafeInteger(walletRaw) || walletRaw < 0 ||
    !Number.isSafeInteger(pctRaw) || pctRaw < 0 || pctRaw > 100_000_000 ||
    !Number.isSafeInteger(leverage) || leverage < 1) return null;
  const totalBudget = BigInt(walletRaw);
  const selectedBudget = desiredMargin === undefined ? totalBudget * BigInt(pctRaw) / 100_000_000n : totalBudget;
  // Manual Size is a risk-margin target, not an extra wallet debit.
  const marginCap = desiredMargin === undefined ? undefined :
    nonnegativeFixed(desiredMargin === "" ? "0" : desiredMargin, 6);
  if (marginCap === null) return null;
  const leverageUnits = BigInt(leverage);
  const entryUnit = lot * price;
  const notionalScale = DECIMAL_UNITS * DECIMAL_UNITS;
  const costs = (lots: bigint) => {
    const entry = lots * entryUnit;
    const m = ceilDiv(entry * WALLET_UNITS, notionalScale * leverageUnits);
    const f = ceilDiv(entry * opening * WALLET_UNITS, notionalScale * DECIMAL_UNITS);
    const r = ceilDiv(entry * reserve * WALLET_UNITS, notionalScale * DECIMAL_UNITS);
    return { m, f, r, total: m + f + r };
  };
  let low = 0n;
  let high = max / lot;
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    const { m, total } = costs(mid);
    if (total <= selectedBudget && (marginCap === undefined || m <= marginCap)) low = mid;
    else high = mid - 1n;
  }
  const final = costs(low);
  const rawQuantity = low * lot;
  const quantity = (String(rawQuantity / DECIMAL_UNITS) + "." +
    (rawQuantity % DECIMAL_UNITS).toString().padStart(12, "0")).replace(/\.?0+$/, "");
  const rawNotional = rawQuantity * price;
  const notional = Number(String(rawNotional / notionalScale) + "." +
    (rawNotional % notionalScale).toString().padStart(24, "0"));
  const fromRaw = (n: bigint) => Number(n) / Number(WALLET_UNITS);
  return {
    quantity, orderValue: notional,
    margin: fromRaw(final.m), openingFee: fromRaw(final.f), reserve: fromRaw(final.r),
    total: fromRaw(final.total), remainder: fromRaw(totalBudget - final.total),
  };
}
