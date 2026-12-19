import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { TradingChart } from "./TradingChart";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { useOrders } from "@/lib/useOrders";

vi.mock("@/lib/bi2xDatafeed", () => ({ createBI2XDatafeed: () => ({}) }));
vi.mock("@/lib/binanceDatafeed", () => ({ createBinanceDatafeed: () => ({}) }));
vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({
  connected: true, userId: "chart-fixture", balancesByArea: { FUTURES: { available: 1000 } },
  balances: [{ asset: "BI2XUSD", available: 1000 }, { asset: "BI2X", available: 10 }],
}) }));
vi.mock("@/lib/useMarketMetadata", () => ({ useMarketMetadata: () => ({
  quoteCurrency: "BI2XUSD", takerFeePct: "0.1", makerFeePct: "0.15",
  lotSize: "0.001", tickSize: "0.01", minNotional: "1",
}) }));
vi.mock("@/lib/useIndexPrice", () => ({ useIndexPrice: () => null }));
vi.mock("@/lib/apiClient", async original => ({
  ...await original<typeof import("@/lib/apiClient")>(),
  getSpotFeeQuote: async () => ({ accountId: "chart-fixture", makerRate: "0.0015", takerRate: "0.001" }),
}));

type Config = { container: HTMLElement; disabled_features: string[] };
const configs: Config[] = [];
const removed = vi.fn();
const place = vi.fn();
const chart = () => <TooltipProvider><TradingChart symbol="BI2X-BI2XUSD" price={10} mode="spot"
  orders={{ place } as unknown as ReturnType<typeof useOrders>} /></TooltipProvider>;

beforeAll(async () => {
  window.TradingView = { widget: class {
    constructor(options: Config) {
      configs.push(options);
      options.container.appendChild(document.createElement("iframe"));
    }
    async chartReady() {}
    subscribe() {}
    remove() { removed(); }
  } };
  const initial = render(chart());
  const script = document.querySelector<HTMLScriptElement>('script[src*="charting_library.standalone.js"]');
  expect(script).not.toBeNull();
  await act(async () => { script!.dispatchEvent(new Event("load")); });
  initial.unmount();
});
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  configs.length = 0;
  removed.mockClear();
  place.mockClear();
  Object.defineProperty(Element.prototype, "moveBefore", {
    configurable: true,
    value(this: Element, node: Node, ref: Node | null) { this.insertBefore(node, ref); },
  });
});
afterEach(() => {
  delete (Element.prototype as Element & { moveBefore?: unknown }).moveBefore;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const expand = () => fireEvent.click(screen.getByTitle("Maximize chart"));
const controls = () => within(screen.getByRole("button", { name: "Move Buy and Sell buttons" }).parentElement!);

it("keeps one chart in the DOM during maximize, close and reopen", async () => {
  const view = render(chart());
  await act(async () => {});
  const iframe = view.container.querySelector("iframe");
  expect(iframe).not.toBeNull();
  expect(configs).toHaveLength(1);
  expect(configs[0].disabled_features).toContain("header_fullscreen_button");
  expand();
  expect(view.container).not.toContainElement(iframe);
  expect(document.querySelector("iframe")).toBe(iframe);
  expect(configs).toHaveLength(1);

  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByTitle("Exit maximized view (Esc)")).not.toBeInTheDocument();
  expect(view.container.querySelector("iframe")).toBe(iframe);
  expect(screen.getByTitle("Maximize chart")).toHaveFocus();

  expand();
  fireEvent.click(screen.getByTitle("Exit maximized view (Esc)"));
  expect(view.container.querySelector("iframe")).toBe(iframe);
  expect(configs).toHaveLength(1);
  expect(removed).not.toHaveBeenCalled();
});

it("still provides an expanded chart if the browser has no state-preserving move", async () => {
  delete (Element.prototype as Element & { moveBefore?: unknown }).moveBefore;
  const view = render(chart());
  await act(async () => {});
  expand();
  await act(async () => {});
  expect(configs).toHaveLength(2);
  expect(document.querySelectorAll("iframe")).toHaveLength(2);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(view.container.querySelector("iframe")).not.toBeNull();
  expect(document.querySelectorAll("iframe")).toHaveLength(1);
});

it("switches the real ticket in one click both ways and retains the price draft", async () => {
  render(chart());
  expand();
  fireEvent.click(controls().getByRole("button", { name: "Buy" }));
  expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeInTheDocument();
  const field = screen.getByRole("textbox", { name: "Order price" });
  fireEvent.change(field, { target: { value: "12.34" } });
  fireEvent.click(controls().getByRole("button", { name: "Sell" }));
  expect(screen.getByRole("button", { name: "Sell BI2X" })).toBeInTheDocument();
  expect(controls().getByRole("button", { name: "Sell" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("textbox", { name: "Order price" })).toBe(field);
  expect(field).toHaveValue("12.34");
  fireEvent.click(controls().getByRole("button", { name: "Buy" }));
  expect(screen.getByRole("button", { name: "Buy BI2X" })).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Sell" })[1]);
  expect(controls().getByRole("button", { name: "Sell" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Close order panel" }));
  expect(screen.queryByRole("button", { name: "Sell BI2X" })).not.toBeInTheDocument();
  expect(place).not.toHaveBeenCalled();
  await act(async () => {});
});

function dimensions() {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(850);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(190);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(44);
}

function pointer(target: HTMLElement, name: string, clientX: number, clientY: number) {
  const event = new MouseEvent(name, { clientX, clientY, button: 0, bubbles: true });
  Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  fireEvent(target, event);
}

it("drags without opening a ticket, clamps to the chart, and flips the ticket above the bottom edge", async () => {
  dimensions();
  render(chart());
  expand();
  const grip = screen.getByRole("button", { name: "Move Buy and Sell buttons" });
  const pair = grip.parentElement!;
  expect(pair).toHaveStyle({ left: "580px", top: "56px" });
  pointer(grip, "pointerdown", 590, 65);
  const shield = pair.parentElement!.querySelector<HTMLElement>(":scope > [aria-hidden=true]");
  expect(shield).toBeInTheDocument();
  pointer(shield!, "pointermove", -100, 1000);
  pointer(shield!, "pointerup", -100, 1000);
  expect(shield).not.toBeInTheDocument();
  expect(pair).toHaveStyle({ left: "8px", top: "548px" });
  expect(screen.queryByText("Place Order")).not.toBeInTheDocument();
  fireEvent.click(controls().getByRole("button", { name: "Sell" }));
  expect(screen.getByText("Place Order").parentElement!.parentElement!).toHaveStyle({ left: "8px", bottom: "60px" });
  expect(place).not.toHaveBeenCalled();

  fireEvent.keyDown(grip, { key: "Home" });
  expect(pair).toHaveStyle({ left: "580px", top: "56px" });
  fireEvent.keyDown(grip, { key: "ArrowLeft" });
  expect(pair).toHaveStyle({ left: "564px" });
  fireEvent.keyDown(window, { key: "Escape" });
  expand();
  expect(screen.getByRole("button", { name: "Move Buy and Sell buttons" }).parentElement!).toHaveStyle({ left: "580px" });
  await act(async () => {});
});
