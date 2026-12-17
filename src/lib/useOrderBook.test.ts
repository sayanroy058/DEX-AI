import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDepth, getTrades } from "./apiClient";
import { wsClient, type WSEvent } from "./wsClient";
import { useOrderBook, useRecentTrades } from "./useOrderBook";

vi.mock("./apiClient", () => ({ getDepth: vi.fn(), getTrades: vi.fn() }));
vi.mock("./wsClient", () => ({ wsClient: { subscribe: vi.fn(), wantStreams: vi.fn() } }));

const listeners = new Set<(evt: WSEvent) => void>();
const depth = (price: string) => ({ symbol: "BTC", market: "SPOT", bids: [{ price, size: "1", total: price }], asks: [] });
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
  vi.mocked(wsClient.subscribe).mockImplementation((listen) => {
    listeners.add(listen);
    return () => { listeners.delete(listen); };
  });
});
afterEach(() => {
  listeners.clear();
  vi.useRealTimers();
});

describe("instrument-scoped market data", () => {
  it("clears old prices immediately and drops late old-market responses", async () => {
    const lateFutures = deferred<Awaited<ReturnType<typeof getDepth>>>();
    vi.mocked(getDepth)
      .mockResolvedValueOnce(depth("10"))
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
    vi.mocked(getDepth).mockReturnValueOnce(first.promise).mockResolvedValue(depth("5"));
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
