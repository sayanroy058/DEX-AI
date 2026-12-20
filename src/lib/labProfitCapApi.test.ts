import { afterEach, describe, expect, it, vi } from "vitest";
import { capRateToPercent, getLabProfitCap, percentToCapRate, setLabProfitCap } from "./labProfitCapApi";

const va = vi.hoisted(() => ({ header: vi.fn() }));
vi.mock("@/lib/Auth", () => ({ authHeader: va.header }));

describe("lab profit cap rate contract", () => {
  it.each([["0", "0"], ["20", "0.2"], ["0.000001", "0.00000001"], ["99.999999", "0.99999999"], ["100", "1"]])(
    "converts %s percent to exact fractional %s and back", (pct, rate) => {
      expect(percentToCapRate(pct)).toBe(rate);
      expect(capRateToPercent(rate)).toBe(pct);
    },
  );
  it.each(["", "-0.1", "100.000001", "1e1", "0.0000001"])("rejects invalid percent %s", percent => {
    expect(percentToCapRate(percent)).toBeNull();
  });
});

describe("isolated lab transport boundary", () => {
  const sandbox = (endpoint: string) => {
    vi.stubEnv("DEV", true);
    vi.stubEnv("VITE_BITDX_ISOLATED_LAB_ADMIN", "1");
    vi.stubEnv("VITE_AUTH_API_URL", endpoint);
    vi.stubGlobal("window", { location: { origin: "http://127.0.0.1:30719" } });
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    va.header.mockReset();
  });

  it("never sends a request with a nonloopback gateway or production build", async () => {
    sandbox("https://api.bitdx.me");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(getLabProfitCap()).rejects.toMatchObject({ status: 404 });
    vi.stubEnv("VITE_AUTH_API_URL", "http://127.0.0.1:18081");
    vi.stubEnv("DEV", false);
    await expect(getLabProfitCap()).rejects.toMatchObject({ status: 404 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses only a bearer, an exact JSON body and never opts in to cookies or redirects", async () => {
    sandbox("http://127.0.0.1:18081");
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({version: 2, enabled: false, capRate: "0.25"})));
    vi.stubGlobal("fetch", fetch);
    va.header.mockReturnValue({});
    await expect(getLabProfitCap()).rejects.toMatchObject({ status: 401 });
    expect(fetch).not.toHaveBeenCalled();
    va.header.mockReturnValue({ Authorization: "Bearer isolated-fixture" });
    const next = await setLabProfitCap(1, "0.25", "fixture-id");
    expect(next.version).toBe(2);
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:18081/admin/isolated-lab/profit-cap", expect.objectContaining({
      credentials: "omit", redirect: "error", cache: "no-store", method: "PUT",
      body: '{"expectedVersion":1,"capRate":"0.25","requestId":"fixture-id"}',
    }));
    expect(fetch.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer isolated-fixture");
  });
});
