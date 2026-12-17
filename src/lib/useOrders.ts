import { useCallback, useEffect, useRef, useState } from "react";
import { submitOrder, cancelOrder, getOrders, SubmitOrderParams } from "./apiClient";
import { wsClient, WSEvent } from "./wsClient";
import {
  cancelAndReplace,
  dismissIntent,
  isRetryable,
  listUnresolvedIntents,
  subscribeIntents,
  submitWithIntent,
  IntentStorageError,
  type IntentOptions,
  type UnresolvedIntent,
} from "./orderIntent";
import { wallet } from "./useWallet";
import { me } from "./authApi";
import { submitAttachedWithIntent, type AttachedOrderParams } from "./attachedOrderIntent";
import { usePollingResource } from "./usePollingResource";

export type OpenOrder = {
  id: string;
  symbol: string;
  market: string;
  side: "BUY" | "SELL";
  price?: string;
  qty: string;
  filled: string;
  status: string;
  // Set only for a take-profit or stop-loss leg belonging to an attached
  // order group; empty for a regular standalone order.
  groupId?: string;
  groupRole?: "TP" | "SL";
};

const TERMINAL = new Set(["FILLED", "CANCELLED", "REJECTED"]);

function ownedIntent(account: string, opts: IntentOptions): IntentOptions {
  return {
    ...opts,
    checkOwner: async () => {
      const current = () => wallet.get().connected && wallet.get().userId === account;
      if (!account || !current()) throw new Error("Connect the original wallet before submitting.");
      // Cookies are shared across tabs. Recheck the server session on
      // explicit recovery, not just the account captured by this render.
      if (opts.retry && ((await me({ cache: "no-store" })).user.id !== account || !current())) {
        throw new Error("The signed-in account changed. Reconnect the original wallet before retrying.");
      }
    },
  };
}

export function useOrders(account: string) {
  // Authoritative state is a map keyed by order id, so HTTP snapshots, WS
  // deltas, optimistic local placements, and resync refetches all merge on the
  // same key instead of racing to append/splice a positional array. The
  // rendered array is derived from it.
  const ordersRef = useRef<Map<string, OpenOrder>>(new Map());
  const [orders, setOrders] = useState<OpenOrder[]>([]);

  const publish = useCallback(() => {
    setOrders(Array.from(ordersRef.current.values()));
  }, []);

  const applySnapshot = useCallback(
    (list: OpenOrder[]) => {
      // A full refetch is the source of truth: rebuild the map from it, but keep
      // any optimistic local order the server hasn't acknowledged yet (its id is
      // engine-assigned, so once it's in a snapshot it dedupes by id naturally).
      const next = new Map<string, OpenOrder>();
      for (const o of list) {
        if (!TERMINAL.has(o.status)) next.set(o.id, o);
      }
      ordersRef.current = next;
      publish();
    },
    [publish]
  );

  const refetch = useCallback(() => {
    if (!account) return Promise.resolve();
    return getOrders(account)
      .then((res) => applySnapshot(res.orders as OpenOrder[]))
      .catch(() => {
        /* leave last-known state in place on failure */
      });
  }, [account, applySnapshot]);

  // Safety-net poll: this app's WebSocket client is never actually connected
  // at runtime (confirmed live 2026-09-14 — zero WS entries in the browser's
  // Network tab across a full session, every reload; every other "live"
  // panel on the trade page, e.g. positions/depth/chart, actually works via
  // plain REST polling, not push). Without this, an order placed/cancelled
  // from another tab or device — or any missed optimistic local update —
  // would never self-correct: the "Live deltas from the WS stream" effect
  // below is registering a listener on a connection that doesn't exist.
  // 5s matches the interval already used for positions/bots elsewhere.
  //
  // usePollingResource (PERFORMANCE-CODE-REVIEW-FINDINGS.md frontend items
  // #2/#3/#7/#8) replaces the hand-rolled setInterval + a separate
  // 750ms-coalesced throttledRefetch that used to live here: triggerRefetch
  // below IS the coalesced trigger, and the hook additionally backs off up
  // to 60s while idle (an account with no order activity no longer re-GETs
  // /orders every 5s forever) and pauses outright while the tab is hidden.
  const { triggerRefetch, refetchNow } = usePollingResource({
    baseIntervalMs: 5000,
    maxIntervalMs: 60000,
    coalesceMs: 750,
    fetcher: refetch,
    enabled: Boolean(account),
  });

  // Initial load + reload when the account changes.
  useEffect(() => {
    ordersRef.current = new Map();
    publish();
    refetchNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetchNow's identity is stable per (account-derived) enabled/baseIntervalMs, re-running per account is the intent
  }, [account, publish]);

  // Live deltas from the WS stream.
  useEffect(() => {
    const unsub = wsClient.subscribe((evt: WSEvent) => {
      if (!evt.order) return;
      const o = evt.order;
      // Account scoping: ignore events belonging to other accounts (the
      // engine tags orders with accountId; the MM desks' churn then never
      // reaches this hook at all). If accountId is absent (older engine),
      // fall through — can't distinguish, so keep the old behavior.
      if (o.accountId && o.accountId !== account) return;
      const map = ordersRef.current;
      if (TERMINAL.has(o.status)) {
        if (map.delete(o.id)) publish();
        return;
      }
      const existing = map.get(o.id);
      if (existing) {
        map.set(o.id, { ...existing, filled: o.filled, status: o.status });
      } else {
        // We learned about an order we didn't have (e.g. placed on another
        // device/tab). We only have partial fields from the event; refetch
        // to fill in the rest authoritatively rather than render a
        // half-order. Coalesced so a burst still costs one request.
        triggerRefetch();
        return;
      }
      publish();
    });
    return unsub;
  }, [publish, triggerRefetch, account]);

  // Subscription filtering: request the streams this account actively trades
  // on (initial load + as orders are observed), so the hub can stop fanning
  // out all markets' churn to this tab. Additive-only and re-sent on
  // reconnect by wsClient itself.
  useEffect(() => {
    const streams = Array.from(ordersRef.current.values()).map((o) => `${o.symbol}|${o.market}`);
    if (streams.length > 0) wsClient.wantStreams(streams);
  }, [orders]);

  // A sequence gap means we dropped WS events and our local view may be stale:
  // resync from the authoritative HTTP endpoint (throttled like the rest).
  useEffect(() => {
    const unsub = wsClient.onGap(() => {
      triggerRefetch();
    });
    return unsub;
  }, [triggerRefetch]);

  const place = useCallback(
    async (p: Omit<SubmitOrderParams, "account">, opts: IntentOptions = {}) => {
      // Same payload retried after an uncertain failure reuses the client
      // order ID, so the engine replays the original outcome instead of
      // placing a second order.
      // Callers can pass a wider runtime object than Omit<> describes.
      // Never allow a form placeholder to replace the authenticated owner.
      const { account: _ignored, clientOrderId: _unused, ...fields } = p as SubmitOrderParams;
      const res = await submitWithIntent(
        { ...fields, kind: "place", account },
        (clientOrderId) => submitOrder({ ...fields, account, clientOrderId }),
        ownedIntent(account, opts),
      );
      if (!TERMINAL.has(res.status)) {
        ordersRef.current.set(res.orderId, {
          id: res.orderId,
          symbol: p.symbol,
          market: p.market,
          side: p.side,
          price: p.price,
          qty: p.qty,
          filled: res.filled,
          status: res.status,
        });
        publish();
      }
      wallet.refreshBalances().catch(() => {});
      return res;
    },
    [account, publish]
  );

  const placeAttached = useCallback(
    async (parent: AttachedOrderParams, takeProfit?: AttachedOrderParams, stopLoss?: AttachedOrderParams, opts: IntentOptions = {}) => {
      const response = await submitAttachedWithIntent(account, parent, takeProfit, stopLoss, ownedIntent(account, opts));
      triggerRefetch(); // the parent and confirmed legs may all be open
      wallet.refreshBalances().catch(() => {});
      return response;
    },
    [account, triggerRefetch],
  );

  const cancel = useCallback(
    async (symbol: string, market: string, orderId: string) => {
      const res = await cancelOrder(symbol, market, orderId);
      if (ordersRef.current.delete(orderId)) publish();
      wallet.refreshBalances().catch(() => {});
      return res;
    },
    [publish]
  );

  // There is no backend amend/modify endpoint (only place + cancel), so a
  // "modify" is cancel-then-resubmit: cancel the resting order for its
  // remaining unfilled qty, then place a new order with the edited
  // price/qty. Not atomic — the old order's book priority is lost and,
  // between the two calls, the market could move or the remainder could
  // fill/partially fill first (submitOrder validates qty > 0 for what's
  // still open, but a fill racing the cancel is possible and surfaces as a
  // normal cancel-failure to the caller). Acceptable tradeoff: this ships
  // without needing a new engine order-book amend path.
  const modify = useCallback(
    // Only symbol/market/id/side are ever read below — was typed as the full
    // OpenOrder, which forced every caller to supply filled/status values
    // that mean nothing here (e.g. Order History rows, which don't carry an
    // OpenOrder at all). Narrowed to what this function actually uses.
    async (
      o: Pick<OpenOrder, "id" | "symbol" | "market" | "side">,
      next: { price?: string; qty: string },
      opts: IntentOptions = {},
    ) => {
      const fields = {
        symbol: o.symbol,
        market: o.market,
        side: o.side,
        type: next.price ? ("LIMIT" as const) : ("MARKET" as const),
        qty: next.qty,
        price: next.price,
      };
      // Cancel runs at most once per order; the replacement is retried with
      // the same ID. See cancelAndReplace in orderIntent.ts.
      const res = await cancelAndReplace(
        o.id,
        { kind: "modify", cancelled: o.id, account, ...fields },
        async () => {
          await cancelOrder(o.symbol, o.market, o.id);
          if (ordersRef.current.delete(o.id)) publish();
        },
        (clientOrderId) => submitOrder({ account, ...fields, clientOrderId }),
        ownedIntent(account, opts),
      );
      if (!TERMINAL.has(res.status)) {
        ordersRef.current.set(res.orderId, {
          id: res.orderId,
          symbol: o.symbol,
          market: o.market,
          side: o.side,
          price: next.price,
          qty: next.qty,
          filled: res.filled,
          status: res.status,
        });
        publish();
      }
      wallet.refreshBalances().catch(() => {});
      return res;
    },
    [account, publish]
  );

  // Unresolved order intents in this browser, kept current across tabs.
  const [unresolved, setUnresolved] = useState<UnresolvedIntent[]>([]);
  const [unresolvedError, setUnresolvedError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => {
      try {
        setUnresolved(listUnresolvedIntents());
        setUnresolvedError(null);
      } catch (e) {
        setUnresolved([]);
        setUnresolvedError(e instanceof IntentStorageError ? e.message : "Could not read unresolved orders.");
      }
    };
    load();
    return subscribeIntents(load);
  }, []);

  // Re-sends an unresolved intent with its stored payload and stored ID.
  // Conflicts and legacy/unreadable entries are not retryable.
  const retryUnresolved = useCallback(
    async (i: UnresolvedIntent) => {
      if (!isRetryable(i)) throw new Error("This order cannot be retried. Check open orders, then dismiss it.");
      const fp = i.fingerprint as Record<string, unknown>;
      if (!account || fp?.account !== account) throw new Error("This unresolved order belongs to a different account.");
      if (i.kind === "attached") {
        if (!fp.parent || typeof fp.parent !== "object") throw new Error("This attached order payload is unavailable.");
        return placeAttached(
          fp.parent as AttachedOrderParams,
          fp.takeProfit as AttachedOrderParams | undefined,
          fp.stopLoss as AttachedOrderParams | undefined,
          { retry: true, expectedId: i.id },
        );
      }
      if (i.kind === "place") {
        const { kind: _kind, account: _account, ...p } = fp;
        return place(p as Omit<SubmitOrderParams, "account">, { retry: true, expectedId: i.id });
      }
      return modify(
        { id: String(fp.cancelled), symbol: String(fp.symbol), market: String(fp.market), side: fp.side as OpenOrder["side"] },
        { price: fp.price as string | undefined, qty: String(fp.qty) },
        { retry: true, expectedId: i.id },
      );
    },
    [account, place, placeAttached, modify],
  );

  // Removes an unresolved entry. Only call after checking open orders.
  const dismissUnresolved = useCallback(async (i: UnresolvedIntent) => {
    await dismissIntent(i.key);
  }, []);

  return { orders, place, placeAttached, cancel, modify, refetch, unresolved, unresolvedError, retryUnresolved, dismissUnresolved };
}
