import { useEffect, useMemo, useState } from "react";
import { getDepth, getTrades } from "./apiClient";
import { wsClient, WSEvent } from "./wsClient";
import type { OrderBookLevel, Trade } from "./mockData";

function toLevel(d: { price: string; size: string; total: string }): OrderBookLevel {
  return { price: Number(d.price), size: Number(d.size), total: Number(d.total) };
}

const EMPTY_BOOK = { bids: [] as OrderBookLevel[], asks: [] as OrderBookLevel[] };
const EMPTY_TRADES: Trade[] = [];

export function useOrderBook(symbol: string, market: string, levels = 20) {
  const scope = useMemo(() => ({ symbol, market, levels }), [symbol, market, levels]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; book: typeof EMPTY_BOOK }>();

  useEffect(() => {
    if (!symbol || !market) return;
    const abort = new AbortController();
    let refreshing = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // At most one outstanding request per scope. Events during it request
    // one trailing snapshot, at most once per 500ms under sustained churn.
    const schedule = () => {
      if (abort.signal.aborted) return;
      pending = true;
      if (refreshing || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        refresh();
      }, 500);
    };
    const refresh = () => {
      if (abort.signal.aborted) return;
      refreshing = true;
      pending = false;
      getDepth(symbol, market, levels, { signal: abort.signal })
        .then(({ bids, asks }) => {
          if (!abort.signal.aborted) {
            setSnapshot({ scope, book: { bids: bids.map(toLevel), asks: asks.map(toLevel) } });
          }
        })
        .catch(() => {})
        .finally(() => {
          refreshing = false;
          if (pending) schedule();
        });
    };

    refresh();
    const unsub = wsClient.subscribe((evt: WSEvent) => {
      if (evt.symbol === symbol && evt.market === market) schedule();
    });
    wsClient.wantStreams([symbol + "|" + market]);

    return () => {
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
      unsub();
    };
  }, [scope, symbol, market, levels]);

  // Render no levels immediately on a switch (even before effect cleanup).
  // The scope object also distinguishes switching back to the same symbol.
  return snapshot?.scope === scope ? snapshot.book : EMPTY_BOOK;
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
