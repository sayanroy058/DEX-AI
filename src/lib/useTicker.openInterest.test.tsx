import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTicker } from "./useTicker";
import type { WSTicker } from "./wsClient";

const wire = vi.hoisted(() => ({
  get: vi.fn(),
  store: new Map<string, WSTicker>(),
  listeners: new Set<(store: Map<string, WSTicker>) => void>(),
}));
vi.mock("./apiClient", () => ({ getTicker: wire.get }));
vi.mock("./wsClient", () => ({
  wsClient: {
    getStatus: () => "open",
    getTickers: () => wire.store,
    subscribeTickers: (listener: (store: Map<string, WSTicker>) => void) => {
      wire.listeners.add(listener);
      listener(wire.store);
      return () => wire.listeners.delete(listener);
    },
  },
}));

function frame(symbol: string, value?: string): WSTicker {
  return { symbol, market: "FUTURES", bestBid: "0", bestAsk: "0", midPrice: "0",
    markPrice: "0", spread: "0", openInterestQuantity: value, receivedAt: Date.now() };
}

function send(symbol: string, value?: string) {
  wire.store.set(`${symbol}|FUTURES`, frame(symbol, value));
  wire.listeners.forEach(listener => listener(wire.store));
}

afterEach(() => {
  wire.get.mockReset();
  wire.store.clear();
  vi.useRealTimers();
});

it("uses REST for bootstrap, accepts live zero and clears unavailable values without crossing symbols", async () => {
  wire.get.mockResolvedValue(frame("INITIAL", "1.25000001"));
  const { result, rerender } = renderHook(({ symbol }) => useTicker(symbol, "FUTURES"), { initialProps: { symbol: "INITIAL" } });
  await act(async () => {});
  expect(result.current?.openInterestQuantity).toBe("1.25000001");
  act(() => send("INITIAL", "0"));
  expect(result.current?.openInterestQuantity).toBe("0");
  act(() => send("INITIAL", "4oops"));
  expect(result.current?.openInterestQuantity).toBeNull();
  act(() => send("INITIAL", "2"));
  wire.get.mockRejectedValue(new Error("offline"));
  rerender({ symbol: "OTHER" });
  expect(result.current).toBeNull();
  await act(async () => {});
  expect(result.current).toBeNull();
});

it("expires cached open interest if both feeds stop providing data", async () => {
  vi.useFakeTimers();
  wire.get.mockResolvedValueOnce(frame("STALE", "1")).mockRejectedValue(new Error("offline"));
  const { result } = renderHook(() => useTicker("STALE", "FUTURES"));
  await act(async () => {});
  expect(result.current?.openInterestQuantity).toBe("1");
  await act(async () => { await vi.advanceTimersByTimeAsync(20_001); });
  expect(result.current?.openInterestQuantity).toBeNull();
});
