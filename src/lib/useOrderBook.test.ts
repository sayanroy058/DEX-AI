import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getDepth, getTrades } from "./apiClient";
import { wsClient, type WSEvent, type WSStatus } from "./wsClient";
import { BOOK_POLL_MS, BOOK_STALE_MS, useOrderBook, useRecentTrades } from "./useOrderBook";

vi.mock("./apiClient", async (original) => ({ ...await original<typeof import("./apiClient")>(), getDepth: vi.fn(), getTrades: vi.fn() }));
vi.mock("./wsClient", () => ({
  wsClient: { subscribe: vi.fn(), wantStreams: vi.fn(), getStatus: vi.fn(), onStatus: vi.fn(), onGap: vi.fn() },
}));

const listeners = new Set<(evt: WSEvent) => void>();
const gapListeners = new Set<(key: string) => void>();
const statusListeners = new Set<(status: WSStatus) => void>();
let socketStatus: WSStatus;
const depth = (price: string, symbol = "BTC", market = "SPOT") => ({ symbol, market, bids: [{ price, size: "1", total: price }], asks: [] });
const step = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
const socket = (status: WSStatus) => {
  socketStatus = status;
  statusListeners.forEach((listener) => listener(status));
};
const frame = (symbol: string, market: string): WSEvent => ({ symbol, market, type: "ORDER_OPEN", sequenceNumber: 1 });
function emit(evt: WSEvent) {
  listeners.forEach((listen) => listen(evt));
}
function deferred<T>() {
  let resolve!: (data: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  socketStatus = "closed";
  vi.mocked(wsClient.getStatus).mockImplementation(() => socketStatus);
  vi.mocked(wsClient.onStatus).mockImplementation((listen) => {
    statusListeners.add(listen);
    listen(socketStatus);
    return () => { statusListeners.delete(listen); };
  });
  vi.mocked(wsClient.onGap).mockImplementation((listen) => {
    gapListeners.add(listen);
    return () => { gapListeners.delete(listen); };
  });
  vi.mocked(wsClient.subscribe).mockImplementation((listen) => {
    listeners.add(listen);
    return () => { listeners.delete(listen); };
  });
});
afterEach(() => {
  listeners.clear();
  gapListeners.clear();
  statusListeners.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("instrument-scoped market data", () => {
  it("clears old prices immediately and drops late old-market responses", async () => {
    const lateFutures = deferred<Awaited<ReturnType<typeof getDepth>>>();
    vi.mocked(getDepth)
      .mockResolvedValueOnce(depth("10", "BTC", "FUTURES"))
      .mockReturnValueOnce(lateFutures.promise)
      .mockResolvedValueOnce(depth("1"));
    const { result, rerender } = renderHook(({ market, symbol }) => useOrderBook(symbol, market), {
      initialProps: { symbol: "BTC", market: "FUTURES" },
    });
    await waitFor(() => expect(result.current.bids[0]?.price).toBe(10));
    vi.useFakeTimers();
    await act(async () => {
      emit(frame("BTC", "FUTURES"));
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(getDepth).toHaveBeenCalledTimes(2);
    const oldSignal = vi.mocked(getDepth).mock.calls[1][3]?.signal;
    rerender({ symbol: "BTC", market: "SPOT" });
    expect(result.current.bids).toEqual([]);
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { lateFutures.resolve(depth("20")); });
    expect(result.current.bids[0]?.price).toBe(1);
  });

  it("clears scheduled refreshes and starts only one request at a time", async () => {
    vi.useFakeTimers();
    const first = deferred<Awaited<ReturnType<typeof getDepth>>>();
    vi.mocked(getDepth).mockReturnValueOnce(first.promise).mockResolvedValue(depth("5", "ETH"));
    const { rerender } = renderHook(({ symbol }) => useOrderBook(symbol, "SPOT"), { initialProps: { symbol: "BTC" } });
    await act(async () => {
      emit(frame("BTC", "SPOT"));
      emit(frame("BTC", "SPOT"));
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(getDepth).toHaveBeenCalledTimes(1);
    await act(async () => { first.resolve(depth("20")); });
    // The coalesced BTC refresh is scheduled, but switching discards it.
    rerender({ symbol: "ETH" });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(vi.mocked(getDepth).mock.calls.map(([symbol]) => symbol)).toEqual(["BTC", "ETH"]);
  });

  it("refreshes every two seconds without a socket and never labels polling Live", async () => {
    vi.useFakeTimers();
    vi.mocked(getDepth).mockResolvedValueOnce(depth("12.26")).mockResolvedValue(depth("12.23"));
    const { result } = renderHook(() => useOrderBook("BTC", "SPOT"));
    expect(result.current.status).toBe("loading");
    await step(0);
    const first = result.current.updatedAt;
    expect(result.current.status).toBe("polling");
    expect(result.current.bids[0]?.price).toBe(12.26);
    await step(BOOK_POLL_MS - 1);
    expect(getDepth).toHaveBeenCalledTimes(1);
    await step(1);
    expect(getDepth).toHaveBeenCalledTimes(2);
    expect(result.current.updatedAt).toBe((first ?? 0) + BOOK_POLL_MS);
    expect(result.current.bids[0]?.price).toBe(12.23);
    expect(result.current.status).toBe("polling");
  });

  it("coalesces active events, then immediately resyncs a reported same-scope gap", async () => {
    vi.useFakeTimers();
    socketStatus = "open";
    const inFlight = deferred<Awaited<ReturnType<typeof getDepth>>>();
    vi.mocked(getDepth).mockResolvedValueOnce(depth("12.26")).mockReturnValueOnce(inFlight.promise).mockResolvedValue(depth("12.23"));
    const { result } = renderHook(() => useOrderBook("BTC", "SPOT"));
    await step(0);
    expect(result.current.status).toBe("live");
    act(() => {
      for (let i = 0; i < 10; i++) emit(frame("BTC", "SPOT"));
    });
    await step(500);
    expect(getDepth).toHaveBeenCalledTimes(2);
    act(() => {
      for (let i = 0; i < 10; i++) emit(frame("BTC", "SPOT"));
    });
    await step(2000);
    expect(getDepth).toHaveBeenCalledTimes(2);
    await act(async () => { inFlight.resolve(depth("12.25")); });
    await step(500);
    expect(getDepth).toHaveBeenCalledTimes(3);
    await step(500);
    act(() => gapListeners.forEach((listen) => listen("OTHER|SPOT")));
    expect(result.current.status).toBe("live");
    act(() => gapListeners.forEach((listen) => listen("BTC|SPOT")));
    expect(result.current.status).toBe("stale");
    await step(0);
    expect(getDepth).toHaveBeenCalledTimes(4);
    expect(result.current.status).toBe("live");
    act(() => socket("closed"));
    expect(result.current.status).toBe("polling");
  });

  it("labels last-known bids Stale after REST failure and honors Retry-After despite socket activity", async () => {
    vi.useFakeTimers();
    socketStatus = "open";
    vi.mocked(getDepth)
      .mockResolvedValueOnce(depth("12.26"))
      .mockRejectedValueOnce(new ApiError(429, "Too many requests", 7))
      .mockResolvedValue(depth("12.23"));
    const { result } = renderHook(() => useOrderBook("BTC", "SPOT"));
    await step(0);
    const lastChecked = result.current.updatedAt;
    await step(BOOK_POLL_MS);
    expect(result.current.status).toBe("stale");
    expect(result.current.bids[0]?.price).toBe(12.26);
    expect(result.current.updatedAt).toBe(lastChecked);
    act(() => { emit(frame("BTC", "SPOT")); socket("closed"); socket("open"); });
    await step(6999);
    expect(getDepth).toHaveBeenCalledTimes(2);
    await step(1);
    expect(getDepth).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe("live");
    expect(result.current.bids[0]?.price).toBe(12.23);
  });

  it("expires quotes during a slow response, rejects a scope leak, and times out hung fetches", async () => {
    vi.useFakeTimers();
    const timeoutObserved = vi.fn();
    vi.mocked(getDepth)
      .mockResolvedValueOnce(depth("12.26"))
      .mockImplementationOnce((_symbol, _market, _levels, opts) => new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => { timeoutObserved(); reject(new Error("timeout")); });
      }))
      .mockResolvedValueOnce(depth("12.00", "OTHER"))
      .mockResolvedValue(depth("12.23"));
    const { result } = renderHook(() => useOrderBook("BTC", "SPOT"));
    await step(BOOK_STALE_MS);
    expect(result.current.status).toBe("stale");
    expect(timeoutObserved).not.toHaveBeenCalled();
    await step(500);
    expect(timeoutObserved).toHaveBeenCalledTimes(1);
    await step(BOOK_POLL_MS);
    expect(result.current.bids[0]?.price).toBe(12.26);
    expect(result.current.status).toBe("stale");
    await step(2 * BOOK_POLL_MS);
    expect(result.current.bids[0]?.price).toBe(12.23);
  });

  it("pauses hidden tabs and cleans timers, listeners and outstanding requests up on unmount", async () => {
    vi.useFakeTimers();
    let visibility: DocumentVisibilityState = "hidden";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    const outstanding = deferred<Awaited<ReturnType<typeof getDepth>>>();
    vi.mocked(getDepth).mockResolvedValueOnce(depth("12.26")).mockReturnValueOnce(outstanding.promise);
    const { result, unmount } = renderHook(() => useOrderBook("BTC", "SPOT"));
    await step(BOOK_POLL_MS * 10);
    expect(getDepth).not.toHaveBeenCalled();
    const setVisibility = (status: DocumentVisibilityState) => {
      visibility = status;
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    setVisibility("visible");
    await step(0);
    expect(getDepth).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    await step(BOOK_POLL_MS * 10);
    expect(getDepth).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("stale");
    setVisibility("visible");
    await step(0);
    expect(getDepth).toHaveBeenCalledTimes(2);
    const signal = vi.mocked(getDepth).mock.calls[1][3]?.signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    expect([listeners.size, gapListeners.size, statusListeners.size]).toEqual([0, 0, 0]);
    await act(async () => outstanding.resolve(depth("13")));
    await step(BOOK_POLL_MS * 10);
    expect(getDepth).toHaveBeenCalledTimes(2);
  });

  it("drops previous recent trades on switch and keeps a stream fill during the current fetch", async () => {
    const pending = deferred<Awaited<ReturnType<typeof getTrades>>>();
    vi.mocked(getTrades)
      .mockResolvedValueOnce({ symbol: "BTC", market: "SPOT", trades: [{ id: "old", symbol: "BTC", market: "SPOT", price: "10", quantity: "1", side: "BUY", timestamp: 1 }] })
      .mockReturnValueOnce(pending.promise);
    const { result, rerender } = renderHook(({ symbol }) => useRecentTrades(symbol, "SPOT"), { initialProps: { symbol: "BTC" } });
    await waitFor(() => expect(result.current[0]?.id).toBe("old"));
    rerender({ symbol: "ETH" });
    expect(result.current).toEqual([]);
    act(() => {
      emit({ ...frame("ETH", "SPOT"), type: "TRADE", trade: {
        id: "next", symbol: "ETH", market: "SPOT", price: "5", quantity: "1", makerSide: "SELL", executedAt: "2026-01-01T00:00:00Z",
      } });
    });
    await act(async () => { pending.resolve({ symbol: "ETH", market: "SPOT", trades: [] }); });
    expect(result.current.map((trade) => trade.id)).toEqual(["next"]);
  });
});
