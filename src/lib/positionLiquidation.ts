// An isolated liquidation threshold uses the actual remaining collateral.
// Cross shares wallet equity across positions, so this number cannot be
// calculated honestly from a single position and leverage.
export function isolatedLiquidationPrice(
  mode: "ISOLATED" | "CROSS" | undefined,
  side: "long" | "short",
  entry: number,
  margin: number,
  size: number,
  maintenanceRatePct?: number,
): number | null {
  if (mode !== "ISOLATED" || maintenanceRatePct === undefined
      || ![entry, margin, size, maintenanceRatePct].every(Number.isFinite)
      || entry <= 0 || size <= 0 || margin < 0 || maintenanceRatePct < 0 || maintenanceRatePct >= 100) {
    return null;
  }
  const mmr = maintenanceRatePct / 100;
  const perUnit = margin / size;
  const threshold = side === "long"
    ? (entry - perUnit) / (1 - mmr)
    : (entry + perUnit) / (1 + mmr);
  return Number.isFinite(threshold) && threshold > 0 ? threshold : null;
}
