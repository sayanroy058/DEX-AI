import { describe, expect, it } from "vitest";
import { lockedLimitEstimate } from "./lockedLimitEstimate";

const base = {
  wallet: 100, percent: 100, price: "100", lotSize: "0.001", tickSize: "0.01",
  maxQuantity: "1000000", maxPrice: "1000000", leverage: 10, openingRate: 0.01, reserveRate: 0.02,
};

describe("lockedLimitEstimate", () => {
  it("keeps a true 10x full-wallet quote within the exact reserve budget", () => {
    expect(lockedLimitEstimate(base)).toEqual({
      quantity: "7.692", orderValue: 769.2, margin: 76.92, openingFee: 7.692,
      reserve: 15.384, total: 99.996, remainder: 0.004,
    });
  });

  it.each(Array.from({length: 30}, (_, i) => i + 1))("never overdraws fixture account %i", (i) => {
    const rates = { openingRate: i % 3 ? 0.00045 : 0.000225, reserveRate: i % 3 ? 0.02 : 0.01 };
    const params = { ...base, ...rates, wallet: 20.000001 + 3.25 * i, percent: i % 2 ? 100 : 75, leverage: 1 + i };
    const result = lockedLimitEstimate(params);
    expect(result).not.toBeNull();
    const qty = Number(result!.quantity);
    const maxCost = (qty + 0.001) * 100 * (1 / params.leverage + rates.openingRate + rates.reserveRate);
    expect(result!.total).toBeLessThanOrEqual(params.wallet * params.percent / 100 + 0.000001);
    // Per-bucket whole-wallet-unit ceiling can advance the boundary by <3 micro-units.
    expect(maxCost + 0.000003).toBeGreaterThan(params.wallet * params.percent / 100);
    expect(qty * 100 / result!.margin).toBeLessThanOrEqual(params.leverage + 1e-8);
  });

  it("limits a manual risk-margin request and never spends beyond the wallet cap", () => {
    expect(lockedLimitEstimate({ ...base, desiredMargin: "10.000000" })?.margin).toBe(10);
    expect(lockedLimitEstimate({ ...base, desiredMargin: "1000" })?.quantity).toBe("7.692");
    expect(lockedLimitEstimate({ ...base, maxQuantity: "2.12345" })?.quantity).toBe("2.123");
  });

  it("rejects an invalid tick, unsafe wallet amount and unsupported precision", () => {
    expect(lockedLimitEstimate({ ...base, price: "100.001" })).toBeNull();
    expect(lockedLimitEstimate({ ...base, wallet: Number.MAX_SAFE_INTEGER })).toBeNull();
    expect(lockedLimitEstimate({ ...base, reserveRate: 0.0200000000001 })).toBeNull();
  });

  it("permits explicit zero discount-adjusted fees, without inferring them", () => {
    expect(lockedLimitEstimate({ ...base, openingRate: 0, reserveRate: 0 })?.quantity).toBe("10");
  });
});
