import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { MarketHeader } from "./MarketHeader";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("@/lib/useMarkets", () => ({ useMarket: (symbol: string) => ({
  symbol, base: "BTC", quote: "BI2XUSD", category: symbol.endsWith("PERP") ? "perp" : "spot",
  asset: "crypto", dataStatus: "live", change24h: 0, openInterest: 820_000_000,
}) }));
vi.mock("@/lib/useLivePrice", () => ({ useLivePrice: () => 100 }));
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => null }));
const ticker = vi.hoisted(() => ({ quantity: null as string | null }));
vi.mock("@/lib/useTicker", () => ({ useTicker: () => ({ openInterestQuantity: ticker.quantity }) }));

function header(symbol: string) {
  return <MemoryRouter><TooltipProvider><MarketHeader symbol={symbol} /></TooltipProvider></MemoryRouter>;
}

it("does not display a fixture as live open interest and doesn't show the metric for Spot", () => {
  const { rerender } = render(header("BTC-PERP"));
  expect(screen.getByText("Open Interest").parentElement).toHaveTextContent("Unavailable");
  expect(screen.queryByText("820M", { exact: false })).not.toBeInTheDocument();
  rerender(header("BTC-BI2XUSD"));
  expect(screen.queryByText("Open Interest")).not.toBeInTheDocument();
});

it("uses readable text for Perp and preserves the neutral Spot badge", () => {
  const { rerender } = render(header("BTC-PERP"));
  expect(screen.getByText("perp", { exact: true })).toHaveClass("text-foreground", "bg-secondary/20");
  expect(screen.getByText("perp", { exact: true })).not.toHaveClass("text-secondary");
  rerender(header("BTC-BI2XUSD"));
  expect(screen.getByText("spot", { exact: true })).toHaveClass("text-muted-foreground", "bg-muted/40");
});

it.each([["0", "0 BTC"], ["1.25000001", "1.25000001 BTC"]])(
  "shows the reported Futures base quantity %s without requiring a mark price",
  (quantity, expected) => {
    ticker.quantity = quantity;
    try {
      const { rerender } = render(header("BTC-PERP"));
      expect(screen.getByText("Open Interest").parentElement).toHaveTextContent(expected);
      rerender(header("BTC-BI2XUSD"));
      expect(screen.queryByText("Open Interest")).not.toBeInTheDocument();
    } finally {
      ticker.quantity = null;
    }
  },
);
