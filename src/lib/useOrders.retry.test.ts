import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./apiClient";
import { useOrders, type OpenOrder } from "./useOrders";
import { canEditOrder, remainingQuantity, replacementFields } from "./orderEdit";
import { listUnresolvedIntents } from "./orderIntent";

const mock = vi.hoisted(() => ({ submit: vi.fn(), cancel: vi.fn(), orders: vi.fn(), owner: "alice", session: "alice" }));
vi.mock("./apiClient", async (load) => ({
  ...await load<typeof import("./apiClient")>(), submitOrder: mock.submit,
  getOrders: mock.orders, cancelOrder: mock.cancel,
  getMarkets: async () => [{
    symbol: "BTC-BI2XUSD", market: "FUTURES", tickSize: "0.25", lotSize: "0.001",
    enabledOrderTypes: ["LIMIT", "STOP", "POST_ONLY"], maxPrice: "10000", minNotional: "1", maxQuantity: "100",
  }],
}));
vi.mock("./useWallet", () => ({ wallet: {
  refreshBalances: async () => {}, get: () => ({ connected: true, userId: mock.owner }),
} }));
vi.mock("./authApi", () => ({ me: async () => ({ user: { id: mock.session } }) }));
vi.mock("./usePollingResource", () => ({ usePollingResource: () => ({ triggerRefetch() {}, refetchNow() {} }) }));
vi.mock("./wsClient", () => ({ wsClient: { subscribe() {}, onGap() {}, wantStreams() {} } }));

const request = { account: "", type: "LIMIT", symbol: "BI2X-BI2XUSD", side: "BUY", market: "SPOT",
  price: "10", qty: "2", clientOrderId: "form-value" } as const;
const success = { status: "FILLED", orderId: "engine-order", filled: "2", trades: 1 };

beforeEach(() => {
  localStorage.clear();
  mock.owner = mock.session = "alice";
  mock.submit.mockReset().mockRejectedValueOnce(new Error("lost response")).mockResolvedValue(success);
  vi.stubGlobal("navigator", { locks: { request: (_key: string, ...args: any[]) => args[args.length - 1]({}) } });
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe("authenticated order recovery", () => {
  it("binds form placeholders to the signed-in account and retries exactly the original ID", async () => {
    const first = renderHook(() => useOrders("alice"));
    await act(async () => { await expect(first.result.current.place(request)).rejects.toThrow("lost response"); });
    const [intent] = listUnresolvedIntents();
    expect(intent.fingerprint).toMatchObject({ account: "alice", qty: "2" });
    expect(intent.id).not.toBe("form-value");
    first.unmount();
    const { result } = renderHook(() => useOrders("alice"));
    await act(async () => { await result.current.retryUnresolved(intent); });
    expect(mock.submit.mock.calls[0][0]).toEqual(mock.submit.mock.calls[1][0]);
    expect(mock.submit.mock.calls[1][0]).toMatchObject({ account: "alice", clientOrderId: intent.id });
    expect(listUnresolvedIntents()).toHaveLength(0);
    await expect(result.current.retryUnresolved(intent)).rejects.toThrow(/resolved/);
    expect(mock.submit).toHaveBeenCalledTimes(2);
  });

  it("preserves the same exact Spot budget and ID through a lost reply and rollback", async () => {
    mock.submit.mockReset().mockRejectedValueOnce(new Error("lost response"))
      .mockRejectedValueOnce(new ApiError(503, "Spot budget unavailable", undefined, "spot_budget_unavailable"))
      .mockResolvedValue(success);
    const { result } = renderHook(() => useOrders("alice"));
    const budget = { ...request, type: "MARKET", price: undefined, qty: "0", spotQuoteBudget: "1299.424366" } as const;
    await act(async () => { await expect(result.current.place(budget)).rejects.toThrow("lost response"); });
    const [pending] = listUnresolvedIntents();
    await act(async () => { await expect(result.current.retryUnresolved(pending)).rejects.toThrow("Spot budget unavailable"); });
    expect(listUnresolvedIntents()[0].id).toBe(pending.id);
    await act(async () => { await result.current.retryUnresolved(pending); });
    expect(mock.submit.mock.calls).toHaveLength(3);
    expect(mock.submit.mock.calls[2][0]).toEqual(mock.submit.mock.calls[0][0]);
    expect(mock.submit.mock.calls[1][0]).toEqual(mock.submit.mock.calls[0][0]);
    expect(mock.submit.mock.calls[0][0]).toMatchObject({ account: "alice", clientOrderId: pending.id, qty: "0", spotQuoteBudget: "1299.424366" });
    expect(listUnresolvedIntents()).toHaveLength(0);
  });

  it("refuses a different session, a different owner or a replaced queued ID", async () => {
    const { result } = renderHook(() => useOrders("alice"));
    await act(async () => { await expect(result.current.place(request)).rejects.toThrow("lost response"); });
    const [intent] = listUnresolvedIntents();
    mock.session = "bob";
    await expect(result.current.retryUnresolved(intent)).rejects.toThrow(/account changed/);
    mock.session = "alice";
    mock.owner = "bob";
    await expect(result.current.retryUnresolved(intent)).rejects.toThrow(/original wallet/);
    mock.owner = "alice";
    await expect(result.current.retryUnresolved({ ...intent, id: "wrong-id" })).rejects.toThrow(/changed/);
    expect(mock.submit).toHaveBeenCalledTimes(1);
    expect(listUnresolvedIntents()[0].id).toBe(intent.id);
  });
});

const source: OpenOrder = {
  id: "original", side: "SELL", type: "LIMIT", price: "100", symbol: "BTC-BI2XUSD",
  market: "FUTURES", filled: "1.125", qty: "3.25", status: "PARTIALLY_FILLED",
  leverage: 7, marginMode: "CROSS", reduceOnly: true, hasProtection: false,
};
const edit = { price: "100.25", qty: "2.125" };

describe("edit the confirmed remaining order", () => {
  beforeEach(() => {
    mock.orders.mockReset().mockResolvedValue({ orders: [source] });
    mock.cancel.mockReset().mockResolvedValue({ orderId: source.id, status: "CANCELLED", filled: source.filled });
  });

  it("preserves fractional remainder, type and risk terms after a lost replacement response", async () => {
    expect(remainingQuantity(source)).toBe("2.125");
    expect(remainingQuantity({ qty: "0.3", filled: "0.2" })).toBe("0.1");
    const { result } = renderHook(() => useOrders("alice"));
    await act(async () => { await expect(result.current.modify(source, edit)).rejects.toThrow("lost response"); });
    expect(mock.submit.mock.calls[0][0]).toMatchObject({
      type: "LIMIT", reduceOnly: true, marginMode: "CROSS", leverage: 7, qty: "2.125", price: "100.25",
    });
    const [intent] = listUnresolvedIntents();
    await act(async () => { await result.current.retryUnresolved(intent); });
    expect(mock.cancel).toHaveBeenCalledTimes(1);
    expect(mock.submit.mock.calls[1][0]).toEqual(mock.submit.mock.calls[0][0]);
    expect(listUnresolvedIntents()).toHaveLength(0);
  });

  it("refuses incomplete or protected terms, empty, too large and off-tick edits before cancelling", async () => {
    const { result } = renderHook(() => useOrders("alice"));
    expect(canEditOrder({ ...source, groupId: "protection" })).toBe(false);
    expect(canEditOrder({ ...source, hasProtection: true })).toBe(false);
    expect(canEditOrder({ ...source, leverage: undefined })).toBe(false);
    expect(canEditOrder({ ...source, type: undefined })).toBe(false);
    for (const invalid of [{ ...edit, qty: "3.25" }, { ...edit, price: "" }, { ...edit, price: "99.01" }]) {
      await expect(result.current.modify(source, invalid)).rejects.toThrow();
    }
    expect(mock.cancel).not.toHaveBeenCalled();
    expect(mock.submit).not.toHaveBeenCalled();
  });

  it("keeps a post-only order passive, and keeps the trigger on a standalone stop-limit", () => {
    expect(replacementFields({ ...source, type: "POST_ONLY" }, edit).type).toBe("POST_ONLY");
    expect(replacementFields({ ...source, type: "STOP", stopPrice: "102" }, edit))
      .toMatchObject({ type: "STOP", stopPrice: "102", price: "100.25" });
  });

  it("stops before cancellation on stale terms and never sends a replacement after a racing fill", async () => {
    const { result } = renderHook(() => useOrders("alice"));
    mock.orders.mockResolvedValueOnce({ orders: [{ ...source, filled: "2" }] });
    await expect(result.current.modify(source, edit)).rejects.toThrow(/order changed/);
    expect(mock.cancel).not.toHaveBeenCalled();
    mock.cancel.mockResolvedValueOnce({ orderId: source.id, status: "CANCELLED", filled: "2" });
    await act(async () => { await expect(result.current.modify(source, edit)).rejects.toThrow(/no replacement/); });
    expect(mock.cancel).toHaveBeenCalledTimes(1);
    expect(mock.submit).not.toHaveBeenCalled();
    expect(listUnresolvedIntents()).toHaveLength(0);
  });
});
