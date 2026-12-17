import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOrders } from "./useOrders";
import { listUnresolvedIntents } from "./orderIntent";

const mock = vi.hoisted(() => ({ submit: vi.fn(), owner: "alice", session: "alice" }));
vi.mock("./apiClient", async (load) => ({
  ...await load<typeof import("./apiClient")>(), submitOrder: mock.submit,
  getOrders: async () => ({ orders: [] }),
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
