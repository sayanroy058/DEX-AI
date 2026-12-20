import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminProtectedRoute } from "@/components/admin/AdminProtectedRoute";
import { clearSession, setSession } from "@/lib/Auth";
import { readAdminOrdinaryClearing } from "@/lib/adminOrdinaryClearingApi";
import { ORDINARY_CLEARING_PATH } from "@/lib/ordinaryClearingSnapshot";
import AdminFeeControl from "@/pages/AdminFeeControl";

vi.mock("@/lib/adminApi", () => ({ FEE_CONFIG_KEYS: [], getAdminFeeRates: () => new Promise(() => undefined) }));

const api = "https://ordinary-clearing.test/api";
const funded = { status: "configured", prefundedPrincipal: "90071992547409938.000001", outstandingAdvance: "0.000000",
  remainingPrincipal: "90071992547409938.000001", heldSurplus: "0.000000", totalAvailable: "90071992547409938.000001",
  totalAdvanced: "0.000000", totalRepaid: "0.000000", lastActivityAt: null };
const empty = { status: "unconfigured", prefundedPrincipal: null, outstandingAdvance: null, remainingPrincipal: null,
  heldSurplus: null, totalAvailable: null, totalAdvanced: null, totalRepaid: null, lastActivityAt: null };
const fixture = { currency: "BI2XUSD", treasuryAllocationEnabled: true, rows: [
  { symbol: "BTC-BI2XUSD", ...funded }, { symbol: "ETH-BI2XUSD", ...empty },
] };
const flag = "VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_READ_ENABLED";
const signIn = (role: string) => setSession({ token: "synthetic-standard-bearer", user: {
  loginId: "fixture", name: "", email: "", phone: "", role,
} });
const page = () => render(
  <MemoryRouter initialEntries={["/admin/fees"]}>
    <Routes>
      <Route element={<AdminProtectedRoute />}><Route path="/admin/fees" element={<AdminFeeControl />} /></Route>
      <Route path="/login" element={<p>Sign in first</p>} />
    </Routes>
  </MemoryRouter>,
);
const clearing = () => screen.getByRole("region", { name: "Ordinary Futures Clearing" });

describe("standard build admin ordinary clearing", () => {
  const network = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv(flag, "true");
    vi.stubEnv("VITE_AUTH_API_URL", api + "/");
    // Lab flags must never opt into a standard feature or expose an allocation.
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "1");
    network.mockReset();
    network.mockImplementation(async () => Response.json(fixture));
    vi.stubGlobal("fetch", network);
    signIn("Super Admin");
  });
  afterEach(() => {
    clearSession();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("has no panel or request in a standard build with flags unset or false", () => {
    vi.stubEnv(flag, undefined);
    const defaultView = page();
    expect(screen.queryByRole("region", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    defaultView.unmount();
    vi.stubEnv(flag, "false");
    page();
    expect(screen.queryByRole("region", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    expect(network).not.toHaveBeenCalled();
  });

  it("is absent for ordinary sessions, and the request helper independently refuses their bearer", async () => {
    signIn("Admin");
    const ordinary = page();
    expect(screen.queryByRole("region", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    await expect(readAdminOrdinaryClearing(new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    ordinary.unmount();
    clearSession();
    page();
    expect(await screen.findByText("Sign in first")).toBeVisible();
    await expect(readAdminOrdinaryClearing(new AbortController().signal)).rejects.toMatchObject({ status: 401 });
    expect(network).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "http://127.0.0.1:30300", "http://ordinary-clearing.test", "https://operator:password@ordinary-clearing.test/path",
    "https://ordinary-clearing.test/path?debug=1", "/api", "//admin.test"])("never sends a bearer with an absent/unsafe API base (%s)", (target) => {
    vi.stubEnv("VITE_AUTH_API_URL", target);
    page();
    expect(screen.queryByRole("region", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    expect(network).not.toHaveBeenCalled();
  });

  it("renders exact balances with only one GET refresh control and no Treasury or lab affordance", async () => {
    page();
    await screen.findByRole("table");
    const view = within(clearing());
    expect(view.getByText("Read-only")).toBeVisible();
    expect(view.getAllByText("90,071,992,547,409,938.000001")).toHaveLength(3);
    expect(view.getByText("Unconfigured")).toBeVisible();
    expect(view.getAllByRole("button")).toHaveLength(1);
    expect(view.queryByText(/Isolated lab/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /Treasury/ })).not.toBeInTheDocument();
    const [url, opts] = network.mock.calls[0];
    expect(url).toBe(api + ORDINARY_CLEARING_PATH);
    expect(opts).toMatchObject({ method: "GET", credentials: "omit", redirect: "error", cache: "no-store" });
    expect(opts).not.toHaveProperty("body");
    expect(new Headers(opts?.headers).get("Authorization")).toBe("Bearer synthetic-standard-bearer");
  });

  it.each([[401, /Sign in to the admin/], [403, /Only a Super Admin/], [404, /not enabled/], [503, /No verified clearing snapshot/]] as const)(
    "clears a previously displayed snapshot after HTTP %s on refresh", async (status, detail) => {
      page();
      await screen.findByRole("table");
      network.mockResolvedValueOnce(new Response("server-only text", { status }));
      fireEvent.click(screen.getByRole("button", { name: "Refresh clearing balances" }));
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
      expect(await screen.findByRole("alert")).toHaveTextContent(detail);
      expect(screen.queryByText("server-only text")).not.toBeInTheDocument();
    },
  );

  it("aborts if the standard admin session changes in a different tab", async () => {
    network.mockReturnValueOnce(new Promise(() => undefined));
    page();
    await waitFor(() => expect(network).toHaveBeenCalledOnce());
    const signal = network.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    act(() => {
      signIn("Trader");
      window.dispatchEvent(new StorageEvent("storage", { key: "dex_session" }));
    });
    expect(screen.queryByRole("region", { name: "Ordinary Futures Clearing" })).not.toBeInTheDocument();
    expect(signal?.aborted).toBe(true);
    expect(network).toHaveBeenCalledOnce();
  });
});
