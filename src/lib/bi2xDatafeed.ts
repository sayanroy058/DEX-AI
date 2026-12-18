// A custom datafeed for the licensed TradingView Advanced Charting Library,
// backed by the BI2X data feed's TradingView UDF-compatible endpoints
// (https://bitdx-feed-ez3b.onrender.com/api/datafeed/*).
//
// This mirrors binanceDatafeed.ts's shape (same IDatafeedChartApi/
// IExternalDatafeed-satisfying object, same Bar/PeriodParams types) so
// TradingChart.tsx can plug either one in without changing its own code.
//
// Requests go through OUR backend (VITE_AUTH_API_URL + /bi2x-chart/*), not
// the feed's own domain directly — that server sends no
// Access-Control-Allow-Origin header at all (confirmed via a real preflight
// request, 2026-09-12), so every browser call to it directly is silently
// CORS-blocked. Dex-Backend's BI2XChartProxy (internal/api/bi2xchart.go)
// forwards server-to-server and adds CORS on our own response instead. If
// the feed owner ever adds CORS on their end, BI2X_CHART_BASE_URL below is
// the only line that would need to change back to calling them directly.
//
// A hand-rolled UDF client rather than TradingView's own
// Datafeeds.UDFCompatibleDatafeed wrapper: that wrapper ships as a separate
// bundle (datafeeds/udf/dist/bundle.js) alongside the licensed library and
// isn't currently vendored into public/charting_library/ (see that
// directory's own contents) — adding a second vendored TradingView asset
// for this one asset's chart isn't worth it when the UDF protocol itself is
// simple enough to implement directly against the same interface
// binanceDatafeed.ts already satisfies.

import { normalizeCandles, readCandles, writeCandles } from "./candleCache";

const BI2X_CHART_BASE_URL = (import.meta.env.VITE_AUTH_API_URL ?? "http://localhost:8081") + "/bi2x-chart";

type ResolutionString = string;

interface Bar {
  time: number; // ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

interface PeriodParams {
  from: number; // unix seconds
  to: number; // unix seconds
  countBack: number;
  firstDataRequest: boolean;
}

interface LibrarySymbolInfo {
  name: string;
  ticker: string;
  description: string;
  type: string;
  session: string;
  timezone: string;
  exchange: string;
  listed_exchange: string;
  format: "price";
  pricescale: number;
  minmov: number;
  has_intraday: boolean;
  has_seconds: boolean;
  has_daily: boolean;
  has_weekly_and_monthly: boolean;
  supported_resolutions: ResolutionString[];
  volume_precision: number;
  data_status: "streaming";
}

type OnReadyCallback = (config: {
  supported_resolutions: ResolutionString[];
  supports_marks: boolean;
  supports_timescale_marks: boolean;
  supports_time: boolean;
}) => void;
type ResolveCallback = (symbolInfo: LibrarySymbolInfo) => void;
type ErrorCallback = (reason: string) => void;
type HistoryCallback = (bars: Bar[], meta: { noData: boolean }) => void;
type SubscribeBarsCallback = (bar: Bar) => void;

// The feed's own UDF config (confirmed live 2026-09-12) minus "1D" and the
// four sub-second resolutions ("1S"/"5S"/"15S"/"30S") — this chart's
// resolution picker (TradingChart.tsx's `tf`) only ever offers the same
// minute/hour/day granularities every other pair on this exchange does, so
// those are the only ones mapped below. The feed supports more than this if
// the picker is ever extended to seconds-level bars.
const SUPPORTED_RESOLUTIONS: ResolutionString[] = ["1", "5", "15", "30", "60", "240", "D"];

// Maps OUR resolution strings (used by the chart's timeframe picker and by
// binanceDatafeed.ts) to the feed's own resolution codes. Everything is
// identical except daily: the feed uses "1D", not the bare "D" every other
// TradingView convention (and our own SUPPORTED_RESOLUTIONS above) uses.
function toFeedResolution(resolution: ResolutionString): string {
  return resolution === "D" ? "1D" : resolution;
}

interface UDFHistoryResponse {
  s: "ok" | "no_data" | "error";
  t?: number[]; // unix seconds
  o?: number[];
  h?: number[];
  l?: number[];
  c?: number[];
  v?: number[];
  nextTime?: number;
  errmsg?: string;
}

const POLL_MS = 3_000;
const CACHE_LIMIT = 300;
let observationID = 0;

type Observation = { bars: Bar[]; asOf: number; id: number };
type Subscriber = {
  lastTime: number;
  onTick: SubscribeBarsCallback;
  onResetCacheNeeded?: () => void;
};

type FeedState = {
  historyHead: number;
  waitingForHistory: number;
  refreshAfterReset: boolean;
  records: Map<number, { bar: Bar; asOf: number; id: number }>;
  subscribers: Map<string, Subscriber>;
  pending: Observation[];
};

function normalizeHistory(response: UDFHistoryResponse, asOf: number): Bar[] {
  if (response.s === "no_data") return [];
  if (response.s !== "ok" || !response.t) throw new Error(response.errmsg ?? "bi2x history error");
  // The UDF feed honors a requested future `to`, unlike a true live clock.
  // Cap returned data as well, before it reaches TradingView or localStorage.
  return normalizeCandles(response.t.map((t, i) => ({
    time: t * 1_000,
    open: response.o?.[i] as number,
    high: response.h?.[i] as number,
    low: response.l?.[i] as number,
    close: response.c?.[i] as number,
    volume: response.v?.[i],
  })).filter((bar) => bar.time <= asOf));
}

async function observeHistory(resolution: string, to: number, count: number, signal?: AbortSignal): Promise<Observation> {
  const asOf = to * 1_000;
  const id = ++observationID;
  const query = new URLSearchParams({ symbol: "BI2X", resolution: toFeedResolution(resolution), to: String(to), countback: String(count) });
  const res = await fetch(BI2X_CHART_BASE_URL + "/history?" + query.toString(), { signal });
  if (!res.ok) throw new Error("bi2x chart proxy " + res.status);
  const bars = normalizeHistory(await res.json() as UDFHistoryResponse, asOf);
  return { bars, asOf, id };
}

function sameBar(a: Bar, b: Bar): boolean {
  return a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close && a.volume === b.volume;
}

function remember(state: FeedState, observation: Observation) {
  for (const bar of observation.bars) {
    const prev = state.records.get(bar.time);
    if (!prev || observation.asOf > prev.asOf || (observation.asOf === prev.asOf && observation.id >= prev.id)) {
      state.records.set(bar.time, { bar, asOf: observation.asOf, id: observation.id });
    }
  }
  const ordered = [...state.records.keys()].sort((a, b) => a - b);
  for (const time of ordered.slice(0, -CACHE_LIMIT)) state.records.delete(time);
}

function applyObservation(state: FeedState, resolution: string, packet: Observation, onHistoryChanged?: () => void) {
  if (!packet.bars.length) return;
  if (state.waitingForHistory || state.refreshAfterReset || state.subscribers.size === 0) {
    // A background revalidation can finish before subscribeBars; preserve it
    // until we know the bar TradingView just painted.
    state.pending = [...state.pending, packet].slice(-4);
    return;
  }
  const prior = new Map(state.records);
  remember(state, packet);
  const firstKnown = Math.min(...prior.keys());
  const corrected = new Set<Subscriber>();
  const bucketMs = resolution === "D" ? 86_400_000 : Number(resolution) * 60_000;
  const updates = new Map<Subscriber, Bar[]>();
  for (const sub of state.subscribers.values()) {
    let head = sub.lastTime;
    const ticks: Bar[] = [];
    for (const bar of packet.bars) {
      const stored = state.records.get(bar.time);
      // Ignore a late response that would regress a more recent same-time
      // candle, even if its HTTP request finished last.
      if (stored?.bar !== bar) continue;
      const old = prior.get(bar.time)?.bar;
      const changed = !old || !sameBar(old, bar);
      const canReset = Boolean(sub.onResetCacheNeeded || onHistoryChanged);
      if (bar.time < head) {
        if (canReset && changed && bar.time >= firstKnown) corrected.add(sub);
        continue;
      }
      // Polls only fetch the latest few buckets. After a long interruption
      // missing minutes must be fetched via history instead of skipped.
      if (canReset && head > 0 && bar.time > head + bucketMs) corrected.add(sub);
      if (bar.time > head || changed) ticks.push(bar);
      head = bar.time;
    }
    updates.set(sub, ticks);
  }

  if (corrected.size > 0) {
    writeCandles("bi2x:" + resolution, [...state.records.values()].map((entry) => entry.bar));
    // TradingView cannot accept historical corrections via onTick. Invalidate
    // the affected subscriptions and reload authoritative history instead.
    state.refreshAfterReset = true;
    for (const sub of corrected) sub.onResetCacheNeeded?.();
    onHistoryChanged?.();
  }
  for (const [sub, ticks] of updates) {
    if (corrected.has(sub)) continue;
    for (const bar of ticks) {
      sub.lastTime = bar.time;
      sub.onTick({ ...bar });
    }
  }
}

function flush(state: FeedState, resolution: string, onHistoryChanged?: () => void) {
  if (state.waitingForHistory || state.refreshAfterReset || !state.subscribers.size) return;
  const pending = state.pending.sort((a, b) => a.asOf - b.asOf || a.id - b.id);
  state.pending = [];
  for (const packet of pending) applyObservation(state, resolution, packet, onHistoryChanged);
}

// One poll per resolution shared across chart panes; each pane still has its
// own history and subscriber watermark. A request in flight cannot overlap.
type PollEntry = {
  timer?: ReturnType<typeof setInterval>;
  request?: AbortController;
  listeners: Map<symbol, (packet: Observation) => void>;
  tick: () => Promise<void>;
};
const pollRegistry = new Map<string, PollEntry>();
let visibilityListenerAttached = false;
const visible = () => typeof document === "undefined" || !document.hidden;

function resume(entry: PollEntry) {
  if (!visible() || entry.timer !== undefined) return;
  void entry.tick();
  entry.timer = setInterval(() => void entry.tick(), POLL_MS);
}

function pause(entry: PollEntry) {
  if (entry.timer !== undefined) clearInterval(entry.timer);
  entry.timer = undefined;
  entry.request?.abort();
}

function ensureVisibilityListener(): void {
  if (visibilityListenerAttached || typeof document === "undefined") return;
  visibilityListenerAttached = true;
  document.addEventListener("visibilitychange", () => {
    for (const entry of pollRegistry.values()) {
      if (visible()) resume(entry);
      else pause(entry);
    }
  });
}

function startPolling(resolution: string, listener: (packet: Observation) => void): () => void {
  let entry = pollRegistry.get(resolution);
  if (!entry) {
    const state: PollEntry = { listeners: new Map(), tick: async () => {} };
    state.tick = async () => {
      if (state.request || !visible()) return;
      const request = new AbortController();
      const timeout = setTimeout(() => request.abort(), POLL_MS * 3);
      state.request = request;
      try {
        const packet = await observeHistory(resolution, Math.floor(Date.now() / 1_000), 2, request.signal);
        if (!request.signal.aborted && pollRegistry.get(resolution) === state) {
          state.listeners.forEach((notify) => notify(packet));
        }
      } catch {
        // A transient feed/proxy hiccup is retried on the next scheduled tick.
      } finally {
        clearTimeout(timeout);
        if (state.request === request) state.request = undefined;
      }
    };
    entry = state;
    pollRegistry.set(resolution, entry);
  }
  const key = Symbol();
  entry.listeners.set(key, listener);
  ensureVisibilityListener();
  resume(entry);
  return () => {
    entry.listeners.delete(key);
    if (entry.listeners.size === 0) {
      pause(entry);
      if (pollRegistry.get(resolution) === entry) pollRegistry.delete(resolution);
    }
  };
}

export function createBI2XDatafeed(onHistoryChanged?: () => void) {
  const destroy = new AbortController();
  const states = new Map<string, FeedState>();
  const stops = new Map<string, () => void>();
  const stateFor = (resolution: string) => {
    let state = states.get(resolution);
    if (!state) {
      state = { historyHead: 0, waitingForHistory: 0, refreshAfterReset: false, records: new Map(), subscribers: new Map(), pending: [] };
      states.set(resolution, state);
    }
    return state;
  };

  return {
    dispose() {
      destroy.abort();
      for (const stop of stops.values()) stop();
      stops.clear();
    },

    onReady(callback: OnReadyCallback) {
      setTimeout(() => {
        if (destroy.signal.aborted) return;
        callback({
          supported_resolutions: SUPPORTED_RESOLUTIONS,
          supports_marks: false,
          supports_timescale_marks: false,
          supports_time: true,
        });
      }, 0);
    },

    searchSymbols(): void {
      // Not exposed in the trade UI — the pair is chosen via the exchange's
      // own market selector, same as binanceDatafeed.ts.
    },

    resolveSymbol(symbolName: string, onResolve: ResolveCallback, onError: ErrorCallback) {
      if (!symbolName) {
        onError("invalid symbol");
        return;
      }
      const symbolInfo: LibrarySymbolInfo = {
        name: "BI2X",
        ticker: "BI2X",
        description: "BI2X / BI2XUSD",
        type: "crypto",
        session: "24x7",
        timezone: "UTC",
        exchange: "BITDX",
        listed_exchange: "BITDX",
        format: "price",
        // Matches the feed's own /symbols response (pricescale 100000,
        // tick_size 0.00001) — BI2X trades with 5 decimal places, unlike
        // BTC/ETH's 2 (binanceDatafeed.ts's pricescale 100).
        pricescale: 100000,
        minmov: 1,
        has_intraday: true,
        has_seconds: false,
        has_daily: true,
        has_weekly_and_monthly: false,
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        volume_precision: 2,
        data_status: "streaming",
      };
      setTimeout(() => { if (!destroy.signal.aborted) onResolve(symbolInfo); }, 0);
    },

    async getBars(
      _symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      periodParams: PeriodParams,
      onResult: HistoryCallback,
      onError: ErrorCallback
    ) {
      if (destroy.signal.aborted) return;
      const limit = Math.min(Math.max(periodParams.countBack, 1), 5000);
      // TradingView's history upper bound is exclusive, and on initial load it
      // can round that bound up to the next minute. The upstream does not cap
      // it to now. Sending that future `to` puts TradingView's history head
      // ahead of all real-time polls until the next minute actually starts.
      const to = Math.min(Math.floor(Date.now() / 1_000), Math.floor(periodParams.to) - 1);
      const asOf = to * 1_000;
      const cacheKey = "bi2x:" + resolution;
      const state = stateFor(resolution);
      const publishHistory = (bars: Bar[], origin: Observation) => {
        remember(state, origin);
        if (periodParams.firstDataRequest) {
          state.historyHead = bars.at(-1)?.time ?? 0;
          for (const sub of state.subscribers.values()) sub.lastTime = Math.max(sub.lastTime, state.historyHead);
        }
        onResult(bars.map((bar) => ({ ...bar })), { noData: bars.length === 0 });
      };
      const cached = periodParams.firstDataRequest && !state.refreshAfterReset
        ? readCandles(cacheKey)?.filter((bar) => bar.time <= asOf).slice(-limit)
        : null;
      if (cached?.length) {
        publishHistory(cached, { bars: cached, asOf: -Infinity, id: 0 });
        void observeHistory(resolution, to, limit, destroy.signal).then((packet) => {
          if (destroy.signal.aborted || !packet.bars.length) return;
          applyObservation(state, resolution, packet, onHistoryChanged);
          // Persist without reintroducing a purged future or overwriting a
          // candle observed in a later real-time snapshot.
          const cache = new Map(packet.bars.map((bar) => [bar.time, bar]));
          for (const entry of state.records.values()) {
            if (entry.asOf >= packet.asOf) cache.set(entry.bar.time, entry.bar);
          }
          writeCandles(cacheKey, [...cache.values()]);
        }).catch(() => {});
        return;
      }

      if (periodParams.firstDataRequest) state.waitingForHistory++;
      try {
        const packet = await observeHistory(resolution, to, limit, destroy.signal);
        if (destroy.signal.aborted) return;
        const bars = packet.bars.slice(-limit);
        if (periodParams.firstDataRequest && bars.length) writeCandles(cacheKey, bars);
        publishHistory(bars, { ...packet, bars });
      } catch (err) {
        if (!destroy.signal.aborted) onError(err instanceof Error ? err.message : String(err));
      } finally {
        if (periodParams.firstDataRequest) {
          state.waitingForHistory--;
          state.refreshAfterReset = false;
          if (!destroy.signal.aborted) flush(state, resolution, onHistoryChanged);
        }
      }
    },

    subscribeBars(
      _symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      onTick: SubscribeBarsCallback,
      listenerGuid: string,
      onResetCacheNeeded?: () => void,
    ) {
      if (destroy.signal.aborted) return;
      stops.get(listenerGuid)?.();
      const state = stateFor(resolution);
      state.subscribers.set(listenerGuid, { onTick, lastTime: state.historyHead, onResetCacheNeeded });
      const stopPoll = startPolling(resolution, (packet) => applyObservation(state, resolution, packet, onHistoryChanged));
      stops.set(listenerGuid, () => {
        state.subscribers.delete(listenerGuid);
        stopPoll();
      });
      flush(state, resolution, onHistoryChanged);
    },

    unsubscribeBars(listenerGuid: string) {
      stops.get(listenerGuid)?.();
      stops.delete(listenerGuid);
    },
  };
}
