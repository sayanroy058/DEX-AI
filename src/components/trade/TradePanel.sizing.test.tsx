import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { useOrders } from "@/lib/useOrders";
import { TradePanel } from "./TradePanel";

const futures = vi.hoisted(() => ({ account: "sizing-user", available: 1000, quote: vi.fn() }));
vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({
  connected: true, userId: futures.account, balancesByArea: { FUTURES: { available: futures.available } },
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
  getFuturesFeeQuote: futures.quote,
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

const quoteFor = (symbol: string, opts: Record<string, unknown> = {}) => ({
  symbol, accountId: futures.account, makerRate: "0.00015", takerRate: "0.00045",
  liquidationRate: "0.02", maintenanceMarginRate: "0.005", isolatedTriggerPolicy: "maintenance-only",
  ...opts,
});
beforeEach(() => {
  place.mockClear();
  futures.account = "sizing-user";
  futures.available = 1000;
  futures.quote.mockReset().mockImplementation(async (symbol: string) => quoteFor(symbol));
});

describe("executable order sizing", () => {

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

  it("keeps the same instrument draft but never carries a price or an exit into ETH", async () => {
    const { rerender } = render(ticket("BTC-PERP", 100));
    await waitFor(() => expect(screen.getByRole("button", { name: "Open Long 10x" })).toBeEnabled());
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

  it("uses the session's 0.045% normal fee in the full Futures budget and keeps the live trigger maintenance-only", async () => {
    futures.available = 100;
    render(ticket("BI2X-PERP"));
    const open = screen.getByRole("button", { name: "Open Long 10x" });
    await waitFor(() => expect(open).toBeEnabled());
    click("100%");
    expect(screen.getByText("9.955 BI2X")).toBeInTheDocument();
    expect(screen.getByText("Order value").parentElement).toHaveTextContent("$995.5");
    expect(screen.getByText("Est. opening fee").parentElement).toHaveTextContent("$0.4480");
    expect(screen.getByText("Liq. fee rate (forced close)").parentElement).toHaveTextContent("2%");
    expect(screen.getByText("$90.452")).toBeInTheDocument();
    click("Open Long 10x");
    await waitFor(() => expect(place).toHaveBeenCalledWith(expect.objectContaining({ qty: "9.955", side: "BUY", price: "100.00" })));
    const qty = Number(place.mock.calls[0][0].qty);
    expect(qty * 100 * (1 / 10 + 0.00045)).toBeLessThanOrEqual(100);
    expect((qty + 0.001) * 100 * (1 / 10 + 0.00045)).toBeGreaterThan(100);
  });

  it("shows the already-discounted liquidation rate and does not apply it again", async () => {
    futures.quote.mockImplementation(async (symbol: string) => quoteFor(symbol, {
      makerRate: "0.000075", takerRate: "0.000225", liquidationRate: "0.01",
    }));
    render(ticket("BI2X-PERP"));
    const row = await screen.findByText("Liq. fee rate (forced close)");
    expect(row.parentElement).toHaveTextContent("1%");
    expect(screen.getByText("$90.452")).toBeInTheDocument();
  });

  it("can render a fee-aware trigger only when the engine policy explicitly says so", async () => {
    futures.quote.mockImplementation(async (symbol: string) => quoteFor(symbol, { isolatedTriggerPolicy: "fee-aware" }));
    render(ticket("BI2X-PERP"));
    await screen.findByText("$92.308");
    expect(screen.queryByText("$90.452")).not.toBeInTheDocument();
  });

  it("does not reuse another account's ranges after an account switch and keeps reducing available", async () => {
    const { rerender } = render(ticket("BI2X-PERP"));
    await screen.findByText("Liq. fee rate (forced close)");
    const oldAccount = futures.account;
    futures.account = "different-wallet";
    futures.quote.mockImplementation(async (symbol: string) => quoteFor(symbol, { accountId: oldAccount }));
    rerender(ticket("BI2X-PERP"));
    await waitFor(() => expect(futures.quote).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Liq. fee rate (forced close)")).not.toBeInTheDocument();
    expect(screen.getByText("Est. opening fee").parentElement).toHaveTextContent("Unavailable");
    expect(screen.getByRole("button", { name: "Open Long 10x" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Reduce only" }));
    expect(screen.getByRole("button", { name: "Reduce Short" })).toBeEnabled();
  });

  it("does not submit stale economics when the opening fees change at submit time", async () => {
    futures.quote.mockImplementationOnce(async (symbol: string) => quoteFor(symbol));
    futures.quote.mockImplementation(async (symbol: string) => quoteFor(symbol, { takerRate: "0.000225" }));
    render(ticket("BI2X-PERP"));
    const open = screen.getByRole("button", { name: "Open Long 10x" });
    await waitFor(() => expect(open).toBeEnabled());
    click("Open Long 10x");
    await waitFor(() => expect(futures.quote).toHaveBeenCalledTimes(2));
    expect(place).not.toHaveBeenCalled();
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
