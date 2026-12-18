import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createBI2XDatafeed } from "./bi2xDatafeed";
import { clearCandleCache, writeCandles } from "./candleCache";

function mockFetchJSON(body: unknown, ok = true, status = 200) {
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: () => Promise.resolve(body),
  });
}

describe("createBI2XDatafeed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearCandleCache();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("resolveSymbol resolves BI2X with a 5-decimal pricescale", async () => {
    const df = createBI2XDatafeed();
    const resolved = await new Promise((resolve, reject) => {
      df.resolveSymbol("BI2X", resolve, reject);
      vi.runAllTimers();
    });
    expect(resolved).toMatchObject({
      name: "BI2X",
      ticker: "BI2X",
      pricescale: 100000, // 5 decimal places, matching the feed's own /symbols response
      type: "crypto",
    });
  });

  it("resolveSymbol rejects an empty symbol name", async () => {
    const df = createBI2XDatafeed();
    const err = await new Promise((resolve) => {
      df.resolveSymbol("", () => {}, resolve);
      vi.runAllTimers();
    });
    expect(err).toBe("invalid symbol");
  });

  it("getBars requests the feed's own 'D' resolution code, not our 'D'", async () => {
    const fetchMock = mockFetchJSON({ s: "ok", t: [1000], o: [1], h: [1.1], l: [0.9], c: [1.05], v: [10] });
    vi.stubGlobal("fetch", fetchMock);

    const df = createBI2XDatafeed();
    await new Promise<void>((resolve, reject) => {
      df.getBars(
        {} as any,
        "D",
        { from: 0, to: 1000, countBack: 10, firstDataRequest: true },
        () => resolve(),
        (e) => reject(new Error(e))
      );
    });

    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl).toContain("resolution=1D");
    expect(calledUrl).not.toContain("resolution=D&"); // must be translated, not passed through raw
  });

  it("getBars converts unix-second bar times to milliseconds", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchJSON({ s: "ok", t: [1789156800], o: [3.1], h: [3.2], l: [3.0], c: [3.15], v: [5] })
    );

    const df = createBI2XDatafeed();
    const bars = await new Promise<any[]>((resolve, reject) => {
      df.getBars(
        {} as any,
        "1",
        { from: 0, to: 1789156801, countBack: 10, firstDataRequest: true },
        (bars) => resolve(bars),
        (e) => reject(new Error(e))
      );
    });

    expect(bars).toHaveLength(1);
    expect(bars[0].time).toBe(1789156800 * 1000);
    expect(bars[0].open).toBe(3.1);
    expect(bars[0].close).toBe(3.15);
  });

  it("getBars reports noData:true on the feed's s:'no_data' envelope, not an error", async () => {
    vi.stubGlobal("fetch", mockFetchJSON({ s: "no_data", nextTime: 1788647843 }));

    const df = createBI2XDatafeed();
    let calledError = false;
    const result = await new Promise<{ noData: boolean }>((resolve) => {
      df.getBars(
        {} as any,
        "1",
        { from: 0, to: 1000, countBack: 10, firstDataRequest: true },
        (_bars, meta) => resolve(meta),
        () => {
          calledError = true;
        }
      );
    });
    expect(result.noData).toBe(true);
    expect(calledError).toBe(false);
  });

  it("getBars surfaces the feed's s:'error' envelope as a real error", async () => {
    vi.stubGlobal("fetch", mockFetchJSON({ s: "error", errmsg: "unsupported resolution: D" }));

    const df = createBI2XDatafeed();
    const err = await new Promise<string>((resolve) => {
      df.getBars(
        {} as any,
        "D",
        { from: 0, to: 1000, countBack: 10, firstDataRequest: true },
        () => {},
        (reason) => resolve(reason)
      );
    });
    expect(err).toBe("unsupported resolution: D");
  });

  it("getBars caps countback at the feed's 5000-bar limit", async () => {
    const fetchMock = mockFetchJSON({ s: "ok", t: [], o: [], h: [], l: [], c: [], v: [] });
    vi.stubGlobal("fetch", fetchMock);

    const df = createBI2XDatafeed();
    await new Promise<void>((resolve, reject) => {
      df.getBars(
        {} as any,
        "1",
        { from: 0, to: 1000, countBack: 999_999, firstDataRequest: true },
        () => resolve(),
        (e) => reject(new Error(e))
      );
    });

    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl).toContain("countback=5000");
  });

  // Regression test for PERFORMANCE-CODE-REVIEW-FINDINGS.md frontend item
  // #7: subscribeBars' shared poll used to run every 3s unconditionally,
  // even while the chart's tab was backgrounded. It must now stop firing
  // while document.hidden is true and resume (with an immediate tick) the
  // moment visibility returns.
  it("pauses the shared 3s poll while the tab is hidden and resumes on visibility return", async () => {
    const fetchMock = mockFetchJSON({ s: "ok", t: [1000], o: [1], h: [1.1], l: [0.9], c: [1.05], v: [10] });
    vi.stubGlobal("fetch", fetchMock);

    const df = createBI2XDatafeed();
    const guid = "test-pause-resume";
    const onTick = vi.fn();
    df.subscribeBars({} as any, "1", onTick, guid);

    // Initial subscribeBars tick fires immediately (microtask), before any
    // fake-timer advance.
    await vi.runOnlyPendingTimersAsync();
    const callsAfterSubscribe = fetchMock.mock.calls.length;
    expect(callsAfterSubscribe).toBeGreaterThan(0);

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));

    // Advance well past several would-be poll intervals; no new fetch calls
    // should happen while hidden.
    await vi.advanceTimersByTimeAsync(3000 * 5);
    expect(fetchMock.mock.calls.length).toBe(callsAfterSubscribe);

    // Returning to visible fires an immediate tick and resumes the interval.
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.runOnlyPendingTimersAsync();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterSubscribe);

    df.unsubscribeBars(guid);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });

  it("getBars serves cached candles instantly on a repeat first load, then refreshes in the background", async () => {
    const first = mockFetchJSON({ s: "ok", t: [100, 160], o: [1, 2], h: [1, 2], l: [1, 2], c: [1, 2], v: [1, 1] });
    vi.stubGlobal("fetch", first);
    const df = createBI2XDatafeed();
    const params = { from: 0, to: 1000, countBack: 10, firstDataRequest: true };
    await new Promise<any[]>((resolve, reject) => df.getBars({} as any, "1", params, resolve, (e) => reject(new Error(e))));

    // Second load: the network now returns an extra, newer bar.
    const second = mockFetchJSON({ s: "ok", t: [100, 160, 220], o: [1, 2, 3], h: [1, 2, 3], l: [1, 2, 3], c: [1, 2, 3], v: [1, 1, 1] });
    vi.stubGlobal("fetch", second);
    const cachedBars = await new Promise<any[]>((resolve, reject) => df.getBars({} as any, "1", params, resolve, (e) => reject(new Error(e))));
    expect(cachedBars.map((b) => b.time)).toEqual([100_000, 160_000]); // from cache, not the new response

    // The chart subscribes right after; the background refresh's newer bars are fed in via onTick.
    const ticks: number[] = [];
    df.subscribeBars({} as any, "1", (bar: any) => ticks.push(bar.time), "guid-1");
    await vi.advanceTimersByTimeAsync(10);
    expect(ticks).toContain(220_000);
    df.unsubscribeBars("guid-1");
  });
});

const minute29 = Date.parse("2026-12-18T09:29:00Z") / 1000;
const minute30 = minute29 + 60;
const minute31 = minute30 + 60;

function bars(values: [number, number][]) {
  const p = values.map((row) => row[1]);
  return { s: "ok", t: values.map((row) => row[0]), o: p, h: p, l: p, c: p, v: p.map(() => 1) };
}
function fixtureFetch(history: (to: number, count: number) => unknown) {
  return vi.fn(async (url: string) => {
    const query = new URL(url).searchParams;
    const data = history(Number(query.get("to")), Number(query.get("countback")));
    return { ok: true, status: 200, json: async () => data };
  });
}
function requestHistory(df: ReturnType<typeof createBI2XDatafeed>, to = minute31, countBack = 20) {
  return new Promise<{ time: number; close: number }[]>((resolve, reject) => df.getBars(
    {} as any, "1", { from: 0, to, countBack, firstDataRequest: true },
    resolve, (message) => reject(new Error(message)),
  ));
}
function candle(time: number, price: number) {
  return { time: time * 1000, open: price, high: price, low: price, close: price, volume: 1 };
}

describe("BI2X history and live candles share the chart watermark", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date((minute30 + 21) * 1000));
    clearCandleCache();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reproduces and prevents a future history bar outrunning the live 09:30 candle", async () => {
    const fetch = fixtureFetch((to, count) => {
      if (to >= minute31) return bars([[minute30, 12.23], [minute31, 12.30]]);
      return bars([[minute29, 12.20], [minute30, count === 2 ? 12.23 : 12.22]]);
    });
    vi.stubGlobal("fetch", fetch);
    const df = createBI2XDatafeed();
    try {
      const history = await requestHistory(df);
      expect(new URL(fetch.mock.calls[0][0]).searchParams.get("to")).toBe(String(minute30 + 21));
      expect(history.map((bar) => bar.time)).toEqual([minute29 * 1000, minute30 * 1000]);
      const tick = vi.fn();
      df.subscribeBars({} as any, "1", tick, "future-boundary");
      await vi.advanceTimersByTimeAsync(0);
      expect(tick.mock.calls.map(([b]) => [b.time, b.close])).toEqual([[minute30 * 1000, 12.23]]);
      vi.setSystemTime(new Date(minute31 * 1000));
      await vi.advanceTimersByTimeAsync(3000);
      expect(tick.mock.calls.map(([b]) => b.time)).toEqual([minute30 * 1000, minute31 * 1000]);
    } finally { df.dispose(); }
  });

  it("sorts/deduplicates history, purges a future cached candle, and keeps equal-time live updates", async () => {
    writeCandles("bi2x:1", [candle(minute29, 12.19), candle(minute30, 12.20), candle(minute31, 99)]);
    vi.stubGlobal("fetch", fixtureFetch(() => bars([
      [minute31, 99], [minute30, 12.21], [minute29, 12.19], [minute30, 12.22],
    ])));
    const df = createBI2XDatafeed();
    try {
      const history = await requestHistory(df);
      expect(history.map((bar) => [bar.time, bar.close])).toEqual([[minute29 * 1000, 12.19], [minute30 * 1000, 12.20]]);
      const tick = vi.fn();
      df.subscribeBars({} as any, "1", tick, "clamp-cached");
      await vi.advanceTimersByTimeAsync(0);
      expect(tick.mock.calls.map(([bar]) => [bar.time, bar.close])).toEqual([[minute30 * 1000, 12.22]]);
      expect(await requestHistory(createBI2XDatafeed())).toEqual([candle(minute29, 12.19), candle(minute30, 12.22)]);
    } finally { df.dispose(); }
  });

  it("resets historical corrections and reloads them as history, rather than emitting older ticks", async () => {
    let corrected = false;
    const fetch = fixtureFetch(() => bars([[minute29, corrected ? 12.19 : 12.20], [minute30, 12.22]]));
    vi.stubGlobal("fetch", fetch);
    const reload = vi.fn();
    const df = createBI2XDatafeed(reload);
    try {
      const history = await requestHistory(df);
      expect(history[0].close).toBe(12.20);
      corrected = true;
      const tick = vi.fn();
      const reset = vi.fn();
      df.subscribeBars({} as any, "1", tick, "corrected-past", reset);
      await vi.advanceTimersByTimeAsync(0);
      expect(tick).not.toHaveBeenCalled();
      expect(reset).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
      const before = fetch.mock.calls.length;
      const fresh = await requestHistory(df);
      expect(fetch.mock.calls.length).toBe(before + 1);
      expect(fresh[0].close).toBe(12.19);
      await vi.advanceTimersByTimeAsync(3000);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally { df.dispose(); }
  });

  it("does not let a late history refresh rewind a more recent same-bucket update", async () => {
    writeCandles("bi2x:1", [candle(minute29, 12.20), candle(minute30, 12.21)]);
    let finish: (value: unknown) => void = () => {};
    const refreshed = new Promise((resolve) => { finish = resolve; });
    let live = 12.22;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      ok: true,
      json: () => new URL(url).searchParams.get("countback") === "2"
        ? Promise.resolve(bars([[minute29, 12.20], [minute30, live]]))
        : refreshed,
    })));
    const df = createBI2XDatafeed();
    try {
      await requestHistory(df);
      const tick = vi.fn();
      df.subscribeBars({} as any, "1", tick, "same-bucket");
      await vi.advanceTimersByTimeAsync(0);
      live = 12.24;
      await vi.advanceTimersByTimeAsync(3000);
      await Promise.resolve();
      finish(bars([[minute29, 12.20], [minute30, 12.23]]));
      await vi.advanceTimersByTimeAsync(0);
      expect(tick.mock.calls.map(([bar]) => [bar.time, bar.close])).toEqual([
        [minute30 * 1000, 12.22], [minute30 * 1000, 12.24],
      ]);
    } finally { df.dispose(); }
  });

  it("buffers a poll while history is loading and discards late callbacks when the widget is replaced", async () => {
    let release: (value: unknown) => void = () => {};
    const delayed = new Promise((resolve) => { release = resolve; });
    const fetch = vi.fn(async (url: string) => ({
      ok: true,
      json: () => new URL(url).searchParams.get("countback") === "2"
        ? Promise.resolve(bars([[minute30, 12.23]]))
        : delayed,
    }));
    vi.stubGlobal("fetch", fetch);
    const old = createBI2XDatafeed();
    const ended = vi.fn();
    const oldHistory = old.getBars({} as any, "1", { from: 0, to: minute31, countBack: 20, firstDataRequest: true }, ended, ended);
    old.subscribeBars({} as any, "1", ended, "shared-id");
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).not.toHaveBeenCalled();
    old.dispose();
    const next = createBI2XDatafeed();
    try {
      const tick = vi.fn();
      next.subscribeBars({} as any, "1", tick, "shared-id");
      await vi.advanceTimersByTimeAsync(0);
      expect(tick).toHaveBeenCalledTimes(1);
      release(bars([[minute30, 12.22]]));
      await oldHistory;
      expect(ended).not.toHaveBeenCalled();
      expect(tick.mock.calls[0][0].close).toBe(12.23);
    } finally { next.dispose(); }
  });

  it("reloads a gap after a long pause rather than silently skipping intermediate candles", async () => {
    const gapHead = minute31 + 4 * 60;
    vi.stubGlobal("fetch", fixtureFetch((to) => to < minute31
      ? bars([[minute29, 12.20], [minute30, 12.22]])
      : bars([[gapHead - 60, 12.31], [gapHead, 12.32]])));
    const reload = vi.fn();
    const df = createBI2XDatafeed(reload);
    try {
      await requestHistory(df);
      const tick = vi.fn();
      const reset = vi.fn();
      df.subscribeBars({} as any, "1", tick, "missing-minutes", reset);
      await vi.advanceTimersByTimeAsync(0);
      vi.setSystemTime(new Date(gapHead * 1000));
      await vi.advanceTimersByTimeAsync(3000);
      expect(reset).toHaveBeenCalledTimes(1);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(tick).not.toHaveBeenCalled();
    } finally { df.dispose(); }
  });
});
