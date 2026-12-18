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
