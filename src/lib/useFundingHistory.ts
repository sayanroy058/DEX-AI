import { useEffect, useMemo, useState } from "react";
import { getFundingHistory, type FundingPaymentDTO } from "./apiClient";
import { wsClient } from "./wsClient";

// Only the authenticated, durable endpoint supplies rows. Owner-scoped WS
// frames are change notifications, not a second source of amounts or rows.
export function useFundingHistory(account: string): FundingPaymentDTO[] | null {
  const scope = useMemo(() => ({ account }), [account]);
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; rows: FundingPaymentDTO[] | null }>();

  useEffect(() => {
    if (!account) return;
    const abort = new AbortController();
    let inFlight = false;
    let pending = false;

    const refresh = () => {
      if (abort.signal.aborted) return;
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      pending = false;
      getFundingHistory({ limit: 50 }, { signal: abort.signal })
        .then((res) => {
          if (abort.signal.aborted) return;
          // If the session changed elsewhere, don't present another owner's
          // history for this local account. Legacy responses still come
          // from the same authenticated REST route.
          const matches = res.accountId === undefined || res.accountId === account;
          setSnapshot({ scope, rows: matches ? res.payments ?? [] : null });
        })
        .catch(() => {
          if (!abort.signal.aborted) setSnapshot({ scope, rows: null });
        })
        .finally(() => {
          inFlight = false;
          if (pending) refresh();
        });
    };

    refresh();
    const unsubscribe = wsClient.subscribe((event) => {
      if (event.type === "FUNDING" && event.funding?.accountId === account) refresh();
    });
    // Recover missed notifications and support anonymous sockets, expired
    // socket tokens, and old websocket servers after the account is restored.
    const unsubscribeStatus = wsClient.onStatus((status) => {
      if (status === "open" && !inFlight) refresh();
    });
    const timer = setInterval(refresh, 60_000);
    return () => {
      abort.abort();
      clearInterval(timer);
      unsubscribeStatus();
      unsubscribe();
    };
  }, [account, scope]);

  return snapshot?.scope === scope ? snapshot.rows : null;
}
