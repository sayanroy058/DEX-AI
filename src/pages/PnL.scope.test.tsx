import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { getPnlHistory, getPositions } from "@/lib/apiClient";
import PnL from "./PnL";

vi.mock("@/lib/apiClient", () => ({ getPnlHistory: vi.fn(), getPositions: vi.fn() }));
vi.mock("@/components/AppShell", () => ({ AppShell: ({ children }: React.PropsWithChildren) => children }));
vi.mock("@/components/trade/PositionsPanel", () => ({ resolveMarkPrice: () => 120 }));
vi.mock("@/lib/useMarkets", () => ({ useMarkets: () => [] }));
vi.mock("@/lib/useFuturesTickers", () => ({ useFuturesTickers: () => ({}) }));
vi.mock("@/lib/account", () => ({ useAccount: () => "test-account" }));

const record = { symbol: "BTC", closedQty: "1", pnl: "7", marginReturned: "21", isLiquidation: false, createdAt: "2026-01-01T00:00:00Z" };

it("labels the aggregate as loaded history, not lifetime, and updates it when more rows load", async () => {
  vi.mocked(getPositions).mockResolvedValue({ futures: [], options: [] });
  vi.mocked(getPnlHistory)
    .mockResolvedValueOnce({ entries: [record], nextCursor: record.createdAt })
    .mockResolvedValueOnce({ entries: [{ ...record, pnl: "-2" }] });
  render(<MemoryRouter><PnL /></MemoryRouter>);
  const label = screen.getByText("Combined PnL (loaded history)");
  const card = label.parentElement?.parentElement;
  expect(screen.queryByText("Total PnL")).not.toBeInTheDocument();
  await waitFor(() => expect(card).toHaveTextContent("+$7.00"));
  expect(card).toHaveTextContent("not a lifetime total");
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  await waitFor(() => expect(card).toHaveTextContent("+$5.00"));
  expect(screen.getByText("2 closure records loaded")).toBeInTheDocument();
});

it("does not show zero combined PnL when history was not loaded", async () => {
  vi.mocked(getPositions).mockResolvedValue({ futures: [], options: [] });
  vi.mocked(getPnlHistory).mockRejectedValue(new Error("unavailable"));
  render(<MemoryRouter><PnL /></MemoryRouter>);
  expect(await screen.findByText("Realized PnL history is not available.")).toBeInTheDocument();
  expect(screen.getByText("Combined PnL (loaded history)").parentElement?.parentElement).toHaveTextContent("—");
});
