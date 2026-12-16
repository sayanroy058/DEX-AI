// Client-side estimate of a futures budget order. The engine is authoritative:
// it recomputes the quantity at each actual fill price. This estimate only
// previews the result for the user.
//
// Engine cost model (internal/orderbook/budget.go): cost = notional/leverage +
// notional*feeRate, with notional = qty*price. For a budget B the notional is
// B / (1/leverage + feeRate), and the quantity is that notional divided by the
// price, floored to the lot size.

export function estimateBudgetNotional(budget: number, leverage: number, feeRate: number): number {
  if (!(budget > 0) || !(leverage > 0) || feeRate < 0) return 0;
  return budget / (1 / leverage + feeRate);
}

// Floors to the lot size, guarding against binary floating-point error by
// rounding to a fixed number of decimals first.
export function estimateBudgetQuantity(
  budget: number,
  price: number,
  leverage: number,
  feeRate: number,
  lotSize: number,
): number {
  if (!(price > 0) || !(lotSize > 0)) return 0;
  const notional = estimateBudgetNotional(budget, leverage, feeRate);
  const raw = Number((notional / price).toFixed(12));
  const steps = Math.floor(Number((raw / lotSize).toFixed(9)));
  return Number((steps * lotSize).toFixed(12));
}
