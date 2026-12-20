import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LabTreasuryAllocation } from "./LabTreasuryAllocation";
import { clearSession, setSession } from "@/lib/Auth";
import type { OrdinaryClearingRow } from "@/lib/ordinaryClearingSnapshot";
import { exactTreasuryAmount, treasuryIntentStorageKey } from "@/lib/labTreasuryAllocationApi";

const rows: OrdinaryClearingRow[] = [
  { symbol: "BTC-BI2XUSD", status: "configured", prefundedPrincipal: "0.000000", outstandingAdvance: "0.000000",
    remainingPrincipal: "0.000000", heldSurplus: "0.000000", totalAvailable: "0.000000", lastActivityAt: null },
  { symbol: "ETH-BI2XUSD", status: "unconfigured", prefundedPrincipal: null, outstandingAdvance: null,
    remainingPrincipal: null, heldSurplus: null, totalAvailable: null, lastActivityAt: null },
];
const requestId = "0430acdb-0430-4030-a030-0430acdb0430";
const useAdmin = (role = "Super Admin") => setSession({token: "isolated-only", user: { role, loginId: "synthetic-lab", name: "", email: "", phone: "" }});

describe("isolated first Treasury allocation", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const refresh = vi.fn();

  beforeEach(() => {
    useAdmin();
    sessionStorage.clear();
    vi.stubEnv("VITE_AUTH_API_URL", "http://127.0.0.1:18081");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "1");
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: vi.fn(() => requestId) });
    refresh.mockReset();
    fetchMock.mockReset().mockImplementation(async (_path, options) => Response.json({
      ...JSON.parse(String(options?.body)), status: "allocated", replayed: false,
    }));
  });
  afterEach(() => {
    clearSession();
    sessionStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function openReview() {
    fireEvent.change(screen.getByRole("combobox", { name: "Contract" }), { target: { value: "ETH-BI2XUSD" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Amount (BI2XUSD)" }), { target: { value: "40.000001" } });
    fireEvent.click(screen.getByRole("button", { name: "Review Treasury allocation" }));
    expect(screen.getByText(/Confirm moving/)).toHaveTextContent("40.000001 BI2XUSD from lab Treasury to ETH-BI2XUSD");
    expect(fetchMock).not.toHaveBeenCalled();
  }

  it("requires explicit review and confirm and sends exactly one credential-scoped POST for an unconfigured contract", async () => {
    render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    const el = screen.getByRole("combobox", { name: "Contract" });
    expect(within(el).queryByRole("option", { name: "BTC-BI2XUSD" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review Treasury allocation" })).toBeDisabled();
    openReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Treasury allocation" }));
    const receipt = await screen.findByRole("status", { name: "Confirmed Treasury allocation" });
    expect(receipt).toHaveTextContent("Allocated 40.000001 BI2XUSD from Treasury to ETH-BI2XUSD.");
    expect(receipt).toHaveTextContent(requestId);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:18081/admin/futures-v2/ordinary-clearing/treasury-allocations");
    expect(opts).toMatchObject({method: "POST", credentials: "omit", redirect: "error", cache: "no-store"});
    expect(new Headers(opts?.headers).get("Authorization")).toBe("Bearer isolated-only");
    expect(JSON.parse(String(opts?.body))).toEqual({ requestId, symbol: "ETH-BI2XUSD", amount: "40.000001" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(treasuryIntentStorageKey()!)).toBeNull();
  });

  it("never exposes allocations with only the read flag, remote URL, ordinary role or no choices", () => {
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "0");
    const view = render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    expect(screen.queryByRole("heading", { name: "Allocate from lab Treasury" })).not.toBeInTheDocument();
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_TREASURY_ALLOCATE", "1");
    vi.stubEnv("VITE_AUTH_API_URL", "https://example.invalid");
    view.rerender(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    expect(screen.queryByRole("heading", { name: "Allocate from lab Treasury" })).not.toBeInTheDocument();
    vi.stubEnv("VITE_AUTH_API_URL", "http://127.0.0.1:18081");
    useAdmin("Trader");
    view.rerender(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    expect(screen.queryByRole("heading", { name: "Allocate from lab Treasury" })).not.toBeInTheDocument();
    useAdmin();
    view.rerender(<LabTreasuryAllocation rows={rows.slice(0, 1)} refresh={refresh} />);
    expect(screen.getByText(/No unconfigured contracts/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Review/ })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the same ID and exact payload through ambiguous network error, reload, rejected retry, then confirming replay", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("aborted"));
    const first = render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    openReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Treasury allocation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/not confirmed/);
    expect(refresh).not.toHaveBeenCalled();
    first.unmount();
    const reviewed = render(<LabTreasuryAllocation rows={rows.slice(0, 1)} refresh={refresh} />);
    expect(screen.getByText(requestId)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledOnce(); // Reload has no auto-resend.
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    fireEvent.click(screen.getByRole("button", { name: "Retry same allocation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/disabled.*not confirmed/);
    expect(sessionStorage.getItem(treasuryIntentStorageKey()!)).toContain(requestId);
    fetchMock.mockImplementationOnce(async (_path, opts) => Response.json({
      ...JSON.parse(String(opts?.body)), status: "allocated", replayed: true,
    }));
    fireEvent.click(screen.getByRole("button", { name: "Retry same allocation" }));
    expect(await screen.findByRole("status", { name: "Confirmed Treasury allocation" })).toHaveTextContent("Previously committed; no second movement.");
    expect(fetchMock.mock.calls.map((args) => args[1]?.body)).toEqual(Array(3).fill(fetchMock.mock.calls[0][1]?.body));
    expect(refresh).toHaveBeenCalledOnce();
    reviewed.unmount();
  });

  it.each([[409, /may be insufficient/], [404, /disabled/], [403, /Super Admin/]] as const)(
    "handles a definitive initial HTTP %s without a receipt or ghost pending allocation",
    async (status, message) => {
      fetchMock.mockResolvedValueOnce(new Response("private gateway body", {status}));
      render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
      openReview();
      fireEvent.click(screen.getByRole("button", { name: "Confirm Treasury allocation" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.queryByRole("button", {name: "Retry same allocation"})).not.toBeInTheDocument();
      expect(refresh).not.toHaveBeenCalled();
      expect(sessionStorage.getItem(treasuryIntentStorageKey()!)).toBeNull();
    },
  );

  it("rejects a mismatched successful receipt and never refreshes a false balance", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ requestId, symbol: "ETH-BI2XUSD",
      amount: "41.000000", status: "allocated", replayed: false }));
    render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    openReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Treasury allocation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/receipt could not be verified/);
    expect(screen.getByRole("button", { name: "Retry same allocation" })).toBeEnabled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("denies unsafe storage and prevents double-confirming a pending request", async () => {
    const original = Storage.prototype.setItem;
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(k, v) {
      if (k === treasuryIntentStorageKey()) throw new Error("blocked storage");
      original.call(this, k, v);
    });
    render(<LabTreasuryAllocation rows={rows} refresh={refresh} />);
    openReview();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Treasury allocation" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing was sent");
    expect(fetchMock).not.toHaveBeenCalled();
    blocked.mockRestore();
    fetchMock.mockReturnValueOnce(new Promise(() => undefined));
    const confirm = screen.getByRole("button", { name: "Confirm Treasury allocation" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Retry same allocation" })).toBeDisabled();
  });

  it("allows exact ledger precision only and rejects zero, negatives, exponents and raw overflow", () => {
    expect(exactTreasuryAmount("0.01")).toBe("0.010000");
    expect(exactTreasuryAmount("9223372036854.775807")).toBe("9223372036854.775807");
    for (const bad of ["", "0", "0.000000", "-1", "1e2", "1,000", "1.0000001", "0001", "9223372036854.775808"]) {
      expect(exactTreasuryAmount(bad)).toBeNull();
    }
  });
});
