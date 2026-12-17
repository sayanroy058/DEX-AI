import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { useOrders } from "@/lib/useOrders";
import { TradePanel } from "./TradePanel";

vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({
  connected: true, userId: "sizing-user", balancesByArea: { FUTURES: { available: 1000 } },
  balances: [{ asset: "BI2XUSD", available: 1000 }, { asset: "BI2X", available: 10 }],
}) }));
vi.mock("@/lib/useMarketMetadata", () => ({ useMarketMetadata: (symbol: string) => ({
  displaySymbol: symbol, symbol: symbol.replace("-PERP", "-BI2XUSD"),
  market: symbol.endsWith("-PERP") ? "FUTURES" : "SPOT", quoteCurrency: "BI2XUSD",
  takerFeePct: "0.1", makerFeePct: "0.15", lotSize: "0.001", tickSize: "0.25",
  maxLeverage: 10, maintenanceMarginRatePct: "0.5", minNotional: "1",
  maxPrice: "100000", maxQuantity: "10000", enabledOrderTypes: ["LIMIT", "MARKET"],
}) }));
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => null }));
vi.mock("@/lib/apiClient", async original => ({
  ...await original<typeof import("@/lib/apiClient")>(),
  getSpotFeeQuote: async () => ({ accountId: "sizing-user", makerRate: "0.0015", takerRate: "0.001" }),
  getSpotBuyQuote: async (_symbol: string, maxSpend: string) => ({
    accountId: "sizing-user", maxSpend, bestAsk: "100", maxPrice: "100.5", qty: "9.935",
    orderValue: "993.5", fee: "0.9935", reserved: "999.966452",
  }),
}));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const place = vi.fn().mockResolvedValue({ orderId: "fixture-id", status: "OPEN", filled: "0" });
function ticket(symbol = "BI2X-BI2XUSD", price = 100, side: "buy" | "sell" = "buy") {
  return <TooltipProvider><TradePanel symbol={symbol} price={price} initialSide={side}
    orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>;
}
const text = (name: string) => screen.getByRole("textbox", { name });
const enter = (name: string, value: string) => fireEvent.change(text(name), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("executable order sizing", () => {
  beforeEach(() => place.mockClear());

  it.each([0, 100])("sizes and submits at the typed limit even when the live quote is %s", async (price) => {
    render(ticket("BI2X-BI2XUSD", price));
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled());
    enter("Custom order size", "123.45");
    enter("Order price", "200.25");
    expect(screen.getByText("0.616 BI2X")).toBeInTheDocument();
    expect(screen.getByText("Order value").parentElement).toHaveTextContent("$123.35");
    expect(screen.getByText("Est. fee").parentElement).toHaveTextContent("$0.1850");
    click("Buy BI2X");
    await waitFor(() => expect(place).toHaveBeenCalledWith(expect.objectContaining({ price: "200.25", qty: "0.616", type: "LIMIT" })));
  });

  it("uses the entered limit for a Spot sell and refuses a blank or off-tick limit", async () => {
    render(ticket("BI2X-BI2XUSD", 100, "sell"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Sell BI2X" })).toBeEnabled());
    enter("Custom order size", "1.25");
    for (const price of ["", "200.01"]) {
      enter("Order price", price);
      click("Sell BI2X");
    }
    expect(place).not.toHaveBeenCalled();
    enter("Order price", "200");
    expect(screen.getByText("Order value").parentElement).toHaveTextContent("$250");
    expect(screen.getByText("Est. fee").parentElement).toHaveTextContent("$0.3750");
    click("Sell BI2X");
    await waitFor(() => expect(place).toHaveBeenCalledWith(expect.objectContaining({ price: "200.00", qty: "1.250000", side: "SELL" })));
  });

  it("keeps the same instrument draft but never carries a price or an exit into ETH", () => {
    const { rerender } = render(ticket("BTC-PERP", 100));
    enter("Order price", "200");
    enter("Custom order size", "20");
    expect(screen.getByText("1.000 BTC")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable stop loss" }));
    enter("Stop loss price", "111");
    rerender(ticket("BTC-PERP", 105));
    expect(text("Order price")).toHaveValue("200");
    expect(text("Custom order size")).toHaveValue("20");
    rerender(ticket("ETH-PERP", 105));
    expect(text("Order price")).toHaveValue("105.00");
    expect(screen.getByRole("checkbox", { name: "Enable stop loss" })).not.toBeChecked();
    rerender(ticket("BTC-PERP", 0));
    expect(text("Order price")).toHaveValue("");
  });

  it("retains the guarded fixed-quantity market buy estimate at 100% when explicitly chosen", async () => {
    render(ticket());
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    fireEvent.change(screen.getByRole("combobox", { name: "Spot market buy mode" }), { target: { value: "fixed" } });
    click("100%");
    await screen.findByText("9.935 BI2X");
    click("Buy BI2X");
    await waitFor(() => expect(place).toHaveBeenCalledWith(expect.objectContaining({
      type: "MARKET", slippageBps: 50, spotMaxPrice: "100.5", spotMaxSpend: "1000.000000",
    })));
    const qty = Number(place.mock.calls[0][0].qty);
    expect(qty * 100.5 * 1.0015).toBeLessThanOrEqual(1000);
    expect((qty + 0.001) * 100.5 * 1.0015).toBeGreaterThan(1000);
  });
});

it.each([
  ["buy", "Reduce Short", "Open Long 10x", "BUY"],
  ["sell", "Reduce Long", "Open Short 10x", "SELL"],
] as const)("labels the Futures %s reduce-only action by the position it reduces", (side, reduce, open, submittedSide) => {
  place.mockClear();
  render(ticket("BTC-PERP", 100, side));
  expect(screen.getByRole("button", { name: open })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Reduce only" }));
  expect(screen.queryByRole("button", { name: open })).not.toBeInTheDocument();
  enter("Custom order size", "25");
  click(reduce);
  expect(place).toHaveBeenCalledWith(expect.objectContaining({ market: "FUTURES", side: submittedSide, reduceOnly: true }));
});
