import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { submitAttachedOrder, submitOrder, type SubmitOrderParams } from "./apiClient";
import { estimateBudgetNotional, estimateBudgetQuantity } from "./budgetOrder";

// Each "tab" is a separate module instance (vi.resetModules) sharing one
// localStorage and one fake navigator.locks, mirroring same-profile tabs.
type Lib = typeof import("./orderIntent");
type Api = typeof import("./apiClient");

function makeLocks() {
  let held = false;
  const waiters: Array<() => void> = [];
  const acquire = async () => {
    if (!held) {
      held = true;
      return;
    }
    await new Promise<void>((r) => waiters.push(r));
  };
  const release = () => {
    const next = waiters.shift();
    if (next) next();
    else held = false;
  };
  return {
    request: async (_name: string, a: unknown, b?: unknown) => {
      const opts = typeof a === "function" ? {} : (a as { ifAvailable?: boolean });
      const cb = (typeof a === "function" ? a : b) as (lock: unknown) => Promise<unknown>;
      if (opts.ifAvailable && held) return cb(null);
      await acquire();
      try {
        return await cb({});
      } finally {
        release();
      }
    },
  };
}

async function tab(): Promise<{ lib: Lib; api: Api }> {
  vi.resetModules();
  return { lib: await import("./orderIntent"), api: await import("./apiClient") };
}

const FP = { kind: "place", symbol: "BTC-BI2XUSD", side: "BUY", qty: "1" };
const FP2 = { kind: "place", symbol: "BTC-BI2XUSD", side: "SELL", qty: "1" };

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("navigator", { locks: makeLocks() });
});
afterEach(() => vi.unstubAllGlobals());

describe("classifySubmitError", () => {
  it("keeps the intent for pending, unknown, network and 5xx outcomes", async () => {
    const { lib, api } = await tab();
    expect(lib.classifySubmitError(new api.ApiError(409, "p", undefined, "client_order_pending"))).toBe("ambiguous");
    expect(lib.classifySubmitError(new api.ApiError(409, "unknown"))).toBe("ambiguous");
    expect(lib.classifySubmitError(new api.ApiError(0, "network"))).toBe("ambiguous");
    expect(lib.classifySubmitError(new api.ApiError(503, "down"))).toBe("ambiguous");
    expect(lib.classifySubmitError(new api.ApiError(429, "slow"))).toBe("ambiguous");
  });

  it("clears only on a proven rejection, and keeps a conflict", async () => {
    const { lib, api } = await tab();
    expect(lib.classifySubmitError(new api.ApiError(400, "x", undefined, "order_rejected"))).toBe("rejected");
    expect(lib.classifySubmitError(new api.ApiError(409, "x", undefined, "client_order_conflict"))).toBe("conflict");
  });
});

describe("submitWithIntent", () => {
  it("keeps the ID after a lost response and reuses it on explicit retry", async () => {
    const { lib, api } = await tab();
    const seen: string[] = [];
    await expect(lib.submitWithIntent(FP, async (id) => { seen.push(id); throw new api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(api.ApiError);
    await lib.submitWithIntent(FP, async (id) => { seen.push(id); return "ok"; }, { retry: true });
    expect(seen[1]).toBe(seen[0]);
    expect(lib.listUnresolvedIntents()).toHaveLength(0);
  });

  it("survives a reload: a fresh module instance sees the stored intent and retry reuses its ID", async () => {
    const first = await tab();
    const seen: string[] = [];
    await expect(first.lib.submitWithIntent(FP, async (id) => { seen.push(id); throw new first.api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(first.api.ApiError);
    const reloaded = await tab();
    expect(reloaded.lib.listUnresolvedIntents()).toEqual([expect.objectContaining({ state: "ambiguous", id: seen[0] })]);
    await reloaded.lib.submitWithIntent(FP, async (id) => { seen.push(id); return "ok"; }, { retry: true });
    expect(seen[1]).toBe(seen[0]);
  });

  it("transitions from pending to a known outcome on retry", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(409, "p", undefined, "client_order_pending"); })).rejects.toBeInstanceOf(api.ApiError);
    expect(lib.listUnresolvedIntents()[0].state).toBe("ambiguous");
    await lib.submitWithIntent(FP, async () => "filled", { retry: true });
    expect(lib.listUnresolvedIntents()).toHaveLength(0);
  });

  it("clears on a proven rejection so the next attempt gets a new ID", async () => {
    const { lib, api } = await tab();
    const seen: string[] = [];
    await expect(lib.submitWithIntent(FP, async (id) => { seen.push(id); throw new api.ApiError(400, "x", undefined, "order_rejected"); })).rejects.toBeInstanceOf(api.ApiError);
    await lib.submitWithIntent(FP, async (id) => { seen.push(id); return "ok"; });
    expect(seen[0]).not.toBe(seen[1]);
  });

  it("keeps an earlier unresolved intent when a later retry is rejected", async () => {
    const { lib, api } = await tab();
    const seen: string[] = [];
    await expect(lib.submitWithIntent(FP, async (id) => { seen.push(id); throw new api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(api.ApiError);
    // The retry is rejected, but that does not prove the first submission failed.
    await expect(lib.submitWithIntent(FP, async (id) => { seen.push(id); throw new api.ApiError(400, "x", undefined, "order_rejected"); }, { retry: true })).rejects.toBeInstanceOf(api.ApiError);
    const left = lib.listUnresolvedIntents();
    expect(left).toHaveLength(1);
    expect(left[0].id).toBe(seen[0]);
    // Still blocked: a new ID cannot bypass the unresolved first attempt.
    await expect(lib.submitWithIntent(FP, async () => "ok")).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
  });

  it("keeps the intent when a pending first attempt is followed by a conflict", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(503, "p", undefined, "client_order_pending"); })).rejects.toBeInstanceOf(api.ApiError);
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(409, "c", undefined, "client_order_conflict"); }, { retry: true })).rejects.toBeInstanceOf(api.ApiError);
    expect(lib.listUnresolvedIntents()[0].state).toBe("conflict");
  });

  it("keeps a conflict and blocks it: it is never retryable and blocks other orders", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(409, "c", undefined, "client_order_conflict"); })).rejects.toBeInstanceOf(api.ApiError);
    expect(lib.listUnresolvedIntents()[0].state).toBe("conflict");
    const submit = vi.fn(async () => "ok");
    await expect(lib.submitWithIntent(FP, submit, { retry: true })).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    await expect(lib.submitWithIntent(FP2, submit)).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    expect(submit).not.toHaveBeenCalled();
  });

  it("refuses a fresh identical action and a different order while one is unresolved, without sending", async () => {
    const { lib, api } = await tab();
    const submit = vi.fn(async () => { throw new api.ApiError(0, "lost"); });
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(api.ApiError);
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    await expect(lib.submitWithIntent(FP2, submit)).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("gives a deliberate new identical order a new ID after the earlier one succeeded", async () => {
    const { lib } = await tab();
    const seen: string[] = [];
    await lib.submitWithIntent(FP, async (id) => { seen.push(id); return "ok"; });
    await lib.submitWithIntent(FP, async (id) => { seen.push(id); return "ok"; });
    expect(seen[0]).not.toBe(seen[1]);
  });

  it("two tabs: only one sends; the other is refused as busy rather than queued", async () => {
    const a = await tab();
    const b = await tab();
    const submit = vi.fn(() => new Promise<string>((r) => setTimeout(() => r("ok"), 5)));
    const results = await Promise.allSettled([
      a.lib.submitWithIntent(FP, submit),
      b.lib.submitWithIntent(FP, submit),
    ]);
    expect(submit).toHaveBeenCalledTimes(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(b.lib.IntentBusyError);
  });

  it("fails closed when navigator.locks is unavailable, without sending", async () => {
    vi.stubGlobal("navigator", {});
    const { lib } = await tab();
    const submit = vi.fn(async () => "ok");
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(lib.IntentStorageError);
    expect(submit).not.toHaveBeenCalled();
  });

  it("fails closed when the intent cannot be recorded, without sending", async () => {
    const { lib } = await tab();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    const submit = vi.fn(async () => "ok");
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(lib.IntentStorageError);
    expect(submit).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("dismissal keeps an audit record, does not claim the order was cancelled, and unblocks new orders", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(api.ApiError);
    const [intent] = lib.listUnresolvedIntents();
    await lib.dismissIntent(intent.key);
    const audit = lib.listDismissedIntents();
    expect(audit).toEqual([
      expect.objectContaining({ id: intent.id, key: intent.key, state: "ambiguous", note: expect.stringContaining("NOT confirmed") }),
    ]);
    await expect(lib.submitWithIntent(FP, async () => "ok")).resolves.toBe("ok");
  });

  it("keeps the unresolved entry when the audit record cannot be written (fail closed)", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP, async () => { throw new api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(api.ApiError);
    const [intent] = lib.listUnresolvedIntents();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    await expect(lib.dismissIntent(intent.key)).rejects.toBeInstanceOf(lib.IntentStorageError);
    spy.mockRestore();
    expect(lib.listUnresolvedIntents()).toEqual([expect.objectContaining({ id: intent.id })]);
    expect(lib.listDismissedIntents()).toEqual([]);
  });

  it("imports a legacy unresolved map as dismiss-only entries", async () => {
    const { lib } = await tab();
    localStorage.setItem("bitdx.pendingOrderIntent", JSON.stringify({ oldfp: { id: "legacy-1", at: 5 } }));
    const list = lib.listUnresolvedIntents();
    expect(list).toEqual([expect.objectContaining({ id: "legacy-1", kind: "legacy", state: "ambiguous" })]);
    expect(lib.isRetryable(list[0])).toBe(false);
    expect(localStorage.getItem("bitdx.pendingOrderIntent")).toBeNull();
  });

  it("fails closed on corrupt legacy data and keeps the old key", async () => {
    const { lib } = await tab();
    localStorage.setItem("bitdx.pendingOrderIntent", "{not json");
    const submit = vi.fn(async () => "ok");
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(lib.IntentStorageError);
    expect(submit).not.toHaveBeenCalled();
    expect(localStorage.getItem("bitdx.pendingOrderIntent")).toBe("{not json");
  });
});

/** A separate browser profile: its own localStorage and its own lock manager. */
function makeContext(opts: { locks: boolean }) {
  const data = new Map<string, string>();
  const store = {
    getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size;
    },
  };
  return {
    enter: () => {
      vi.stubGlobal("localStorage", store);
      vi.stubGlobal("navigator", opts.locks ? { locks: makeLocks() } : {});
    },
  };
}

describe("separate browser contexts", () => {
  it("a second profile does not see the first profile's unresolved intent (limitation: server must dedupe)", async () => {
    const a = makeContext({ locks: true });
    const b = makeContext({ locks: true });
    a.enter();
    const tabA = await tab();
    await expect(tabA.lib.submitWithIntent(FP, async () => { throw new tabA.api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(tabA.api.ApiError);
    b.enter();
    const tabB = await tab();
    expect(tabB.lib.listUnresolvedIntents()).toEqual([]);
    await expect(tabB.lib.submitWithIntent(FP, async () => "ok")).resolves.toBe("ok");
  });

  it("a profile without Web Locks fails closed and sends nothing, even with an empty store", async () => {
    makeContext({ locks: false }).enter();
    const { lib } = await tab();
    const submit = vi.fn(async () => "ok");
    await expect(lib.submitWithIntent(FP, submit)).rejects.toBeInstanceOf(lib.IntentStorageError);
    expect(submit).not.toHaveBeenCalled();
  });

  it("a profile without Web Locks cannot dismiss an intent as a bypass", async () => {
    makeContext({ locks: true }).enter();
    const tabA = await tab();
    await expect(tabA.lib.submitWithIntent(FP, async () => { throw new tabA.api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(tabA.api.ApiError);
    const [intent] = tabA.lib.listUnresolvedIntents();
    vi.stubGlobal("navigator", {});
    const tabB = await tab();
    await expect(tabB.lib.dismissIntent(intent.key)).rejects.toBeInstanceOf(tabB.lib.IntentStorageError);
    expect(tabB.lib.listUnresolvedIntents()).toEqual([expect.objectContaining({ key: intent.key })]);
  });
});

describe("cancelAndReplace", () => {
  const fp = { kind: "modify", cancelled: "o1", qty: "2" };

  it("does not replace after a lost cancel; retry cancels once more and replaces once", async () => {
    const { lib, api } = await tab();
    const cancel = vi.fn()
      .mockRejectedValueOnce(new api.ApiError(0, "lost"))
      .mockResolvedValueOnce({});
    const replace = vi.fn(async () => "replaced");
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(api.ApiError);
    expect(replace).not.toHaveBeenCalled();
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace, { retry: true })).resolves.toBe("replaced");
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("never cancels again after a proven cancel, even when the replacement was uncertain", async () => {
    const { lib, api } = await tab();
    const cancel = vi.fn(async () => ({}));
    const ids: string[] = [];
    const replace = vi.fn(async (id: string) => {
      ids.push(id);
      if (ids.length === 1) throw new api.ApiError(0, "lost");
      return "replaced";
    });
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(api.ApiError);
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace, { retry: true })).resolves.toBe("replaced");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(ids[0]).toBe(ids[1]);
  });

  it("keeps a lost cancel unresolved when the retry is proven rejected", async () => {
    const { lib, api } = await tab();
    const cancel = vi.fn()
      .mockRejectedValueOnce(new api.ApiError(0, "lost"))
      .mockRejectedValueOnce(new api.ApiError(403, "not your order"));
    const replace = vi.fn(async () => "replaced");
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(api.ApiError);
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace, { retry: true })).rejects.toBeInstanceOf(api.ApiError);
    expect(replace).not.toHaveBeenCalled();
    expect(lib.listUnresolvedIntents()).toEqual([expect.objectContaining({ id: "o1" })]);
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
  });

  it("places no replacement when the order is no longer open (already filled)", async () => {
    const { lib, api } = await tab();
    const cancel = vi.fn(async () => { throw new api.ApiError(404, "order not open", undefined, "order_not_open"); });
    const replace = vi.fn(async () => "replaced");
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(api.ApiError);
    expect(replace).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });

  it("checks the replacement is not blocked before cancelling", async () => {
    const { lib, api } = await tab();
    await expect(lib.submitWithIntent(FP2, async () => { throw new api.ApiError(0, "lost"); })).rejects.toBeInstanceOf(api.ApiError);
    const cancel = vi.fn(async () => ({}));
    await expect(lib.cancelAndReplace("o1", fp, cancel, async () => "replaced")).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("refuses a fresh modify while the previous replacement is unresolved", async () => {
    const { lib, api } = await tab();
    const cancel = vi.fn(async () => ({}));
    const replace = vi.fn(async () => { throw new api.ApiError(0, "lost"); });
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(api.ApiError);
    await expect(lib.cancelAndReplace("o1", fp, cancel, replace)).rejects.toBeInstanceOf(lib.IntentUnresolvedError);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(1);
  });
});

describe("budget estimate", () => {
  it("matches the engine example at 50k and 55k", () => {
    expect(estimateBudgetNotional(10, 10, 0.001)).toBeCloseTo(99.0099, 3);
    expect(estimateBudgetQuantity(10, 50000, 10, 0.001, 0.000001)).toBe(0.00198);
    expect(estimateBudgetQuantity(10, 55000, 10, 0.001, 0.000001)).toBe(0.0018);
  });

  it("floors to the lot size and returns 0 for invalid inputs", () => {
    expect(estimateBudgetQuantity(10, 50000, 10, 0.001, 0.001)).toBe(0.001);
    expect(estimateBudgetQuantity(0, 50000, 10, 0.001, 0.000001)).toBe(0);
    expect(estimateBudgetQuantity(10, 0, 10, 0.001, 0.000001)).toBe(0);
  });
});

describe("submitOrder budget and ID fields", () => {
  const budgetParams: SubmitOrderParams = {
    account: "acct", symbol: "BTC-BI2XUSD", market: "FUTURES", side: "BUY",
    type: "MARKET", qty: "", budget: "10", leverage: 10, marginMode: "ISOLATED",
  };
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      text: async () => JSON.stringify({ orderId: "o1", status: "FILLED", filled: "0", trades: 0 }),
    });
    vi.stubGlobal("fetch", fetchSpy);
  });

  it("sends budget and clientOrderId, without account", async () => {
    await submitOrder({ ...budgetParams, clientOrderId: "abc-1" });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ budget: "10", clientOrderId: "abc-1", qty: "", leverage: 10 });
    expect(body).not.toHaveProperty("account");
  });

  it("rejects an invalid client order ID and a budget combined with qty, without sending", () => {
    expect(() => submitOrder({ ...budgetParams, clientOrderId: "bad id!" })).toThrow();
    expect(() => submitOrder({ ...budgetParams, qty: "1" })).toThrow(/must not also specify qty/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a budget on an attached order and sends no request", () => {
    const tp = { ...budgetParams, type: "LIMIT" as const, price: "60000", qty: "1", budget: undefined };
    expect(() => submitAttachedOrder(budgetParams, tp)).toThrow(/cannot be attached/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("puts the ID on the parent only, not on attached legs", async () => {
    const parent = { ...budgetParams, budget: undefined, qty: "1", type: "LIMIT" as const, price: "50000", clientOrderId: "parent-1" };
    const tp = { ...parent, side: "SELL" as const, price: "60000", clientOrderId: "leg-1" };
    await submitAttachedOrder(parent, tp);
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.parent.clientOrderId).toBe("parent-1");
    expect(body.takeProfit).not.toHaveProperty("clientOrderId");
  });
});

describe("attached order intent", () => {
  it("stores the exact parent and exits and reuses the parent ID after a lost response", async () => {
    const attempt = await tab();
    const { submitAttachedWithIntent } = await import("./attachedOrderIntent");
    const parent = { symbol: "BTC-USDC", market: "FUTURES", side: "BUY", qty: "1", type: "LIMIT", price: "100" } as const;
    const tp = { ...parent, side: "SELL", price: "110" } as const;
    const sl = { ...parent, side: "SELL", type: "STOP", stopPrice: "90" } as const;
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ orderId: "one", filled: "1" }) });
    vi.stubGlobal("fetch", fetchSpy);
    await expect(submitAttachedWithIntent("account", parent, tp, sl)).rejects.toBeInstanceOf(attempt.api.ApiError);
    const [pending] = attempt.lib.listUnresolvedIntents();
    expect(pending.kind).toBe("attached");
    expect(attempt.lib.isRetryable(pending)).toBe(true);
    expect(pending.fingerprint).toEqual({ kind: "attached", account: "account", parent, takeProfit: tp, stopLoss: sl });

    const retry = await tab();
    const reloaded = await import("./attachedOrderIntent");
    await reloaded.submitAttachedWithIntent("account", parent, tp, sl, { retry: true });
    const first = JSON.parse(String(fetchSpy.mock.calls[0][1].body));
    const second = JSON.parse(String(fetchSpy.mock.calls[1][1].body));
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/trade\/attached-order$/);
    expect(second).toEqual(first);
    expect(second.parent.clientOrderId).toBe(pending.id);
    expect(second.takeProfit).not.toHaveProperty("clientOrderId");
    expect(second.stopLoss).not.toHaveProperty("clientOrderId");
    expect(retry.lib.listUnresolvedIntents()).toHaveLength(0);
  });

  it("rejects wrong-side, equal, and invalid target prices for both directions", async () => {
    const { protectionTargetError } = await import("./attachedOrderIntent");
    expect(protectionTargetError("buy", 100, "110", "90")).toBe("");
    expect(protectionTargetError("sell", 100, "90", "110")).toBe("");
    expect(protectionTargetError("buy", 100, "100")).toMatch(/above/i);
    expect(protectionTargetError("buy", 100, undefined, "110")).toMatch(/below/i);
    expect(protectionTargetError("sell", 100, "110")).toMatch(/below/i);
    expect(protectionTargetError("sell", 100, undefined, "90")).toMatch(/above/i);
    expect(protectionTargetError("buy", 100, "NaN")).toMatch(/positive/i);
  });
});

it("distinguishes queued protection from a missing leg after a fill", async () => {
  const { protectionFeedback } = await import("./attachedOrderIntent");
  const response = { orderId: "one", status: "OPEN", filled: "0", trades: 0, protectionPending: true };
  expect(protectionFeedback(response, true, true)).toEqual({ pending: true, missing: [] });
  expect(protectionFeedback({ ...response, filled: "1" }, true, true)).toEqual({ pending: true, missing: [] });
  expect(protectionFeedback({ ...response, protectionPending: false }, true, false)).toEqual({
    pending: false, missing: ["Take Profit"],
  });
  expect(protectionFeedback({ ...response, filled: "1", takeProfitId: "tp" }, true, true)).toEqual({
    pending: false, missing: ["Stop Loss"],
  });
});
