import { expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Rewards from "./Rewards";

const entry = vi.hoisted(() => ({
  Offer: {
    ID: "test",
    Title: "Deposit bonus",
    Asset: "USDC",
    Tiers: [{ Min: "100", Max: "500", Volume: "20000", Percent: "5" }],
  },
  Tier: 0,
  TradeBy: "2026-12-21",
  ClaimBy: "2026-12-28",
  Deposit: "0",
  Volume: "0",
  Bonus: "0",
  Status: "Awaiting deposit",
}));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: () => null }));
vi.mock("@/lib/useWallet", () => ({ useWallet: () => ({}) }));
vi.mock("@/lib/adminApi", () => ({}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { offers: [], entries: [entry] } }),
}));
test.each([
  ["Awaiting deposit", "0", "0", "Deposit", 2, 0],
  ["Trading", "200", "5000", "Trade futures", 1, 25],
  ["Ready to claim", "200", "20500", "Claim", 0, 100],
] as const)(
  "renders %s with only the eligible action",
  (Status, Deposit, Volume, step, locks, percent) => {
    Object.assign(entry, {
      Status,
      Deposit,
      Volume,
      Bonus: Deposit === "200" ? "10" : "0",
    });
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<Rewards />);
    expect(root.querySelector('[aria-current="step"]')?.textContent).toContain(
      step,
    );
    expect(root.textContent?.match(/Locked ·/g)?.length ?? 0).toBe(locks);
    expect(
      root.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"),
    ).toBe(String(percent));
    expect(Boolean(root.querySelector("footer button"))).toBe(
      Status === "Ready to claim",
    );
    if (Status === "Trading")
      expect(root.textContent).toContain("15,000 BI2XUSD remaining");
  },
);
