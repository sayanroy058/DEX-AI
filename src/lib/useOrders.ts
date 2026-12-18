import { useCallback, useEffect, useRef, useState } from "react";
import { submitOrder, cancelOrder, amendOrder, getOrders, type SubmitOrderParams, type OpenOrderDTO } from "./apiClient";
import { amendmentFields, replacementFields, sameFill, type EditInput } from "./orderEdit";
import { wsClient, WSEvent } from "./wsClient";
import {
  cancelAndReplace,
  CancelledWithoutReplacement,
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

export type OpenOrder = OpenOrderDTO;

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
  const amendEpoch = useRef(0);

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
    const startedBeforeAmend = amendEpoch.current;
    return getOrders(account, { cache: "no-store" })
      .then((res) => {
        if (startedBeforeAmend === amendEpoch.current) applySnapshot(res.orders as OpenOrder[]);
      })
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
      if (evt.type === "ORDER_AMENDED") {
        triggerRefetch();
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
        triggerRefetch(); // only server-confirmed terms are editable
      }
      wallet.refreshBalances().catch(() => {});
      return res;
    },
    [account, publish, triggerRefetch]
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

  const modify = useCallback(async (order: OpenOrder, edit: EditInput) => {
    const request = amendmentFields(order, edit);
    await ownedIntent(account, {}).checkOwner();
    try {
      const updated = await amendOrder(request);
      if (updated.id !== order.id) throw new Error("Edit could not be verified. Refresh open orders before trying again.");
      amendEpoch.current++;
      if (wallet.get().connected && wallet.get().userId === account) {
        const map = ordersRef.current;
        const live = map.get(order.id);
        // An earlier poll/WS update may already have shown a later fill or
        // cancellation. Only replace the same known version.
        if (live?.amendVersion === order.amendVersion || (live && !TERMINAL.has(live.status) && live.amendVersion === updated.amendVersion)) {
          map.set(updated.id, updated);
          publish();
        }
      }
      return updated;
    } finally {
      triggerRefetch();
      wallet.refreshBalances().catch(() => {});
    }
  }, [account, publish, triggerRefetch]);

  // For existing unresolved cancel-and-replace intents only. New edits
  // never enter this path and never send a cancellation.
  const recoverLegacyModify = useCallback(
    async (o: OpenOrder, next: EditInput, opts: IntentOptions) => {
      const fields = replacementFields(o, next);
      if (!opts.retry || !opts.expectedId) throw new Error("Only a stored legacy replacement may be recovered.");
      const res = await cancelAndReplace(
        o.id,
        { kind: "modify", cancelled: o.id, account, source: o, ...fields },
        async () => {
          const cancellation = await cancelOrder(o.symbol, o.market, o.id);
          if (cancellation.orderId !== o.id || cancellation.status !== "CANCELLED") {
            throw new Error("Cancellation is unconfirmed. No replacement was sent.");
          }
          if (ordersRef.current.delete(o.id)) publish();
          if (!sameFill(cancellation.filled, o.filled)) {
            wallet.refreshBalances().catch(() => {});
            throw new CancelledWithoutReplacement("The filled amount changed. The remainder was cancelled and no replacement was sent.");
          }
        },
        (clientOrderId) => submitOrder({ ...fields, account, clientOrderId }),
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
        triggerRefetch(); // only server-confirmed terms are editable
      }
      wallet.refreshBalances().catch(() => {});
      return res;
    },
    [account, publish, triggerRefetch]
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
      const source = fp.source as OpenOrder | undefined;
      if (!source || source.id !== fp.cancelled) {
        throw new Error("The original edit terms are unavailable. Review open orders before continuing.");
      }
      return recoverLegacyModify(
        source,
        { price: fp.price as string | undefined, qty: String(fp.qty) },
        { retry: true, expectedId: i.id },
      );
    },
    [account, place, placeAttached, recoverLegacyModify],
  );

  // Removes an unresolved entry. Only call after checking open orders.
  const dismissUnresolved = useCallback(async (i: UnresolvedIntent) => {
    await dismissIntent(i.key);
  }, []);

  return { orders, place, placeAttached, cancel, modify, refetch, unresolved, unresolvedError, retryUnresolved, dismissUnresolved };
}
