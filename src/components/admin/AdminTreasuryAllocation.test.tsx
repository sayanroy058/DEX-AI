import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminProtectedRoute } from "@/components/admin/AdminProtectedRoute";
import { clearSession, setSession } from "@/lib/Auth";
import { adminTreasuryStorageScope, readAdminTreasuryCapability } from "@/lib/adminTreasuryAllocationApi";
import { ORDINARY_CLEARING_PATH } from "@/lib/ordinaryClearingSnapshot";
import AdminFeeControl from "@/pages/AdminFeeControl";

vi.mock("@/lib/adminApi", () => ({ FEE_CONFIG_KEYS: [], getAdminFeeRates: () => new Promise(() => undefined) }));

const api = "https://ordinary-clearing.test/api";
const readURL = api + ORDINARY_CLEARING_PATH;
const treasuryURL = readURL + "/treasury-allocations";
const BTC = "BTC-BI2XUSD";
const ETH = "ETH-BI2XUSD";
const SOL = "SOL-BI2XUSD";
const ADMIT = "VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_TREASURY_ENABLED";
const id = "0430acdb-0430-4030-a030-0430acdb0430";
const intent = { requestId: id, symbol: ETH, amount: "20.000001" };
const empty = { status: "unconfigured", prefundedPrincipal: null, outstandingAdvance: null, remainingPrincipal: null,
  heldSurplus: null, totalAvailable: null, totalAdvanced: null, totalRepaid: null, lastActivityAt: null };
const funded = { status: "configured", prefundedPrincipal: "20.000001", outstandingAdvance: "0.000000",
  remainingPrincipal: "20.000001", heldSurplus: "0.000000", totalAvailable: "20.000001",
  totalAdvanced: "0.000000", totalRepaid: "0.000000", lastActivityAt: null };
const eligible = { currency: "BI2XUSD", available: true, retryAvailable: true, retryMarkets: [ETH, BTC],
  markets: [{ symbol: ETH, maximumAmount: "20.000001" }, { symbol: BTC, maximumAmount: "70.000000" }] };
const replayOnly = { currency: "BI2XUSD", available: false, retryAvailable: true, retryMarkets: [ETH], markets: [] };
const unavailable = { ...replayOnly, retryAvailable: false, retryMarkets: [] };

function signIn(role = "Super Admin", loginId = "fixture") {
  setSession({ token: "synthetic-standard-admin-bearer", user: { loginId, name: "", email: "", phone: "", role } });
}

function page() {
  return render(
    <MemoryRouter initialEntries={["/admin/fees"]}>
      <Routes>
        <Route element={<AdminProtectedRoute />}><Route path="/admin/fees" element={<AdminFeeControl />} /></Route>
        <Route path="/login" element={<p>Sign in first</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("production Treasury allocation in Admin Fee Control", () => {
  const network = vi.fn<typeof fetch>();
  let snapshot: () => Response;
  let capability: () => Response;
  let post: (body: Record<string, unknown>) => Promise<Response> | Response;
  const posts = () => network.mock.calls.filter(([, opts]) => opts?.method === "POST");
  const capabilityReads = () => network.mock.calls.filter(([url, opts]) => url === treasuryURL && opts?.method === "GET");
  const chooseAmount = (amount: string) => fireEvent.change(screen.getByRole("textbox", { name: "Amount (BI2XUSD)" }), { target: { value: amount } });
  const select = () => screen.findByRole("combobox", { name: "Contract" });
  const reviewButton = () => screen.getByRole("button", { name: "Review Treasury allocation" });
  const confirm = () => screen.getByRole("button", { name: "Confirm Treasury allocation" });
  const retry = () => screen.findByRole("button", { name: "Retry same allocation" });
  async function openReview() {
    fireEvent.change(await select(), { target: { value: ETH } });
    chooseAmount("20.000001");
    fireEvent.click(reviewButton());
    expect(screen.getByText(/Confirm moving/)).toHaveTextContent("20.000001 BI2XUSD from Treasury to " + ETH);
    expect(posts()).toHaveLength(0);
  }

  beforeEach(() => {
    sessionStorage.clear();
    signIn();
    vi.stubEnv("PROD", true);
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_FUTURES_V2_ORDINARY_CLEARING_ADMIN_READ_ENABLED", "true");
    vi.stubEnv(ADMIT, "true");
    vi.stubEnv("VITE_AUTH_API_URL", api);
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "1");
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => id) });
    snapshot = () => Response.json({ currency: "BI2XUSD",
      rows: [{ symbol: BTC, ...funded }, { symbol: ETH, ...empty }, { symbol: SOL, ...empty }] });
    capability = () => Response.json(eligible);
    post = (body) => Response.json({ ...body, status: "allocated", replayed: false });
    network.mockReset().mockImplementation(async (url, opts) => {
      if (url === readURL && opts?.method === "GET") return snapshot();
      if (url === treasuryURL && opts?.method === "GET") return capability();
      if (url === treasuryURL && opts?.method === "POST") return post(JSON.parse(String(opts.body)));
      throw new Error("Unexpected network access in synthetic Admin fixture");
    });
    vi.stubGlobal("fetch", network);
  });

  afterEach(() => {
    clearSession();
    sessionStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([undefined, "", "false", "1"])("does not query or expose allocation with public opt-in %s", async (flag) => {
    vi.stubEnv(ADMIT, flag);
    page();
    await screen.findByRole("table");
    expect(network).toHaveBeenCalledOnce();
    expect(screen.queryByRole("heading", { name: /Allocate from .*Treasury/i })).not.toBeInTheDocument();
  });

  it("does not allow a non-Super Admin or an insecure API to query capability", async () => {
    const allowedScope = adminTreasuryStorageScope()!;
    signIn("Admin");
    await expect(readAdminTreasuryCapability(allowedScope, new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    expect(network).not.toHaveBeenCalled();
    signIn();
    vi.stubEnv("VITE_AUTH_API_URL", "http://localhost:5555");
    expect(adminTreasuryStorageScope()).toBeNull();
    await expect(readAdminTreasuryCapability(allowedScope, new AbortController().signal)).rejects.toMatchObject({ status: 403 });
    expect(network).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 503])("keeps the read-only snapshot and no CTA on capability HTTP %s", async (status) => {
    capability = () => new Response("internal text", { status });
    page();
    expect(await screen.findByRole("table")).toBeVisible();
    await waitFor(() => expect(capabilityReads()).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "Allocate from Treasury" })).not.toBeInTheDocument();
    expect(screen.queryByText("internal text")).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it.each([
    unavailable, { ...eligible, currency: "BIUSDB" }, { ...eligible, retryMarkets: null },
    { ...eligible, retryMarkets: [ETH, ETH] }, { ...eligible, retryMarkets: [BTC] },
    { ...eligible, markets: [{ symbol: ETH, maximumAmount: 20 }] },
    { ...eligible, markets: [{ symbol: ETH, maximumAmount: "20.0" }] },
    { ...eligible, markets: [{ symbol: ETH, maximumAmount: "9223372036854.775808" }] },
    { ...eligible, markets: [eligible.markets[0], eligible.markets[0]] },
  ])("disables the CTA for absent/malformed grants without hiding read-only balances (%j)", async (data) => {
    capability = () => Response.json(data);
    page();
    expect(await screen.findByRole("table")).toBeVisible();
    await waitFor(() => expect(capabilityReads()).toHaveLength(1));
    expect(screen.queryByRole("heading", { name: "Allocate from Treasury" })).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it("intersects snapshot and grant, enforces exact maximum, and only posts after review and confirmation", async () => {
    page();
    const field = await select();
    expect(within(field).getByRole("option", { name: ETH })).toBeVisible();
    expect(within(field).queryByRole("option", { name: BTC })).not.toBeInTheDocument();
    expect(within(field).queryByRole("option", { name: SOL })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Amount (BI2XUSD)" })).toHaveValue("");
    fireEvent.change(field, { target: { value: ETH } });
    expect(screen.getByText(/current approved maximum/)).toHaveTextContent("20.000001 BI2XUSD");
    for (const value of ["20.000002", "0", "-1", "1e0", "1.0000001", "100,000"]) {
      chooseAmount(value);
      expect(reviewButton()).toBeDisabled();
    }
    await openReview();
    const final = confirm();
    fireEvent.click(final);
    fireEvent.click(final);
    expect(await screen.findByRole("status", { name: "Confirmed Treasury allocation" })).toHaveTextContent("Allocated 20.000001 BI2XUSD");
    expect(posts()).toHaveLength(1);
    expect(capabilityReads().length).toBeGreaterThanOrEqual(2);
    const [url, opts] = posts()[0];
    expect(url).toBe(treasuryURL);
    expect(opts).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error" });
    expect(new Headers(opts?.headers).get("Authorization")).toBe("Bearer synthetic-standard-admin-bearer");
    expect(JSON.parse(String(opts?.body))).toEqual(intent);
    expect(sessionStorage.getItem(adminTreasuryStorageScope()!)).toBeNull();
    expect(screen.queryByText(/lab Treasury/i)).not.toBeInTheDocument();
  });

  it("rejects revoked or lowered server authority at confirmation, without a POST or saved intent", async () => {
    page();
    await openReview();
    capability = () => Response.json({
      ...eligible, markets: [{ symbol: ETH, maximumAmount: "20.000000" }],
    });
    fireEvent.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer authorizes");
    expect(posts()).toHaveLength(0);
    expect(sessionStorage.getItem(adminTreasuryStorageScope()!)).toBeNull();
  });

  it("reports a definite initial 409 with no pending intent and no confirmation", async () => {
    post = () => new Response("internal details", { status: 409 });
    page();
    await openReview();
    fireEvent.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("No funds moved on this request.");
    expect(screen.queryByRole("button", { name: "Retry same allocation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Confirmed Treasury allocation" })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(adminTreasuryStorageScope()!)).toBeNull();
  });

  it.each(["lost reply", "503", "altered receipt"])("keeps one UUID after %s, reload, rejected retry and valid replay", async (mode) => {
    post = (body) => {
      if (mode === "lost reply") throw new TypeError("synthetic connection loss");
      if (mode === "503") return new Response("", { status: 503 });
      return Response.json({ ...body, amount: "20.000000", status: "allocated", replayed: false });
    };
    const first = page();
    await openReview();
    fireEvent.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("Allocation not confirmed.");
    expect(JSON.parse(sessionStorage.getItem(adminTreasuryStorageScope()!)!)).toEqual(intent);
    expect(posts()).toHaveLength(1);
    first.unmount();
    snapshot = () => Response.json({ currency: "BI2XUSD", rows: [{ symbol: ETH, ...funded }] });
    capability = () => Response.json(replayOnly);
    post = () => new Response("", { status: 409 });
    page();
    const retryButton = await retry();
    expect(posts()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Review Treasury allocation" })).not.toBeInTheDocument();
    fireEvent.click(retryButton);
    expect(await screen.findByRole("alert")).toHaveTextContent("Allocation not confirmed.");
    expect(posts()).toHaveLength(2);
    expect(sessionStorage.getItem(adminTreasuryStorageScope()!)).toContain(id);
    post = (body) => Response.json({ ...body, status: "allocated", replayed: true });
    fireEvent.click(await retry());
    expect(await screen.findByRole("status", { name: "Confirmed Treasury allocation" })).toHaveTextContent("Previously committed; no second movement.");
    expect(posts().map(([, opts]) => opts?.body)).toEqual(Array(3).fill(JSON.stringify(intent)));
    expect(sessionStorage.getItem(adminTreasuryStorageScope()!)).toBeNull();
  });

  it("never retries outside the certified contract scope or reuses another administrator’s intent", async () => {
    const originalKey = adminTreasuryStorageScope()!;
    sessionStorage.setItem(originalKey, JSON.stringify(intent));
    capability = () => Response.json({ ...replayOnly, retryMarkets: [BTC] });
    page();
    expect(await screen.findByText(id)).toBeVisible();
    await waitFor(() => expect(capabilityReads()).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Retry same allocation" })).not.toBeInTheDocument();
    act(() => {
      signIn("Super Admin", "second-fixture");
      window.dispatchEvent(new StorageEvent("storage", { key: "dex_session" }));
    });
    expect(screen.queryByText(id)).not.toBeInTheDocument();
    expect(sessionStorage.getItem(originalKey)).toContain(id);
    expect(posts()).toHaveLength(0);
  });

  it("does not send any POST when session storage cannot persist the reviewed intent", async () => {
    const scope = adminTreasuryStorageScope()!;
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(key, value) {
      if (key === scope) throw new Error("fixture storage blocked");
      original.call(this, key, value);
    });
    page();
    await openReview();
    fireEvent.click(confirm());
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was sent.");
    expect(posts()).toHaveLength(0);
  });
});
