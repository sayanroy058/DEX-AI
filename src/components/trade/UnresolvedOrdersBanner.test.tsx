// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnresolvedOrdersBanner } from "./UnresolvedOrdersBanner";
import type { UnresolvedIntent } from "@/lib/orderIntent";
import type { ComponentProps } from "react";

type Orders = ComponentProps<typeof UnresolvedOrdersBanner>["orders"];
const model = (unresolved: UnresolvedIntent[], unresolvedError: string | null = null): Orders => ({
  unresolved, unresolvedError, retryUnresolved: vi.fn(), dismissUnresolved: vi.fn(),
} as unknown as Orders);
const intent = (state: UnresolvedIntent["state"] = "inflight", age = 0): UnresolvedIntent => ({
  key: "order", id: "client-id", kind: "place", state, at: Date.now() - age,
});
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("order reconciliation banner", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });
  it("stays silent throughout a quick fill", () => {
    const { rerender } = render(<UnresolvedOrdersBanner orders={model([intent()])} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Retry")).toBeNull();
    advance(800);
    rerender(<UnresolvedOrdersBanner orders={model([])} />);
    advance(5000);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("shows recovery after five seconds total without restarting on ambiguity", () => {
    const order = intent();
    const { rerender } = render(<UnresolvedOrdersBanner orders={model([order])} />);
    advance(2000);
    rerender(<UnresolvedOrdersBanner orders={model([{ ...order, state: "ambiguous" }])} />);
    advance(2999);
    expect(screen.queryByText("Retry")).toBeNull();
    advance(1);
    expect(screen.getByText("1 order needs checking. New orders are blocked until resolved.")).toBeTruthy();
    expect(screen.getByText("Retry")).toBeTruthy();
  });
  it("does not delay a conflict, an old record, or a storage error", () => {
    const { rerender } = render(<UnresolvedOrdersBanner orders={model([intent("conflict")])} />);
    expect(screen.getByText("Conflicts with a stored order")).toBeTruthy();
    rerender(<UnresolvedOrdersBanner orders={model([intent("inflight", 5000)])} />);
    expect(screen.getByText("Retry")).toBeTruthy();
    rerender(<UnresolvedOrdersBanner orders={model([intent()], "Storage is unavailable.")} />);
    expect(screen.getByRole("alert").textContent).toContain("Storage is unavailable.");
  });
});
