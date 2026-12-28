import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TradePanel } from "@/components/trade/TradePanel";
import type { useOrders } from "@/lib/useOrders";
import Index from "./Index";

const fixture = vi.hoisted(() => ({
  place: vi.fn(async (_order: unknown) => ({ orderId: "mock-order", status: "OPEN", filled: "0" })),
  getSpotFeeQuote: vi.fn(),
  getFuturesFeeQuote: vi.fn(),
  useSpotMetadata: false,
  mobile: false,
  livePrice: 100,
  withDepth: false,
  bookStatus: "live" as "live" | "polling" | "stale",
  markets: [
    { symbol: "BI2X-BI2XUSD", base: "BI2X", category: "spot", asset: "crypto", favorite: true, price: 100, change24h: 0 },
    { symbol: "BI2X-PERP", base: "BI2X", category: "perp", asset: "crypto", price: 100, change24h: 0 },
    { symbol: "BTC-PERP", base: "BTC", category: "perp", asset: "crypto", favorite: true, price: 100, change24h: 0 },
  ],
}));

vi.mock("@/lib/useOrders", () => ({ useOrders: () => ({ place: fixture.place, orders: [] }) }));
vi.mock("@/lib/account", () => ({ useAccount: () => "test-account" }));
// Route through the real fee hook, but never fetch actual fees in this suite.
vi.mock("@/lib/apiClient", async (load) => ({
  ...await load<typeof import("@/lib/apiClient")>(),
  getSpotFeeQuote: fixture.getSpotFeeQuote,
  getFuturesFeeQuote: fixture.getFuturesFeeQuote,
}));
vi.mock("@/lib/useWallet", () => ({
  useWallet: () => ({
    connected: true,
    userId: "test-account",
    balances: [{ asset: "BI2XUSD", available: 1000 }],
    balancesByArea: { FUTURES: { available: 1000 } },
  }),
}));
vi.mock("@/lib/useMarketMetadata", async () => {
  const { backendMarketFor } = await import("@/lib/backendMarkets");
  return {
    useMarketMetadata: (symbol: string) => {
      const displaySymbol = fixture.useSpotMetadata ? "BI2X-BI2XUSD" : symbol;
      const market = backendMarketFor(displaySymbol);
      return market && {
        ...market, displaySymbol, quoteCurrency: "BI2XUSD", takerFeePct: "0", enabledOrderTypes: ["LIMIT", "MARKET"],
        lotSize: "0.001", tickSize: "0.01", minNotional: "1", maxPrice: "100000",
        maxQuantity: "100000", maxLeverage: 10, maintenanceMarginRatePct: "0.5",
      };
    },
  };
});
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => null }));
vi.mock("@/lib/useMarkets", () => ({
  useMarket: (symbol: string) => fixture.markets.find((m) => m.symbol === symbol),
  useMarkets: () => fixture.markets,
}));
vi.mock("@/lib/useLivePrice", () => ({ useLivePrice: () => fixture.livePrice }));
vi.mock("@/lib/useOrderBook", () => ({
  useOrderBook: (_symbol: string, market: string) => ({
    bids: fixture.withDepth ? [{ price: market === "SPOT" ? 8.27 : 8.29, size: 2, total: 2 }] : [],
    asks: fixture.withDepth ? [{ price: market === "SPOT" ? 8.31 : 8.30, size: 3, total: 3 }] : [],
    status: fixture.bookStatus,
    updatedAt: Date.UTC(2026, 11, 18, 9, 1),
  }),
  useRecentTrades: () => [],
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => fixture.mobile }));
vi.mock("@/components/AppShell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/components/trade/MarketHeader", () => ({ MarketHeader: ({ symbol, onToggleCalculator }: { symbol: string; onToggleCalculator: () => void }) => <><div data-testid="active-market">{symbol}</div><button onClick={onToggleCalculator}>Calculator</button></> }));
vi.mock("@/components/trade/TradingChart", () => ({ TradingChart: () => null }));
vi.mock("@/components/trade/PositionsPanel", () => ({ PositionsPanel: () => null }));
vi.mock("@/components/trade/UnresolvedOrdersBanner", () => ({ UnresolvedOrdersBanner: () => null }));
vi.mock("react-resizable-panels", () => ({
  Panel: ({ children }: { children: React.ReactNode }) => children,
  PanelGroup: ({ children }: { children: React.ReactNode }) => children,
  PanelResizeHandle: () => null,
}));

function renderPage(url = "/trade") {
  return render(<MemoryRouter initialEntries={[url]}><TooltipProvider><Index /></TooltipProvider></MemoryRouter>);
}

async function submit(label: string, market: "SPOT" | "FUTURES", symbol = "BI2X-BI2XUSD") {
  fixture.place.mockClear();
  const button = screen.getByRole("button", { name: label });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => {
    expect(fixture.place).toHaveBeenCalledTimes(1);
    expect(fixture.place).toHaveBeenCalledWith(expect.objectContaining({ market, symbol }));
  });
}

function clickTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}

describe("trade ticket instrument routing", () => {
  beforeEach(() => {
    fixture.place.mockClear();
    fixture.getSpotFeeQuote.mockReset().mockResolvedValue({
      accountId: "test-account", makerRate: "0.001", takerRate: "0.002",
    });
    fixture.getFuturesFeeQuote.mockReset().mockImplementation(async (symbol: string) => ({
      accountId: "test-account", symbol, makerRate: "0", takerRate: "0",
      liquidationRate: "0.02", maintenanceMarginRate: "0.005", isolatedTriggerPolicy: "maintenance-only",
    }));
    fixture.useSpotMetadata = false;
    fixture.mobile = false;
    fixture.livePrice = 100;
    fixture.withDepth = false;
    fixture.bookStatus = "live";
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  it.each([
    ["/trade", "Spot", "8.310", "8.31", "8.270", "8.27"],
    ["/trade?mode=futures", "Futures", "8.300", "8.30", "8.290", "8.29"],
  ])("fills only the Limit Price from ask and bid rows on %s", async (url, mode, askLabel, ask, bidLabel, bid) => {
    fixture.withDepth = true;
    const page = () => <MemoryRouter initialEntries={[url]}><TooltipProvider><Index /></TooltipProvider></MemoryRouter>;
    const { rerender } = render(page());
    if (mode === "Spot") await waitFor(() => expect(fixture.getSpotFeeQuote).toHaveBeenCalled());
    else await waitFor(() => expect(screen.getByRole("button", { name: "Open Long 10x" })).toBeEnabled());
    const price = screen.getByRole("textbox", { name: "Order price" });
    const amount = screen.getByRole("textbox", { name: "Custom order size" });
    fireEvent.change(amount, { target: { value: "35.25" } });
    fireEvent.click(screen.getByRole("button", { name: `Use ask price ${askLabel}` }));
    expect(price).toHaveValue(ask);
    fireEvent.click(screen.getByRole("button", { name: `Use bid price ${bidLabel}` }));
    expect(price).toHaveValue(bid);
    fixture.livePrice = 120;
    rerender(page());
    expect(price).toHaveValue(bid);
    expect(amount).toHaveValue("35.25");
    expect(screen.getByRole("tab", { name: mode })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Limit" })).toHaveAttribute("aria-selected", "true");
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("does not select an order book price in Market mode or carry the draft to another instrument", () => {
    fixture.withDepth = true;
    renderPage("/trade?mode=futures");
    fireEvent.click(screen.getByRole("button", { name: "Use ask price 8.300" }));
    clickTab("Market");
    expect(screen.queryByRole("button", { name: "Use bid price 8.290" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("8.290"));
    expect(screen.queryByRole("textbox", { name: "Order price" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Market" })).toHaveAttribute("aria-selected", "true");
    clickTab("Limit");
    expect(screen.getByRole("textbox", { name: "Order price" })).toHaveValue("8.30");
    clickTab("Spot");
    expect(screen.getByRole("textbox", { name: "Order price" })).toHaveValue("100.00");
    clickTab("Futures");
    expect(screen.getByRole("textbox", { name: "Order price" })).toHaveValue("100.00");
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("labels stale book data without presenting the market reference as an executable bid", async () => {
    fixture.bookStatus = "stale";
    renderPage();
    expect(screen.getByText("Stale")).toHaveAttribute("title", expect.stringMatching(/Last checked/));
    expect(screen.queryByText("Live")).not.toBeInTheDocument();
    expect(screen.getByText("Reference").parentElement).toHaveAttribute("title", expect.stringMatching(/not an execution quote/));
    await waitFor(() => expect(fixture.getSpotFeeQuote).toHaveBeenCalled());
  });

  function expectActiveMarket(symbol: string, mode: "Spot" | "Futures") {
    expect(screen.getByRole("tab", { name: mode })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("active-market")).toHaveTextContent(symbol);
    expect(screen.getByRole("button", { name: symbol })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: mode === "Spot" ? "Spot" : "Future" })).toHaveAttribute("aria-pressed", "true");
  }

  it("switches the active instrument, panel and market filter immediately from either left mode button", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Future" }));
    expectActiveMarket("BI2X-PERP", "Futures");
    expect(screen.queryByRole("button", { name: "BI2X-BI2XUSD" })).not.toBeInTheDocument();
    expect(fixture.place).not.toHaveBeenCalled();
    await submit("Open Long 10x", "FUTURES");
    fixture.place.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Spot" }));
    expectActiveMarket("BI2X-BI2XUSD", "Spot");
    expect(screen.queryByRole("button", { name: "BI2X-PERP" })).not.toBeInTheDocument();
    expect(fixture.place).not.toHaveBeenCalled();
    await submit("Buy BI2X", "SPOT");
  });

  it("syncs the left mode filter and selected row from either right ticket tab", async () => {
    renderPage();
    clickTab("Futures");
    expectActiveMarket("BI2X-PERP", "Futures");
    expect(screen.getByRole("button", { name: "BTC-PERP" })).toBeInTheDocument();
    expect(fixture.place).not.toHaveBeenCalled();
    await submit("Open Long 10x", "FUTURES");
    fixture.place.mockClear();
    clickTab("Spot");
    expectActiveMarket("BI2X-BI2XUSD", "Spot");
    expect(screen.queryByRole("button", { name: "BTC-PERP" })).not.toBeInTheDocument();
    expect(fixture.place).not.toHaveBeenCalled();
    await submit("Buy BI2X", "SPOT");
  });

  it("keeps the unavailable BTC Spot ticket tab disabled; a left Spot filter selects a registered Spot market", () => {
    renderPage("/trade?symbol=BTC-PERP");
    expectActiveMarket("BTC-PERP", "Futures");
    expect(screen.getByRole("tab", { name: "Spot" })).toBeDisabled();
    clickTab("Spot");
    expectActiveMarket("BTC-PERP", "Futures");
    fireEvent.click(screen.getByRole("button", { name: "Spot" }));
    expectActiveMarket("BI2X-BI2XUSD", "Spot");
    expect(screen.getByRole("tab", { name: "Spot" })).toBeEnabled();
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("shares the synchronized mode across mobile Markets and Trade screens", () => {
    fixture.mobile = true;
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Markets" }));
    fireEvent.click(screen.getByRole("button", { name: "Future" }));
    expect(screen.getByRole("button", { name: "BI2X-PERP" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("active-market")).toHaveTextContent("BI2X-PERP");
    fireEvent.click(screen.getByRole("button", { name: "Trade" }));
    expect(screen.getByRole("tab", { name: "Futures" })).toHaveAttribute("aria-selected", "true");
    clickTab("Spot");
    expect(screen.getByTestId("active-market")).toHaveTextContent("BI2X-BI2XUSD");
    fireEvent.click(screen.getByRole("button", { name: "Markets" }));
    expect(screen.getByRole("button", { name: "BI2X-BI2XUSD" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "Spot" })).toHaveAttribute("aria-pressed", "true");
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("selects each instrument correctly from the mixed Favorites list", async () => {
    renderPage();
    fireEvent.click(screen.getByTitle("Favorites"));
    fireEvent.click(screen.getByRole("button", { name: "BTC-PERP" }));
    expect(screen.getByRole("tab", { name: "Spot" })).toBeDisabled();
    await submit("Open Long 10x", "FUTURES", "BTC-BI2XUSD");
    fireEvent.click(screen.getByRole("button", { name: "BI2X-BI2XUSD" }));
    await submit("Buy BI2X", "SPOT");
  });

  it.each([
    ["/trade?symbol=BI2X-BI2XUSD&mode=futures", "Buy BI2X", "SPOT"],
    ["/trade?symbol=BI2X-PERP&mode=spot", "Open Long 10x", "FUTURES"],
    ["/trade?mode=futures", "Open Long 10x", "FUTURES"],
  ] as const)("allows only the registered instrument market for %s", async (url, label, market) => {
    renderPage(url);
    expectActiveMarket(market === "SPOT" ? "BI2X-BI2XUSD" : "BI2X-PERP", market === "SPOT" ? "Spot" : "Futures");
    await submit(label, market);
  });

  it("shows the existing 1x calculator trigger as zero instead of a no-risk claim", () => {
    renderPage("/trade?mode=futures");
    fireEvent.click(screen.getByRole("button", { name: "Calculator" }));
    const leverageLabel = screen.getAllByText("Leverage").find(el => el.tagName === "DIV" && el.parentElement?.querySelector("input"));
    const input = leverageLabel?.parentElement?.querySelector("input");
    expect(input).toBeTruthy();
    fireEvent.change(input!, { target: { value: "1" } });
    expect(screen.getByText("Liquidation Price").parentElement?.textContent).toBe("Liquidation Price0");
    expect(screen.queryByText(/No risk at 1x/i)).not.toBeInTheDocument();
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("keeps the Spot Buy button disabled when fee data is unavailable", async () => {
    fixture.getSpotFeeQuote.mockRejectedValue(new Error("fixture: fees unavailable"));
    renderPage();
    await waitFor(() => expect(fixture.getSpotFeeQuote).toHaveBeenCalled());
    const button = screen.getByRole("button", { name: "Buy BI2X" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("does not submit an unknown instrument", () => {
    renderPage("/trade?symbol=UNKNOWN-PERP&mode=futures");
    fireEvent.click(screen.getByRole("button", { name: "Open Long 10x" }));
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("does not submit when the ticket and instrument disagree", () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" mode="futures" price={100}
      orders={{ place: fixture.place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Open Long 10x" }));
    expect(fixture.place).not.toHaveBeenCalled();
  });

  it("does not submit while the previous market's metadata is still exposed", () => {
    fixture.useSpotMetadata = true;
    renderPage("/trade?symbol=BI2X-PERP");
    fireEvent.click(screen.getByRole("button", { name: "Open Long 10x" }));
    expect(fixture.place).not.toHaveBeenCalled();
  });
});
