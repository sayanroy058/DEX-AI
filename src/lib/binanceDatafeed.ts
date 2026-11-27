// A minimal custom datafeed for the licensed TradingView Advanced Charting
// Library, backed by Binance's public REST + WebSocket kline APIs.
//
// This intentionally mirrors the data source the previous free tv.js widget
// used (BINANCE:{BASE}USD via TradingView's own resolver) — the exchange has
// no OHLCV candle storage of its own yet (see useBinancePrice.ts, which hits
// the same public Binance REST API for the ticker strip). This is NOT
// TradingView's UDF protocol; the licensed library has no data of its own,
// so any datafeed object satisfying its IDatafeedChartApi/IExternalDatafeed
// interfaces works, and a small custom one avoids standing up a UDF server
// for data we don't produce ourselves.
//
// Swap this out for a datafeed backed by the exchange's own trade/candle
// history once that exists on the backend — nothing else in TradingChart.tsx
// needs to change, the widget only knows about this interface.

import { readCandles, writeCandles, normalizeCandles, deliverLateBars, trackTicks, untrackTicks } from "./candleCache";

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

const SUPPORTED_RESOLUTIONS: ResolutionString[] = ["1", "5", "15", "30", "60", "240", "D", "W"];

// Binance kline interval strings for each resolution the chart offers.
const RESOLUTION_TO_INTERVAL: Record<string, string> = {
  "1": "1m",
  "5": "5m",
  "15": "15m",
  "30": "30m",
  "60": "1h",
  "240": "4h",
  "D": "1d",
  "W": "1w",
};

const BINANCE_KLINE_BASES = [
  "https://api.binance.com/api/v3/klines",
  "https://api1.binance.com/api/v3/klines",
  "https://api2.binance.com/api/v3/klines",
  "https://api3.binance.com/api/v3/klines",
];

async function fetchKlines(symbol: string, interval: string, toSeconds: number, limit: number) {
  let lastError: unknown;
  for (const endpoint of BINANCE_KLINE_BASES) {
    const url = `${endpoint}?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&endTime=${toSeconds * 1000}&limit=${limit}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Binance klines ${res.status}`);
      const raw: unknown = await res.json();
      if (!Array.isArray(raw)) throw new Error("Unexpected Binance kline response");
      const bars = raw.map((k) => {
        const row = k as [number, string, string, string, string, string];
        return {
          time: row[0],
          open: parseFloat(row[1]),
          high: parseFloat(row[2]),
          low: parseFloat(row[3]),
          close: parseFloat(row[4]),
          volume: parseFloat(row[5]),
        };
      });
      return normalizeCandles(bars);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "Binance candle history unavailable"));
}

function resolutionToMs(resolution: string): number {
  const interval = RESOLUTION_TO_INTERVAL[resolution] ?? "1m";
  const unit = interval.slice(-1);
  const n = parseInt(interval.slice(0, -1), 10);
  const unitMs: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  return n * (unitMs[unit] ?? 60_000);
}

/** Binance spot ticker for a base asset — same convention as useBinancePrice.ts. */
function toBinanceSymbol(base: string): string {
  return `${base.toUpperCase()}USDT`;
}

type KlineWSHandler = (bar: Bar, isFinal: boolean) => void;

// One shared WebSocket per Binance symbol+interval combo, fanned out to
// however many chart panes are currently subscribed to it (multi-pane
// layouts would otherwise open duplicate sockets).
const wsRegistry = new Map<string, { socket: WebSocket; listeners: Map<string, KlineWSHandler> }>();

function subscribeKlineStream(binanceSymbol: string, interval: string, guid: string, handler: KlineWSHandler): void {
  const key = `${binanceSymbol.toLowerCase()}@kline_${interval}`;
  let entry = wsRegistry.get(key);
  if (!entry) {
    const socket = new WebSocket(`wss://stream.binance.com:9443/ws/${key}`);
    const listeners = new Map<string, KlineWSHandler>();
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        const k = msg.k;
        if (!k) return;
        const bar: Bar = {
          time: k.t,
          open: parseFloat(k.o),
          high: parseFloat(k.h),
          low: parseFloat(k.l),
          close: parseFloat(k.c),
          volume: parseFloat(k.v),
        };
        listeners.forEach((fn) => fn(bar, k.x === true));
      } catch {
        // Malformed frame: drop it, the next tick will self-correct.
      }
    };
    entry = { socket, listeners };
    wsRegistry.set(key, entry);
  }
  entry.listeners.set(guid, handler);
}

function unsubscribeKlineStream(guid: string): void {
  for (const [key, entry] of wsRegistry.entries()) {
    if (entry.listeners.delete(guid) && entry.listeners.size === 0) {
      entry.socket.close();
      wsRegistry.delete(key);
    }
  }
}

export function createBinanceDatafeed() {
  return {
    onReady(callback: OnReadyCallback) {
      // Deferred so the library finishes its own init before we call back,
      // matching the documented contract (calling back synchronously is
      // explicitly disallowed by the datafeed API).
      setTimeout(() => {
        callback({
          supported_resolutions: SUPPORTED_RESOLUTIONS,
          supports_marks: false,
          supports_timescale_marks: false,
          supports_time: true,
        });
      }, 0);
    },

    searchSymbols(): void {
      // Symbol search isn't exposed in the trade UI (the pair is chosen via
      // the exchange's own market selector), so this is intentionally a
      // no-op rather than a real search implementation.
    },

    resolveSymbol(symbolName: string, onResolve: ResolveCallback, onError: ErrorCallback) {
      // symbolName arrives as e.g. "BTC" (the base asset) — TradingChart.tsx
      // passes the base, not a prefixed ticker, since this datafeed only
      // ever talks to one exchange (Binance).
      const base = symbolName.replace(/USDT?$/i, "").toUpperCase();
      if (!base) {
        onError("invalid symbol");
        return;
      }
      const symbolInfo: LibrarySymbolInfo = {
        name: base,
        ticker: base,
        // Display-only: still fetches/streams Binance's real BTCUSDT spot
        // feed under the hood (see toBinanceSymbol) — the platform's own
        // BI2XUSD stablecoin is shown here purely as the on-chart label,
        // treated as equivalent to USDT/USD for display purposes.
        description: `${base} / BI2XUSD`,
        type: "crypto",
        session: "24x7",
        timezone: "Etc/UTC",
        exchange: "BINANCE",
        listed_exchange: "BINANCE",
        format: "price",
        pricescale: 100, // 2 decimal places; fine for a display-only chart
        minmov: 1,
        has_intraday: true,
        has_seconds: false,
        has_daily: true,
        has_weekly_and_monthly: true,
        supported_resolutions: SUPPORTED_RESOLUTIONS,
        volume_precision: 4,
        data_status: "streaming",
      };
      setTimeout(() => onResolve(symbolInfo), 0);
    },

    async getBars(
      symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      periodParams: PeriodParams,
      onResult: HistoryCallback,
      onError: ErrorCallback
    ) {
      const interval = RESOLUTION_TO_INTERVAL[resolution] ?? "1m";
      const binanceSymbol = toBinanceSymbol(symbolInfo.ticker);
      const limit = Math.min(Math.max(periodParams.countBack, 1), 1000);
      const fetchBars = () => fetchKlines(binanceSymbol, interval, periodParams.to, limit);
      // First load of a chart: paint cached candles right away, then refresh
      // in the background and stream in anything newer (see candleCache.ts).
      const cacheKey = `binance:${binanceSymbol}:${resolution}`;
      const cached = periodParams.firstDataRequest ? readCandles(cacheKey) : null;
      if (cached) {
        const validCached = normalizeCandles(cached).filter((bar) => bar.time <= periodParams.to * 1000);
        if (validCached.length === 0) {
          try {
            const bars = normalizeCandles(await fetchBars()).filter((bar) => bar.time >= periodParams.from * 1000 && bar.time <= periodParams.to * 1000);
            if (periodParams.firstDataRequest) writeCandles(cacheKey, bars);
            onResult(bars, { noData: bars.length === 0 });
          } catch (err) {
            const fallback = normalizeCandles(cached).filter((bar) => bar.time >= periodParams.from * 1000 && bar.time <= periodParams.to * 1000);
            if (fallback.length) onResult(fallback.slice(-limit), { noData: false });
            else onError(err instanceof Error ? err.message : String(err));
          }
          return;
        }
        onResult(validCached.slice(-limit), { noData: false });
        fetchBars()
          .then((fresh) => {
            writeCandles(cacheKey, fresh);
            deliverLateBars(cacheKey, fresh.filter((b) => b.time >= validCached[validCached.length - 1].time));
          })
          .catch(() => {});
        return;
      }
      try {
        const bars = normalizeCandles(await fetchBars()).filter((bar) => bar.time >= periodParams.from * 1000 && bar.time <= periodParams.to * 1000);
        if (periodParams.firstDataRequest) writeCandles(cacheKey, bars);
        onResult(bars, { noData: bars.length === 0 });
      } catch (err) {
        // A temporarily unreachable exchange should not turn history into a
        // fatal chart error when this browser has older candles saved.
        const fallback = readCandles(cacheKey);
        if (fallback?.length) onResult(fallback.slice(-limit), { noData: false });
        else onError(err instanceof Error ? err.message : String(err));
      }
    },

    subscribeBars(
      symbolInfo: LibrarySymbolInfo,
      resolution: ResolutionString,
      onTick: SubscribeBarsCallback,
      listenerGuid: string
    ) {
      const interval = RESOLUTION_TO_INTERVAL[resolution] ?? "1m";
      const binanceSymbol = toBinanceSymbol(symbolInfo.ticker);
      const tick = trackTicks(`binance:${binanceSymbol}:${resolution}`, listenerGuid, onTick);
      subscribeKlineStream(binanceSymbol, interval, listenerGuid, (bar) => {
        tick(bar);
      });
    },

    unsubscribeBars(listenerGuid: string) {
      untrackTicks(listenerGuid);
      unsubscribeKlineStream(listenerGuid);
    },
  };
}

// Exported for tests / other callers that need the same ms-per-bar math the
// live subscription relies on to detect a new bar boundary.
export { resolutionToMs, toBinanceSymbol, RESOLUTION_TO_INTERVAL };
