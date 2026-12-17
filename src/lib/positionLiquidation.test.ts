import { describe, expect, it } from "vitest";
import { isolatedLiquidationPrice } from "./positionLiquidation";

describe("position liquidation threshold", () => {
  it("never labels a cross or unknown margin position with an isolated price", () => {
    expect(isolatedLiquidationPrice("CROSS", "long", 100, 10, 1, 1)).toBeNull();
    expect(isolatedLiquidationPrice(undefined, "short", 100, 10, 1, 1)).toBeNull();
  });
  it("uses observed collateral and the actual maintenance rate for both sides", () => {
    expect(isolatedLiquidationPrice("ISOLATED", "long", 100, 40, 2, 1)).toBeCloseTo(80 / 0.99);
    expect(isolatedLiquidationPrice("ISOLATED", "short", 100, 40, 2, 1)).toBeCloseTo(120 / 1.01);
  });
  it("does not guess a missing rate or display an impossible nonpositive price", () => {
    expect(isolatedLiquidationPrice("ISOLATED", "long", 100, 10, 1)).toBeNull();
    expect(isolatedLiquidationPrice("ISOLATED", "long", 100, 100, 1, 1)).toBeNull();
  });
});
