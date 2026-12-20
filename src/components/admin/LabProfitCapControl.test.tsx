import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LabProfitCapControl } from "./LabProfitCapControl";

const routes = vi.hoisted(() => ({ origin: vi.fn(), read: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/labProfitCapApi", async original => ({
  ...await original<typeof import("@/lib/labProfitCapApi")>(),
  isolatedLabAdminApiOrigin: routes.origin, getLabProfitCap: routes.read, setLabProfitCap: routes.write,
}));

describe("isolated lab recovery cap", () => {
  beforeEach(() => {
    routes.origin.mockReset().mockReturnValue("http://127.0.0.1:18081");
    routes.read.mockReset().mockResolvedValue({ version: 1, enabled: false, capRate: "0.20" });
    routes.write.mockReset().mockResolvedValue({ version: 2, enabled: false, capRate: "0.25" });
  });

  it("doesn't mount or access the route outside isolated lab mode", () => {
    routes.origin.mockReturnValue(null);
    render(<LabProfitCapControl />);
    expect(routes.read).not.toHaveBeenCalled();
    expect(screen.queryByText(/Eligible-profit recovery cap/)).not.toBeInTheDocument();
  });

  it("loads 20%, persists 25% once and adopts the new version without enabling anything", async () => {
    render(<LabProfitCapControl />);
    const input = (await screen.findByDisplayValue("20")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save lab cap" }));
    await screen.findByText(/Saved for future lab incidents/);
    expect(screen.getByText("Policy version 2 · Disabled")).toBeInTheDocument();
    expect(routes.write).toHaveBeenCalledWith(1, "0.25", expect.any(String), expect.any(AbortSignal));
    expect(routes.write).toHaveBeenCalledTimes(1);
  });

  it("shows the exact contract and scopes changes to future windows", async () => {
    routes.read.mockResolvedValue({ version: 1, enabled: false, capRate: "0.20", symbol: "BTC-PERP" });
    routes.write.mockResolvedValue({ version: 2, enabled: false, capRate: "0.25", symbol: "BTC-PERP" });
    render(<LabProfitCapControl />);
    expect(await screen.findByText("Contract: BTC-PERP")).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue("20"), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save lab cap" }));
    expect(await screen.findByText("Saved for future BTC-PERP settlement windows. Existing windows are unchanged.")).toBeInTheDocument();
  });

  it("disables invalid percent and an ordinary or denied account can't write", async () => {
    routes.read.mockRejectedValueOnce(Object.assign(new Error("Only an isolated lab Super Admin can manage this cap."), { status: 403 }));
    const view = render(<LabProfitCapControl />);
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Save lab cap" })).toBeDisabled();
    expect(routes.write).not.toHaveBeenCalled();
    view.unmount();
    render(<LabProfitCapControl />);
    const input = await screen.findByDisplayValue("20");
    fireEvent.change(input, { target: { value: "101" } });
    expect(screen.getByRole("button", { name: "Save lab cap" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "0.1234567" } });
    expect(screen.getByRole("button", { name: "Save lab cap" })).toBeDisabled();
  });

  it("preserves the request id on retries and requires reload on version conflict", async () => {
    routes.write.mockRejectedValueOnce(new TypeError("Temporary error"));
    routes.write.mockRejectedValueOnce(Object.assign(new Error("Reload the latest version before saving."), { status: 409 }));
    render(<LabProfitCapControl />);
    const input = await screen.findByDisplayValue("20");
    fireEvent.change(input, { target: { value: "25" } });
    const save = screen.getByRole("button", { name: "Save lab cap" });
    fireEvent.click(save);
    await screen.findByText("Temporary error");
    fireEvent.click(save);
    await screen.findByText("Reload the latest version before saving.");
    expect(routes.write.mock.calls[0][2]).toBe(routes.write.mock.calls[1][2]);
    expect(save).toBeDisabled();
    routes.read.mockResolvedValue({ version: 2, enabled: false, capRate: "0.22" });
    fireEvent.click(screen.getByRole("button", { name: "Reload lab cap" }));
    await waitFor(() => expect(input).toHaveValue("22"));
    expect(screen.getByText("Policy version 2 · Disabled")).toBeInTheDocument();
  });
});
