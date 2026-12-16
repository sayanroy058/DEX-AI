import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TradePanel } from "./TradePanel";
import type { useOrders } from "@/lib/useOrders";

vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({ connected: true, balancesByArea: { FUTURES: { available: 1000, reserved: 0, total: 1000 } }, balances: [{ asset: "BI2XUSD", available: 1000 }, { asset: "BI2X", available: 10 }] }) }));
const feeFixture = vi.hoisted(() => ({ rate: "0" }));
vi.mock("@/lib/useMarketMetadata", () => ({ useMarketMetadata: () => ({ quoteCurrency: "BI2XUSD", takerFeePct: feeFixture.rate, lotSize: "0.001", tickSize: "0.01", maxLeverage: 10, maintenanceMarginRatePct: "0.5" }) }));
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => ({ base: "BI2X", fresh: true, lastPrice: 100 }) }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

describe("trade order inputs", () => {
  it.each([["spot", "BI2X-BI2XUSD"], ["futures", "BI2X-PERP"]] as const)("shows exactly four fee decimals in %s", (mode, symbol) => {
    feeFixture.rate = "0.01";
    try {
      const trade = () => <TooltipProvider><TradePanel symbol={symbol} price={100} mode={mode} orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>;
      const { unmount } = render(trade());
      const feeRow = screen.getByText("Fee").parentElement;
      fireEvent.change(screen.getByRole("textbox", { name: "Custom order size" }), { target: { value: "1.23" } });
      expect(feeRow?.textContent).toMatch(/^Fee\$\d+\.\d{4}$/);
      expect(feeRow?.textContent).not.toBe("Fee$0.0000");
      feeFixture.rate = "0";
      unmount();
      render(trade());
      expect(screen.getByText("Fee").parentElement?.textContent).toBe("Fee$0.0000");
    } finally {
      feeFixture.rate = "0";
    }
  });

  it("keeps the form mounted and preserves numeric typing and deletion", () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-BI2XUSD" price={100} orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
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

  it("uses the index for a market liquidation estimate when the order book has no price", () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-PERP" price={0} mode="futures" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Market" }), { button: 0, ctrlKey: false });
    expect(screen.getByText(/Est\. liq\. price \(index\)/)).toBeInTheDocument();
    expect(screen.getByText("$90.452")).toBeInTheDocument();
  });

  it("uses the entered limit price for the liquidation estimate", () => {
    render(<TooltipProvider><TradePanel symbol="BI2X-PERP" price={100} mode="futures" orders={{} as ReturnType<typeof useOrders>} /></TooltipProvider>);
    fireEvent.change(screen.getByRole("textbox", { name: "Order price" }), { target: { value: "200" } });
    expect(screen.getByText("$180.905")).toBeInTheDocument();
  });
});
