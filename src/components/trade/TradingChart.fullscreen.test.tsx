import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TradingChart } from "./TradingChart";
import type { useOrders } from "@/lib/useOrders";

vi.mock("./TradePanel", () => ({
  TradePanel: ({ initialSide }: { initialSide: string }) => <div>Order ticket: {initialSide}</div>,
}));
vi.mock("@/lib/bi2xDatafeed", () => ({ createBI2XDatafeed: () => ({}) }));
vi.mock("@/lib/binanceDatafeed", () => ({ createBinanceDatafeed: () => ({}) }));

it("hides only TradingView fullscreen and keeps the BitDx Buy/Sell overlay", async () => {
  const configs: Array<{ disabled_features: string[] }> = [];
  window.TradingView = { widget: class {
    constructor(options: { disabled_features: string[] }) { configs.push(options); }
    async chartReady() {}
    subscribe() {}
    remove() {}
  } };
  const view = render(<TradingChart symbol="BI2X-BI2XUSD" price={10} mode="spot"
    orders={{} as ReturnType<typeof useOrders>} />);
  try {
    const script = document.querySelector<HTMLScriptElement>('script[src*="charting_library.standalone.js"]');
    expect(script).not.toBeNull();
    await act(async () => { script!.dispatchEvent(new Event("load")); });
    expect(configs).toHaveLength(1);
    expect(configs[0].disabled_features).toContain("header_fullscreen_button");

    await act(async () => { fireEvent.click(screen.getByTitle("Maximize chart")); });
    expect(configs).toHaveLength(2);
    expect(configs[1].disabled_features).toContain("header_fullscreen_button");

    fireEvent.click(screen.getByRole("button", { name: "Buy", exact: true }));
    expect(screen.getByText("Order ticket: buy")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sell", exact: true }));
    expect(screen.getByText("Order ticket: sell")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTitle("Exit maximized view (Esc)")).not.toBeInTheDocument();
    expect(screen.getByTitle("Maximize chart")).toBeInTheDocument();
  } finally {
    view.unmount();
    delete window.TradingView;
  }
});
