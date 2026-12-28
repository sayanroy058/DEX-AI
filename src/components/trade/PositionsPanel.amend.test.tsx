import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { PositionsPanel } from "./PositionsPanel";
import { useOrders } from "@/lib/useOrders";

const fixture = vi.hoisted(() => {
  const order = {
    id: "same-original-id", symbol: "BI2X-BI2XUSD", market: "SPOT", type: "LIMIT" as const,
    side: "SELL" as const, price: "12.48", qty: "3", filled: "1", status: "PARTIALLY_FILLED",
    amendVersion: "read-version", reduceOnly: false, hasProtection: false,
  };
  const calls: { path: string; body: Record<string, string> }[] = [];
  return { order, calls };
});

vi.mock("@/lib/useWallet", () => ({
  useWallet: () => ({ connected: true, userId: "owner" }),
  wallet: { get: () => ({ connected: true, userId: "owner" }), refreshBalances: async () => {} },
}));
vi.mock("@/lib/useFuturesTickers", () => ({ useFuturesTickers: () => ({}) }));
vi.mock("@/lib/useFundingHistory", () => ({ useFundingHistory: () => [] }));
vi.mock("@/lib/botsApi", () => ({ getMyBots: async () => ({ bots: [] }) }));
vi.mock("@/lib/wsClient", () => ({ wsClient: { subscribe: () => () => {}, onGap: () => () => {}, wantStreams() {} } }));

function View() {
  const orders = useOrders("owner");
  return <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><PositionsPanel account="owner" markets={[]} orders={orders} /></MemoryRouter>;
}

beforeEach(() => { fixture.calls.length = 0; });

it("edits price and remaining size directly from Order History without a cancellation or second row", async () => {
  // Keep networking fully in the fixture, exercise real frontend API routing.
  const previous = globalThis.fetch;
  let live = fixture.order;
  globalThis.fetch = vi.fn(async (url: string | URL | Request, opts?: RequestInit) => {
    const path = new URL(String(url), window.location.href).pathname;
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (path.endsWith("/trade/amend")) {
      fixture.calls.push({ path, body: JSON.parse(String(opts?.body)) });
      live = { ...fixture.order, price: "12.47", qty: "5", amendVersion: "next-version" };
      return json(live);
    }
    if (path.endsWith("/trade/cancel") || path.endsWith("/trade/order")) {
      fixture.calls.push({ path, body: {} });
      return json({});
    }
    if (path.endsWith("/trade/orders")) return json({ orders: [live] });
    if (path.endsWith("/trade/order-history")) return json({ orders: [{
      ...fixture.order, quantity: "3", avgFillPrice: "12.43", feePaid: "0.01", createdAt: "2026-01-01T00:00:00Z",
    }] });
    if (path.endsWith("/trade/positions")) return json({ futures: [], options: [] });
    if (path.endsWith("/trade/fills")) return json({ fills: [] });
    if (path.endsWith("/trade/pnl-history")) return json({ entries: [] });
    throw new Error("Unexpected fixture path: " + path);
  }) as typeof fetch;
  try {
    render(<View />);
    const tab = screen.getByRole("tab", { name: "Order History" });
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
    fireEvent.click(tab);
    const edit = await screen.findByTitle("Edit remaining size or limit price");
    fireEvent.click(edit);
    fireEvent.change(screen.getByRole("textbox", { name: "Limit price" }), { target: { value: "12.47" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Remaining order quantity" }), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save order edit" }));
    await waitFor(() => {
      expect(fixture.calls).toHaveLength(1);
      expect(fixture.calls[0]).toEqual({
        path: expect.stringMatching(/\/trade\/amend$/),
        body: {
          symbol: "BI2X-BI2XUSD", market: "SPOT", orderId: "same-original-id",
          version: "read-version", price: "12.47", remaining: "4",
        },
      });
      const table = screen.getByRole("table");
      const rows = within(table).getAllByRole("row");
      expect(rows).toHaveLength(2);
      expect(within(rows[1]).getByText("1/5")).toBeTruthy();
      expect(within(rows[1]).getByText("12.470")).toBeTruthy();
      expect(within(rows[1]).getByText("12.430")).toBeTruthy();
      expect(within(rows[1]).getByText("PARTIALLY_FILLED")).toBeTruthy();
      expect(screen.queryByText(/cancelled by user/i)).toBeNull();
    });
  } finally {
    globalThis.fetch = previous;
  }
});

it("shows Futures order direction as Long or Short only in Order History", async () => {
  const previous = globalThis.fetch;
  const specs = [
    { market: "FUTURES", side: "BUY", symbol: "BTC-BI2XUSD" },
    { market: "FUTURES", side: "SELL", symbol: "ETH-BI2XUSD" },
    { market: "SPOT", side: "BUY", symbol: "BI2X-BI2XUSD" },
    { market: "SPOT", side: "SELL", symbol: "SPOT-SELL-FIXTURE" },
  ] as const;
  const history = specs.map((order, i) => ({
    ...fixture.order, ...order, id: "history-" + i, quantity: "3", avgFillPrice: "12.43",
    feePaid: "0.01", createdAt: "2026-01-01T00:00:00Z",
  }));
  const original = JSON.stringify(history);
  globalThis.fetch = vi.fn(async (url: string | URL | Request, opts?: RequestInit) => {
    const path = new URL(String(url), window.location.href).pathname;
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
    if (opts?.method && opts.method !== "GET") {
      fixture.calls.push({ path, body: {} });
      throw new Error("Unexpected mutation");
    }
    if (path.endsWith("/trade/orders")) return json({ orders: [{ ...fixture.order, ...specs[0], id: "history-0" }] });
    if (path.endsWith("/trade/order-history")) return json({ orders: history });
    if (path.endsWith("/trade/positions")) return json({ futures: [], options: [] });
    if (path.endsWith("/trade/fills")) return json({ fills: [{
      ...specs[0], tradeId: "test-fill", orderId: "history-0", price: "12.43",
      quantity: "1", feePaid: "0.01", executedAt: "2026-01-01T00:00:00Z",
    }] });
    if (path.endsWith("/trade/pnl-history")) return json({ entries: [] });
    throw new Error("Unexpected fixture path: " + path);
  }) as typeof fetch;
  const activate = (name: string | RegExp) => {
    const tab = screen.getByRole("tab", { name });
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
    fireEvent.click(tab);
  };
  try {
    render(<View />);
    activate("Order History");
    await screen.findByText("BTC-BI2XUSD");
    expect(screen.getByRole("columnheader", { name: "Direction" })).toBeTruthy();
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(5);
    for (const [i, label] of ["Long", "Short", "BUY", "SELL"].entries()) {
      const row = rows[i + 1];
      expect(within(row).getByText(specs[i].symbol)).toBeTruthy();
      expect(within(row).getByText(label)).toHaveClass(specs[i].side === "BUY" ? "text-buy" : "text-sell");
    }
    activate(/Open Orders/);
    expect(await screen.findByText("BUY")).toBeTruthy();
    expect(screen.queryByText("Long")).toBeNull();
    activate("Trade History");
    expect(await screen.findByText("BUY")).toBeTruthy();
    expect(screen.queryByText("Long")).toBeNull();
    expect(JSON.stringify(history)).toBe(original);
    expect(fixture.calls).toHaveLength(0);
  } finally {
    globalThis.fetch = previous;
  }
});
