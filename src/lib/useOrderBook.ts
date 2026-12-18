import { useEffect, useMemo, useState } from "react";
import { ApiError, getDepth, getTrades } from "./apiClient";
import { wsClient, type WSEvent, type WSStatus } from "./wsClient";
import type { OrderBookLevel, Trade } from "./mockData";

function toLevel(d: { price: string; size: string; total: string }): OrderBookLevel {
  return { price: Number(d.price), size: Number(d.size), total: Number(d.total) };
}

const EMPTY_BOOK = { bids: [] as OrderBookLevel[], asks: [] as OrderBookLevel[] };
const EMPTY_TRADES: Trade[] = [];

export const BOOK_POLL_MS = 2_000;
export const BOOK_STALE_MS = 5_000;
const BOOK_EVENT_MIN_MS = 500;
const BOOK_REQUEST_TIMEOUT_MS = 3_500;
const BOOK_ERROR_BACKOFF_MAX_MS = 16_000;

export type BookStatus = "loading" | "live" | "polling" | "stale" | "unavailable";

type BookSnapshot = {
  book: typeof EMPTY_BOOK;
  updatedAt: number | null;
  expired: boolean;
  failed: boolean;
  connection: WSStatus;
};

function getBookStatus(s: BookSnapshot | undefined): BookStatus {
  if (s?.updatedAt == null) return s?.failed ? "unavailable" : "loading";
  if (s.expired || s.failed) return "stale";
  return s.connection === "open" ? "live" : "polling";
}

export function useOrderBook(symbol: string, market: string, levels = 20) {
  const scope = useMemo(() => ({ symbol, market, levels }), [symbol, market, levels]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; value: BookSnapshot }>();

  useEffect(() => {
    if (!symbol || !market) return;
    const stream = symbol + "|" + market;
    let disposed = false;
    let active: AbortController | undefined;
    let wake: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let wakeAt = Infinity;
    let nextAllowedAt = 0;
    let pending = false;
    let failures = 0;
    let value: BookSnapshot = {
      book: EMPTY_BOOK, updatedAt: null, expired: false, failed: false, connection: wsClient.getStatus(),
    };

    const update = (patch: Partial<BookSnapshot>) => {
      if (disposed) return;
      value = { ...value, ...patch };
      setSnapshot({ scope, value });
    };
    const clearWake = () => {
      if (wake !== undefined) clearTimeout(wake);
      wake = undefined;
      wakeAt = Infinity;
    };
    const visible = () => document.visibilityState !== "hidden";

    // A single shared scheduler for fallback, socket events, and visibility
    // changes. Socket bursts coalesce, and cannot bypass HTTP error backoff.
    const schedule = (delay: number) => {
      if (disposed || !visible()) return;
      if (active) {
        pending = true;
        return;
      }
      const due = Math.max(Date.now() + delay, nextAllowedAt);
      if (due >= wakeAt) return;
      clearWake();
      wakeAt = due;
      wake = setTimeout(() => {
        clearWake();
        refresh();
      }, Math.max(0, due - Date.now()));
    };

    const refresh = () => {
      if (disposed || !visible() || active) return;
      const startedAt = Date.now();
      const request = new AbortController();
      active = request;
      nextAllowedAt = startedAt + BOOK_EVENT_MIN_MS;
      pending = false;
      timeout = setTimeout(() => request.abort(), BOOK_REQUEST_TIMEOUT_MS);
      getDepth(symbol, market, levels, { signal: request.signal })
        .then((snapshot) => {
          if (disposed) return;
          if (request.signal.aborted || snapshot.symbol !== symbol || snapshot.market !== market) {
            throw new Error("Order book snapshot expired or crossed market scopes");
          }
          failures = 0;
          if (expiry !== undefined) clearTimeout(expiry);
          // Count freshness from request start, not from a delayed response.
          update({
            book: { bids: snapshot.bids.map(toLevel), asks: snapshot.asks.map(toLevel) },
            updatedAt: startedAt, expired: false, failed: false,
          });
          expiry = setTimeout(() => update({ expired: true }), Math.max(0, startedAt + BOOK_STALE_MS - Date.now()));
        })
        .catch((err: unknown) => {
          if (disposed) return;
          failures++;
          const retryAfter = err instanceof ApiError && err.isRateLimited && err.retryAfter != null
            ? Math.max(0, err.retryAfter * 1_000)
            : 0;
          nextAllowedAt = Date.now() + Math.max(retryAfter, Math.min(BOOK_POLL_MS * 2 ** (failures - 1), BOOK_ERROR_BACKOFF_MAX_MS));
          update({ failed: true });
        })
        .finally(() => {
          if (disposed) return;
          if (timeout !== undefined) clearTimeout(timeout);
          timeout = undefined;
          active = undefined;
          schedule(pending ? BOOK_EVENT_MIN_MS : BOOK_POLL_MS);
        });
    };

    update({});
    refresh();
    const unsub = wsClient.subscribe((evt: WSEvent) => {
      if (evt.symbol === symbol && evt.market === market) schedule(BOOK_EVENT_MIN_MS);
    });
    const unGap = wsClient.onGap((gap) => {
      if (gap !== stream) return;
      if (value.updatedAt !== null) update({ expired: true });
      schedule(0);
    });
    const unStatus = wsClient.onStatus((connection) => {
      const changed = connection !== value.connection;
      update({ connection });
      if (changed && connection === "open") schedule(0);
    });
    wsClient.wantStreams([stream]);

    const onVisibility = () => {
      if (!visible()) {
        clearWake();
        return;
      }
      if (value.updatedAt !== null && Date.now() - value.updatedAt >= BOOK_STALE_MS) update({ expired: true });
      schedule(0);
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      disposed = true;
      clearWake();
      if (expiry !== undefined) clearTimeout(expiry);
      if (timeout !== undefined) clearTimeout(timeout);
      active?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      unsub();
      unGap();
      unStatus();
    };
  }, [scope, symbol, market, levels]);

  // Clear old-market depth immediately, even before effect cleanup.
  const selected = snapshot?.scope === scope ? snapshot.value : undefined;
  return { ...(selected?.book ?? EMPTY_BOOK), status: getBookStatus(selected), updatedAt: selected?.updatedAt ?? null };
}

function mergeTrades(preferred: Trade[], other: Trade[], limit: number): Trade[] {
  const seen = new Set<string>();
  return [...preferred, ...other].filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  }).slice(0, limit);
}

export function useRecentTrades(symbol: string, market: string, limit = 30) {
  const scope = useMemo(() => ({ symbol, market, limit }), [symbol, market, limit]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; trades: Trade[] }>();

  useEffect(() => {
    if (!symbol || !market) return;
    const abort = new AbortController();
    getTrades(symbol, market, limit, { signal: abort.signal })
      .then(({ trades }) => {
        if (abort.signal.aborted) return;
        const rows = trades.map((t): Trade => ({
          id: t.id,
          price: Number(t.price),
          size: Number(t.quantity),
          side: t.side === "BUY" ? "buy" : "sell",
          time: t.timestamp,
        }));
        setSnapshot((prev) => ({
          scope,
          trades: mergeTrades(prev?.scope === scope ? prev.trades : EMPTY_TRADES, rows, limit),
        }));
      })
      .catch(() => {});

    const unsub = wsClient.subscribe((evt: WSEvent) => {
      if (abort.signal.aborted || evt.type !== "TRADE" || !evt.trade) return;
      if (evt.symbol !== symbol || evt.market !== market) return;
      const t = evt.trade;
      const row: Trade = {
        id: t.id,
        price: Number(t.price),
        size: Number(t.quantity),
        side: t.makerSide === "BUY" ? "sell" : "buy",
        time: new Date(t.executedAt).getTime(),
      };
      setSnapshot((prev) => ({
        scope,
        trades: mergeTrades([row], prev?.scope === scope ? prev.trades : EMPTY_TRADES, limit),
      }));
    });

    return () => {
      abort.abort();
      unsub();
    };
  }, [scope, symbol, market, limit]);

  return snapshot?.scope === scope ? snapshot.trades : EMPTY_TRADES;
}
