import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminProtectedRoute } from "@/components/admin/AdminProtectedRoute";
import { clearSession, setSession } from "@/lib/Auth";
import { ORDINARY_CLEARING_PATH } from "@/lib/labOrdinaryClearingApi";
import AdminFeeControl from "@/pages/AdminFeeControl";

vi.mock("@/components/admin/LabProfitCapControl", () => ({ LabProfitCapControl: () => null }));
vi.mock("@/lib/adminApi", () => ({ FEE_CONFIG_KEYS: [], getAdminFeeRates: async () => ({ rates: {} }) }));

const apiOrigin = "http://127.0.0.1:18081";
const fixtures = {
  currency: "BI2XUSD",
  rows: [
    { symbol: "BTC-BI2XUSD", status: "configured", prefundedPrincipal: "90071992547409938.000001",
      outstandingAdvance: "6.000100", remainingPrincipal: "90071992547409932.999901",
      heldSurplus: "2.000001", totalAvailable: "90071992547409934.999902",
      totalAdvanced: "9007199254740993222222222.000123", totalRepaid: "10.000000",
      lastActivityAt: "2026-12-20T11:22:33.123456Z" },
    { symbol: "ETH-BI2XUSD", status: "configured", prefundedPrincipal: "0.000000",
      outstandingAdvance: "0.000000", remainingPrincipal: "0.000000", heldSurplus: "0.000000",
      totalAvailable: "0.000000", totalAdvanced: "0.000000", totalRepaid: "0.000000", lastActivityAt: null },
    { symbol: "DOGE-BI2XUSD", status: "unconfigured", prefundedPrincipal: null, outstandingAdvance: null,
      remainingPrincipal: null, heldSurplus: null, totalAvailable: null, totalAdvanced: null, totalRepaid: null, lastActivityAt: null },
  ],
};

const using = (role: string) => setSession({ token: "isolated-bearer-fixture", user: {
  loginId: "lab", name: "Synthetic", email: "", phone: "", role,
} });

const page = () => render(
  <MemoryRouter initialEntries={["/admin/fees"]}>
    <Routes>
      <Route element={<AdminProtectedRoute />}>
        <Route path="/admin/fees" element={<AdminFeeControl />} />
      </Route>
      <Route path="/login" element={<p>Please sign in</p>} />
    </Routes>
  </MemoryRouter>,
);

describe("ordinary Futures clearing in the admin Fee Control route", () => {
  const read = vi.fn<typeof fetch>();

  beforeEach(() => {
    read.mockReset();
    read.mockImplementation(async () => Response.json(fixtures));
    vi.stubGlobal("fetch", read);
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "0");
    vi.stubEnv("VITE_AUTH_API_URL", apiOrigin);
    using("Super Admin");
  });

  afterEach(() => {
    clearSession();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("shows exact principal, use, surplus and history without inventing a shared balance", async () => {
    page();
    const table = await screen.findByRole("table", { name: /ordinary clearing balances/i });
    const btc = within(table).getByRole("row", { name: /BTC-BI2XUSD/ });
    const btcRow = within(btc);
    expect(btcRow.getByText("90,071,992,547,409,938.000001")).toBeVisible();
    expect(btcRow.getByText("6.000100")).toBeVisible();
    expect(btcRow.getByText("9,007,199,254,740,993,222,222,222.000123")).toBeVisible();
    expect(btcRow.getByText("2026-12-20 11:22:33.123456")).toHaveAttribute("datetime", "2026-12-20T11:22:33.123456Z");
    expect(within(within(table).getByRole("row", { name: /ETH-BI2XUSD/ })).getAllByText("0.000000")).toHaveLength(7);
    const unconfigured = within(within(table).getByRole("row", { name: /DOGE-BI2XUSD/ }));
    expect(unconfigured.getByText("Unconfigured")).toBeVisible();
    expect(unconfigured.getAllByLabelText("Not available")).toHaveLength(7);
    expect(unconfigured.queryByText("0.000000")).not.toBeInTheDocument();
    expect(screen.getByText(/not a shared fund/)).toBeVisible();
    const area = screen.getByRole("region", { name: "Ordinary Futures Clearing" });
    expect(within(area).getAllByRole("button")).toHaveLength(1);
    expect(read).toHaveBeenCalledOnce();
    const [url, options] = read.mock.calls[0];
    expect(url).toBe(apiOrigin + ORDINARY_CLEARING_PATH);
    expect(options).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store", redirect: "error" });
    expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer isolated-bearer-fixture");
    expect(options).not.toHaveProperty("body");
  });

  it("hides the panel/no query outside the feature gate or for ordinary and signed-out users", async () => {
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "0");
    const disabled = page();
    expect(screen.queryByRole("heading", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    disabled.unmount();
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "0");
    vi.stubEnv("VITE_AUTH_API_URL", "https://example.invalid");
    const remote = page();
    expect(screen.queryByRole("heading", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    remote.unmount();
    vi.stubEnv("VITE_AUTH_API_URL", apiOrigin);
    using("Trader");
    const ordinary = page();
    expect(screen.queryByRole("heading", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    ordinary.unmount();
    clearSession();
    page();
    expect(await screen.findByText("Please sign in")).toBeVisible();
    expect(read).not.toHaveBeenCalled();
  });

  it("clears the previous balances before requesting a refresh and does not expose denied data", async () => {
    page();
    await screen.findByRole("table");
    read.mockResolvedValueOnce(new Response("INTENTIONALLY PRIVATE", { status: 403 }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh clearing balances" }));
    expect(screen.queryByText("90,071,992,547,409,938.000001")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Only an isolated lab Super Admin can view clearing.");
    expect(screen.queryByText("INTENTIONALLY PRIVATE")).not.toBeInTheDocument();
    read.mockResolvedValueOnce(Response.json({ ...fixtures, rows: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh clearing balances" }));
    expect(await screen.findByText(/No ordinary Futures contracts were returned/)).toBeVisible();
  });

  it("does not invent unavailable historical aggregates", async () => {
    const { totalAdvanced: _advanced, totalRepaid: _repaid, ...legacyRow } = fixtures.rows[0];
    read.mockResolvedValueOnce(Response.json({ ...fixtures, rows: [legacyRow] }));
    page();
    await screen.findByRole("table");
    expect(screen.queryByRole("columnheader", { name: "Total advanced" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Total repaid" })).not.toBeInTheDocument();
  });

  it.each([
    { ...fixtures, currency: "BI2XUSDB" },
    { ...fixtures, rows: [fixtures.rows[0], fixtures.rows[0]] },
    { ...fixtures, rows: [{ ...fixtures.rows[0], prefundedPrincipal: 400 }] },
    { ...fixtures, rows: [{ ...fixtures.rows[0], prefundedPrincipal: "4e2" }] },
    { ...fixtures, rows: [{ ...fixtures.rows[0], lastActivityAt: "2026-02-31T11:22:33Z" }] },
    { ...fixtures, rows: [{ ...fixtures.rows[0], totalRepaid: undefined }] },
    { ...fixtures, rows: [{ ...fixtures.rows[2], prefundedPrincipal: "0.000000" }] },
  ])("fails closed on bad snapshot %# instead of formatting a false balance", async (fixture) => {
    read.mockResolvedValueOnce(Response.json(fixture));
    page();
    expect(await screen.findByRole("alert")).toHaveTextContent("The gateway returned an invalid clearing snapshot.");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("cancels an in-flight read when leaving the route", async () => {
    read.mockReturnValueOnce(new Promise(() => undefined));
    const view = page();
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
    const signal = read.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
