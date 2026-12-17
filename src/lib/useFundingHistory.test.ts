import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { getFundingHistory, type FundingHistoryResponse } from "./apiClient";
import { wsClient, type WSEvent } from "./wsClient";
import { useFundingHistory } from "./useFundingHistory";

vi.mock("./apiClient", () => ({ getFundingHistory: vi.fn() }));
vi.mock("./wsClient", () => ({ wsClient: { subscribe: vi.fn(), onStatus: vi.fn() } }));

const payment = { symbol: "BTC", rate: "0.001", amount: "1", createdAt: "2026-01-01T00:00:00Z" };
const event = (accountId: string): WSEvent => ({
  type: "FUNDING", market: "FUTURES", symbol: "BTC", sequenceNumber: 1000000000000000,
  funding: { accountId, symbol: "BTC", rate: payment.rate, payment: "999" },
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(wsClient.subscribe).mockReturnValue(() => {});
  vi.mocked(wsClient.onStatus).mockReturnValue(() => {});
});

it("ignores other accounts and legacy redacted frames, and rereads authoritative rows for an own event", async () => {
  vi.mocked(getFundingHistory).mockResolvedValue({ accountId: "a", payments: [payment] });
  const { result } = renderHook(() => useFundingHistory("a"));
  await waitFor(() => expect(result.current).toEqual([payment]));
  const listen = vi.mocked(wsClient.subscribe).mock.calls[0][0];
  act(() => {
    listen(event("b"));
    listen(event(""));
    listen({ ...event("a"), funding: undefined });
  });
  expect(getFundingHistory).toHaveBeenCalledTimes(1);
  await act(async () => { listen(event("a")); });
  expect(getFundingHistory).toHaveBeenCalledTimes(2);
  expect(result.current).toEqual([payment]);
});

it("keeps accounts separate across switches and rejects a wrong REST owner", async () => {
  let resolveOld!: (res: FundingHistoryResponse) => void;
  vi.mocked(getFundingHistory)
    .mockResolvedValueOnce({ accountId: "a", payments: [payment] })
    .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ accountId: "a", payments: [payment] });
  const { result, rerender } = renderHook(({ account }) => useFundingHistory(account), { initialProps: { account: "a" } });
  await waitFor(() => expect(result.current).toEqual([payment]));
  act(() => { vi.mocked(wsClient.subscribe).mock.calls[0][0](event("a")); });
  const signal = vi.mocked(getFundingHistory).mock.calls[1][1]?.signal;
  rerender({ account: "b" });
  expect(result.current).toBeNull();
  expect(signal?.aborted).toBe(true);
  await act(async () => { resolveOld({ accountId: "a", payments: [payment] }); });
  expect(result.current).toBeNull();
  rerender({ account: "" });
  expect(result.current).toBeNull();
  expect(getFundingHistory).toHaveBeenCalledTimes(3);
});

it("supports the legacy cookie-scoped response and does not fetch without a session", async () => {
  vi.mocked(getFundingHistory).mockResolvedValue({ payments: [payment] });
  const { result, rerender } = renderHook(({ account }) => useFundingHistory(account), { initialProps: { account: "" } });
  expect(result.current).toBeNull();
  expect(getFundingHistory).not.toHaveBeenCalled();
  rerender({ account: "a" });
  await waitFor(() => expect(result.current).toEqual([payment]));
});
