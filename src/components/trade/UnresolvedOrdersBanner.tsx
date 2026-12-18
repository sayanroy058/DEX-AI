import { useEffect, useState } from "react";
import type { UnresolvedIntent } from "@/lib/orderIntent";
import { isRetryable } from "@/lib/orderIntent";
import type { useOrders } from "@/lib/useOrders";

type Orders = ReturnType<typeof useOrders>;
const CONFIRMATION_GRACE_MS = 5000;

const STATE_LABEL: Record<UnresolvedIntent["state"], string> = {
  inflight: "Sending or interrupted",
  ambiguous: "Outcome unknown",
  conflict: "Conflicts with a stored order",
};

/**
 * Lists orders whose outcome is unknown. New orders stay blocked until each one
 * is retried (the engine returns its original result) or dismissed after the
 * user has checked open orders.
 */
export function UnresolvedOrdersBanner({ orders }: { orders: Orders }) {
  const { unresolved, unresolvedError, retryUnresolved, dismissUnresolved } = orders;
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const [, refreshClock] = useState(0);
  const now = Date.now();
  const actionable: UnresolvedIntent[] = [];
  let nextDeadline = Infinity;
  for (const intent of unresolved) {
    const canWait = intent.state !== "conflict" && intent.kind !== "unreadable" &&
      intent.kind !== "legacy" && Number.isFinite(intent.at) && intent.at > 0 && intent.at <= now;
    const deadline = intent.at + CONFIRMATION_GRACE_MS;
    if (canWait && deadline > now) nextDeadline = Math.min(nextDeadline, deadline);
    else actionable.push(intent);
  }

  // Delay the warning only, never the submission block or intent tracking.
  useEffect(() => {
    if (!Number.isFinite(nextDeadline)) return;
    const timer = window.setTimeout(() => refreshClock((n) => n + 1), Math.max(0, nextDeadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextDeadline]);

  if (unresolvedError) {
    return (
      <div role="alert" className="glass rounded-lg px-3 py-2 text-xs text-destructive">
        {unresolvedError} New orders are blocked until storage is readable.
      </div>
    );
  }
  if (actionable.length === 0) return null;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div role="status" className="glass rounded-lg px-3 py-2 text-xs space-y-1">
      <div className="font-medium">
        {actionable.length} {actionable.length === 1 ? "order needs" : "orders need"} checking. New orders are blocked until resolved.
      </div>
      {actionable.map((u) => {
        const retryable = isRetryable(u);
        return (
          <div key={u.key} className="flex items-center gap-2 flex-wrap">
            <span className="font-mono">{u.id || "(no id)"}</span>
            <span>{u.kind}</span>
            <span className="text-muted-foreground">{STATE_LABEL[u.state]}</span>
            <span className="text-muted-foreground">{new Date(u.at).toLocaleString()}</span>
            <button
              type="button"
              className="underline disabled:opacity-50"
              disabled={!retryable || busy !== null}
              title={retryable ? "Re-send with the same order ID" : "Cannot be retried; check open orders and dismiss"}
              onClick={() => run(u.key, () => retryUnresolved(u))}
            >
              Retry
            </button>
            <button
              type="button"
              className="underline disabled:opacity-50"
              disabled={busy !== null}
              aria-expanded={dismissing === u.key}
              onClick={() => {
                setDismissing(dismissing === u.key ? null : u.key);
                setAcknowledged(false);
              }}
            >
              Dismiss…
            </button>
            {dismissing === u.key && (
              <div className="basis-full rounded border border-destructive/40 p-2 space-y-2">
                <p>
                  Dismissing removes only this browser&apos;s blocking record. It does <strong>not</strong> cancel
                  order <span className="font-mono">{u.id || "(no id)"}</span>, and it does not confirm whether the
                  order was placed or filled. A local audit copy is kept.
                </p>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(e) => setAcknowledged(e.target.checked)}
                  />
                  I have checked open orders and positions for this order.
                </label>
                <button
                  type="button"
                  className="underline disabled:opacity-50"
                  disabled={!acknowledged || busy !== null}
                  onClick={() =>
                    run(u.key, async () => {
                      await dismissUnresolved(u);
                      setDismissing(null);
                    })
                  }
                >
                  Remove local record (order not cancelled)
                </button>
              </div>
            )}
          </div>
        );
      })}
      {message && <div role="alert" className="text-destructive">{message}</div>}
    </div>
  );
}
