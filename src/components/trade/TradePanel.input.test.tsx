import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/apiClient";
import { TradePanel } from "./TradePanel";
import type { useOrders } from "@/lib/useOrders";

vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({ connected: true, userId: "spot-user", balancesByArea: { FUTURES: { available: 1000, reserved: 0, total: 1000 } }, balances: [{ asset: "BI2XUSD", available: feeFixture.available }, { asset: "BI2X", available: 10 }] }) }));
const feeFixture = vi.hoisted(() => ({ rate: "0", available: 1000 }));
vi.mock("@/lib/useMarketMetadata", () => ({ useMarketMetadata: () => ({ symbol: "BI2X-BI2XUSD", market: "SPOT", displaySymbol: "BI2X-BI2XUSD", maxPrice: "1000", maxQuantity: "100000", minNotional: "0.1", enabledOrderTypes: ["LIMIT", "MARKET"], quoteCurrency: "BI2XUSD", takerFeePct: feeFixture.rate, lotSize: "0.001", tickSize: "0.01", maxLeverage: 10, maintenanceMarginRatePct: "0.5" }) }));
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => ({ base: "BI2X", fresh: true, lastPrice: 100 }) }));
const { getSpotFeeQuote, getSpotBuyQuote, getFuturesFeeQuote } = vi.hoisted(() => ({ getSpotFeeQuote: vi.fn(), getSpotBuyQuote: vi.fn(), getFuturesFeeQuote: vi.fn() }));
vi.mock("@/lib/apiClient", async (original) => ({
  ...await original<typeof import("@/lib/apiClient")>(),
  getSpotFeeQuote, getSpotBuyQuote, getFuturesFeeQuote,
}));
beforeEach(() => {
  feeFixture.available = 1000;
  getSpotBuyQuote.mockReset();
  getSpotBuyQuote.mockImplementation(async (_symbol: string, maxSpend: string) => ({
    mode: "budget", accountId: "spot-user", bestAsk: "100", maxSpend,
    qty: "0.993", orderValue: "99.3", fee: "0.1986", reserved: "99.89608",
  }));
  getFuturesFeeQuote.mockReset().mockImplementation(async (symbol: string) => ({
    accountId: "spot-user", symbol, makerRate: "0", takerRate: (Number(feeFixture.rate) / 100).toString(),
    liquidationRate: "0.02", maintenanceMarginRate: "0.005", isolatedTriggerPolicy: "maintenance-only",
  }));
  getSpotFeeQuote.mockReset();
  getSpotFeeQuote.mockResolvedValue({ accountId: "spot-user", makerRate: "0.0016", takerRate: "0.0032" });
});
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

describe("trade order inputs", () => {
  it("shows exactly four fee decimals in Futures", async () => {
    const mode = "futures", symbol = "BI2X-PERP";
    feeFixture.rate = "0.01";
    try {
      const trade = () => <TooltipProvider><TradePanel symbol={symbol} price={100} mode={mode} orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>;
      const { unmount } = render(trade());
      await waitFor(() => expect(screen.getByRole("button", { name: "Open Long 10x" })).toBeEnabled());
      const feeRow = screen.getByText("Est. opening fee").parentElement;
      fireEvent.change(screen.getByRole("textbox", { name: "Custom order size" }), { target: { value: "1.23" } });
      expect(feeRow?.textContent).toMatch(/^Est\. opening fee\$\d+\.\d{4}$/);
      expect(feeRow?.textContent).not.toBe("Est. opening fee$0.0000");
      feeFixture.rate = "0";
      unmount();
      render(trade());
      await waitFor(() => expect(screen.getByText("Est. opening fee").parentElement?.textContent).toBe("Est. opening fee$0.0000"));
    } finally {
      feeFixture.rate = "0";
    }
  });

  it("shows one four-decimal Spot Fee using the authenticated limit and market rates", async () => {
    feeFixture.rate = "0.10";
    getSpotFeeQuote.mockResolvedValue({ accountId: "spot-user", makerRate: "0.004", takerRate: "0.002" });
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled());
    fireEvent.change(screen.getByRole("textbox", { name: "Custom order size" }), { target: { value: "100" } });
    expect(screen.getAllByText("Est. fee")).toHaveLength(1);
    expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.4000");
    expect(screen.queryByText(/^(fee|fee rates|estimated fee)$|maker|taker/i)).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    await waitFor(() => expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.1986"));
    feeFixture.rate = "0";
  });

  it("uses the exact 100% budget and only displays the estimated quantity", async () => {
    feeFixture.available = 1299.424366;
    getSpotFeeQuote.mockResolvedValue({ accountId: "spot-user", makerRate: "0", takerRate: "0.0015" });
    getSpotBuyQuote.mockImplementation(async (_symbol: string, maxSpend: string) => ({
      mode: "budget", accountId: "spot-user", bestAsk: "22.29", maxSpend, qty: "57.92313",
      orderValue: "1291.106567", fee: "1.936659", reserved: "1299.424329",
    }));
    const place = vi.fn().mockResolvedValue({ orderId: "spot-buy", status: "FILLED", filled: "57.92313" });
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={22.26} mode="spot" orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "100%" }));
    await waitFor(() => expect(screen.getByText("Est. quantity: 57.92313 BI2X")).toBeInTheDocument());
    expect(getSpotBuyQuote).toHaveBeenCalledWith("BI2X-BI2XUSD", "1299.424366", "budget", expect.any(AbortSignal));
    expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$1.9367");
    fireEvent.click(screen.getByRole("button", { name: "Buy BI2X" }));
    await waitFor(() => expect(place).toHaveBeenCalledWith(expect.objectContaining({
      side: "BUY", qty: "0", spotQuoteBudget: "1299.424366",
    })));
    expect(place.mock.calls[0][0]).not.toHaveProperty("spotMaxPrice");
    expect(place.mock.calls[0][0]).not.toHaveProperty("spotMaxSpend");
    expect(place.mock.calls[0][0]).not.toHaveProperty("slippageBps");
    expect(screen.getByText("Max spend (incl. fees)")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Custom quote budget" })).toHaveValue("1299.424366");
  });

  it("keeps a custom six-decimal budget intact and rejects a legacy quote", async () => {
    getSpotBuyQuote.mockImplementation(async (_symbol: string, maxSpend: string) => ({
      accountId: "spot-user", bestAsk: "1", maxSpend, qty: "1",
      orderValue: "1", fee: "0", reserved: "1",
    }));
    const place = vi.fn();
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={1} mode="spot" orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    fireEvent.change(screen.getByRole("textbox", { name: "Custom quote budget" }), { target: { value: "1.000001" } });
    await waitFor(() => expect(getSpotBuyQuote).toHaveBeenCalledWith("BI2X-BI2XUSD", "1.000001", "budget", expect.any(AbortSignal)));
    await screen.findByText("Spot budget buys are unavailable. Please try again shortly.");
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeDisabled();
    expect(place).not.toHaveBeenCalled();
  });

  it("does not silently bypass limit TP/SL selections when switching to a budget buy", async () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable take profit" }));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    await screen.findByText("Est. quantity: 0.993 BI2X");
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Clear selected TP/SL" }));
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled();
  });

  it("keeps fixed-quantity market buys and attached protection available by deliberate choice", async () => {
    getSpotBuyQuote.mockImplementation(async (_symbol: string, maxSpend: string) => ({
      accountId: "spot-user", bestAsk: "100", maxPrice: "100.5", maxSpend,
      qty: "0.993", orderValue: "99.3", fee: "0.1986", reserved: "99.89608",
    }));
    const placeAttached = vi.fn().mockResolvedValue({ orderId: "legacy-buy", status: "FILLED", filled: "0.993", takeProfitId: "tp" });
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{ placeAttached } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    expect(screen.getByRole("combobox", { name: "Spot market buy mode" })).toHaveValue("budget");
    fireEvent.change(screen.getByRole("combobox", { name: "Spot market buy mode" }), { target: { value: "fixed" } });
    await screen.findByText("0.993 BI2X");
    expect(getSpotBuyQuote).toHaveBeenCalledWith("BI2X-BI2XUSD", "250.000000", { slippageBps: "50" }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable take profit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Take profit price" }), { target: { value: "110" } });
    fireEvent.click(screen.getByRole("button", { name: "Buy BI2X" }));
    await waitFor(() => expect(placeAttached).toHaveBeenCalledTimes(1));
    expect(placeAttached.mock.calls[0][0]).toMatchObject({ qty: "0.993", spotMaxPrice: "100.5", spotMaxSpend: "250.000000", slippageBps: 50 });
    expect(placeAttached.mock.calls[0][0]).not.toHaveProperty("spotQuoteBudget");
    expect(placeAttached.mock.calls[0][1]).toMatchObject({ side: "SELL", type: "LIMIT", price: "110" });
  });

  it("shows zero estimates without a liquidity warning for an unfillable Spot budget", async () => {
    const reason = "No executable Spot liquidity within your budget and exchange minimum.";
    feeFixture.available = 0.000111;
    getSpotBuyQuote.mockRejectedValue(new ApiError(400, JSON.stringify({ error: reason })));
    const place = vi.fn();
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "100%" }));
    await waitFor(() => expect(getSpotBuyQuote).toHaveBeenCalledWith("BI2X-BI2XUSD", "0.000111", "budget", expect.any(AbortSignal)));
    expect(screen.getByText("Est. order value").parentElement?.textContent).toBe("Est. order value$0.00");
    expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.00");
    expect(screen.queryByText(/No executable Spot liquidity/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeDisabled();
    expect(place).not.toHaveBeenCalled();
  });

  it.each([
    [0, "Network unavailable"],
    [401, "Session expired"],
    [400, "Invalid Spot market settings"],
    [503, "No executable Spot liquidity within your budget and exchange minimum."],
  ])("keeps real Spot preview failure %s visible and Buy disabled", async (status, message) => {
    getSpotBuyQuote.mockRejectedValue(new ApiError(status, JSON.stringify({ error: message })));
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    expect(await screen.findByText(JSON.stringify({ error: message }))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeDisabled();
  });

  it("renders real zero fees but blocks a quote for another account", async () => {
    const trade = () => <TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>;
    getSpotFeeQuote.mockResolvedValueOnce({ accountId: "spot-user", makerRate: "0", takerRate: "0" });
    const { unmount } = render(trade());
    await waitFor(() => expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.0000"));
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled();
    unmount();
    getSpotFeeQuote.mockResolvedValueOnce({ accountId: "other-user", makerRate: "0", takerRate: "0" });
    render(trade());
    await waitFor(() => expect(getSpotFeeQuote).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeDisabled();
  });

  it("refreshes a changed Spot fee before placement and does not submit silently", async () => {
    const place = vi.fn().mockResolvedValue({ orderId: "spot-order", status: "OPEN", filled: "0" });
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} mode="spot" orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled());
    fireEvent.change(screen.getByRole("textbox", { name: "Custom order size" }), { target: { value: "100" } });
    expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.3200");
    getSpotFeeQuote.mockResolvedValue({ accountId: "spot-user", makerRate: "0.002", takerRate: "0.004" });
    fireEvent.click(screen.getByRole("button", { name: "Buy BI2X" }));
    await waitFor(() => expect(screen.getByText("Est. fee").parentElement?.textContent).toBe("Est. fee$0.4000"));
    expect(place).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Buy BI2X" }));
    await waitFor(() => expect(place).toHaveBeenCalledTimes(1));
  });

  it("keeps the form mounted and preserves numeric typing and deletion", async () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeEnabled());
    const size = screen.getByRole("textbox", { name: "Custom order size" });
    for (const value of ["", "1", "12", "12.", "12.3", "12.", "12", ""]) {
      fireEvent.change(size, { target: { value } });
      expect(size).toHaveValue(value);
    }
    fireEvent.change(size, { target: { value: "12a.3 4" } });
    expect(size).toHaveValue("12.34");
    const price = screen.getByRole("textbox", { name: "Order price" });
    fireEvent.change(price, { target: { value: "1a2..3 " } });
    expect(price).toHaveValue("12.3");
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable take profit" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable stop loss" }));
    for (const label of ["Take profit price", "Stop loss price", "Take profit percent", "Stop loss percent"]) {
      const input = screen.getByRole("textbox", { name: label });
      fireEvent.change(input, { target: { value: "2a.5 " } });
      expect(input).toHaveValue("2.5");
    }
  });

  it("uses the index for a market liquidation estimate when the order book has no price", async () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-PERP" price={0} mode="futures" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    expect(screen.getByText(/Est\. liq\. price \(index\)/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("$90.452")).toBeInTheDocument());
  });

  it("uses the entered limit price for the liquidation estimate", async () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-PERP" price={100} mode="futures" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.change(screen.getByRole("textbox", { name: "Order price" }), { target: { value: "200" } });
    await waitFor(() => expect(screen.getByText("$180.905")).toBeInTheDocument());
  });
});
