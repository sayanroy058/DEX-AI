import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminTreasuryError, allocateAdminTreasury, allowsTreasuryAmount, readAdminTreasuryCapability,
  type TreasuryCapability,
} from "@/lib/adminTreasuryAllocationApi";
import type { OrdinaryClearingRow } from "@/lib/ordinaryClearingSnapshot";
import { exactTreasuryAmount, isTreasuryIntent, type TreasuryIntent, type TreasuryReceipt } from "@/lib/treasuryAllocation";

function savedIntent(scope: string): { safe: boolean; intent: TreasuryIntent | null } {
  try {
    const raw = sessionStorage.getItem(scope);
    if (raw === null) return { safe: true, intent: null };
    const parsed: unknown = JSON.parse(raw);
    if (isTreasuryIntent(parsed)) return { safe: true, intent: parsed };
  } catch { /* Missing or unreadable storage must not allow a money movement. */ }
  return { safe: false, intent: null };
}

function sameIntent(a: TreasuryIntent, b: TreasuryIntent) {
  return a.requestId === b.requestId && a.symbol === b.symbol && a.amount === b.amount;
}

function clearIntent(scope: string, intent: TreasuryIntent) {
  try {
    const saved = savedIntent(scope).intent;
    if (saved && sameIntent(saved, intent)) sessionStorage.removeItem(scope);
  } catch { /* An uncleared intent can still only be retried with the same ID. */ }
}

type Review = Omit<TreasuryIntent, "requestId">;

export function AdminTreasuryAllocation({ scope, rows, refresh }: {
  scope: string; rows?: OrdinaryClearingRow[]; refresh: () => void;
}) {
  const id = useId();
  const [initial] = useState(() => savedIntent(scope));
  const [symbol, setSymbol] = useState("");
  const [draftAmount, setDraftAmount] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(initial.intent);
  const [receipt, setReceipt] = useState<TreasuryReceipt | null>(null);
  const [verified, setVerified] = useState<{ rows: OrdinaryClearingRow[]; value: TreasuryCapability } | null>(null);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);

  const capability = rows && verified?.rows === rows ? verified.value : null;
  const markets = capability?.markets.filter((item) =>
    rows?.some((row) => row.symbol === item.symbol && row.status === "unconfigured"),
  ) ?? [];
  const maximum = markets.find((market) => market.symbol === symbol)?.maximumAmount;
  const amount = exactTreasuryAmount(draftAmount);
  const canStart = (entry: Review) => markets.some((market) => market.symbol === entry.symbol) &&
    allowsTreasuryAmount(capability, entry.symbol, entry.amount);
  const canRetry = (value: TreasuryCapability | null, market: string) =>
    value?.retryAvailable === true && value.retryMarkets.includes(market);

  useEffect(() => {
    if (!rows) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    void readAdminTreasuryCapability(scope, controller.signal).then((value) => {
      if (!controller.signal.aborted) setVerified({ rows, value });
    }).catch(() => {
      if (!controller.signal.aborted) setVerified(null);
    }).finally(() => window.clearTimeout(timer));
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [scope, rows]);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const send = async (entry: Review | TreasuryIntent, retry: boolean) => {
    if (active.current || !rows || !initial.safe || (retry
      ? !pending || !canRetry(capability, entry.symbol)
      : !!pending || !canStart(entry))) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    active.current = controller;
    setBusy(true);
    setFeedback("");
    let submitted: TreasuryIntent | null = null;
    try {
      // Public UI opt-in is not a funding grant. Check current, authenticated server
      // capability again immediately before sending the reviewed immutable request.
      const latest = await readAdminTreasuryCapability(scope, controller.signal);
      if (active.current !== controller || controller.signal.aborted) return;
      setVerified({ rows, value: latest });
      if (retry ? !canRetry(latest, entry.symbol) : !allowsTreasuryAmount(latest, entry.symbol, entry.amount)) {
        setReview(null);
        setFeedback(retry ? "This contract is not currently authorized for a retry." :
          "The gateway no longer authorizes the reviewed contract or amount. Nothing was sent.");
        return;
      }
      const saved = savedIntent(scope);
      let intent: TreasuryIntent;
      if (retry) {
        if (!pending || !saved.safe || !saved.intent || !sameIntent(saved.intent, pending)) {
          setFeedback("The saved request changed. No retry was sent.");
          return;
        }
        intent = saved.intent;
      } else {
        if (!saved.safe || saved.intent) {
          setFeedback("A new allocation cannot be sent until the saved request is reconciled.");
          return;
        }
        if (typeof window.crypto.randomUUID !== "function") throw new Error();
        intent = { symbol: entry.symbol, amount: entry.amount, requestId: window.crypto.randomUUID() };
        sessionStorage.setItem(scope, JSON.stringify(intent));
      }
      submitted = intent;
      setPending(intent);
      setReview(null);
      setReceipt(null);
      const confirmation = await allocateAdminTreasury(scope, intent, controller.signal);
      if (active.current !== controller) return;
      clearIntent(scope, intent);
      setPending(null);
      setReceipt(confirmation);
      setSymbol("");
      setDraftAmount("");
      setVerified(null);
      refresh();
    } catch (error: unknown) {
      if (active.current !== controller) return;
      if (!submitted) {
        setVerified(null);
        setReview(null);
        setFeedback(retry ? "No retry was sent. Check your authorization and refresh the clearing snapshot." :
          "The request could not be verified or saved safely. Nothing was sent.");
      } else if (!retry && error instanceof AdminTreasuryError && error.status === 409) {
        clearIntent(scope, submitted);
        setPending(null);
        setFeedback(`${error.message} No funds moved on this request.`);
      } else {
        // A retry rejection does not disprove an older commit. Never clear a
        // possibly submitted intent or construct a replacement UUID here.
        const detail = error instanceof AdminTreasuryError ? `${error.message} ` : "";
        setFeedback(`${detail}Allocation not confirmed. Only retry this same request.`);
        if (error instanceof AdminTreasuryError && [401, 403, 404, 405].includes(error.status)) setVerified(null);
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  };

  if (!markets.length && !pending && !receipt && !review && !feedback) return null;

  return (
    <section aria-labelledby={id} className="glass rounded-xl p-4 space-y-2 min-w-0">
      <h3 id={id} className="text-sm font-semibold">Allocate from Treasury</h3>
      {(markets.length > 0 || pending || review) && <p className="text-xs text-muted-foreground">
        Moves existing Treasury funds to ordinary clearing for the selected contract. First allocation only; no top-ups or withdrawals.
      </p>}
      {!initial.safe && <p role="alert" className="text-sm text-sell">The saved request cannot be verified in this tab. Treasury allocation is blocked.</p>}
      {feedback && <p role="alert" className="text-sm text-sell">{feedback}</p>}
      {receipt && (
        <p role="status" aria-label="Confirmed Treasury allocation" className="text-sm">
          Allocated {receipt.amount} BI2XUSD from Treasury to {receipt.symbol}.
          {receipt.replayed && " Previously committed; no second movement."}
          {" "}Request ID: <code className="break-all">{receipt.requestId}</code>.
        </p>
      )}
      {pending ? <div className="space-y-2">
        <p className="text-sm">{busy ? "Awaiting confirmation:" : "Pending confirmation:"} {pending.amount} BI2XUSD to {pending.symbol}.</p>
        <p className="text-xs text-muted-foreground">Request ID: <code className="break-all">{pending.requestId}</code></p>
        {canRetry(capability, pending.symbol)
          ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void send(pending, true)}>Retry same allocation</Button>
          : <p className="text-xs text-muted-foreground">Retry is unavailable. Keep this request ID for reconciliation and refresh clearing balances to check access again.</p>}
      </div> : review ? <div className="rounded-md border border-border/60 p-3 space-y-2">
        <p className="text-sm">Confirm moving <strong>{review.amount} BI2XUSD</strong> from Treasury to <strong>{review.symbol}</strong>.</p>
        <p className="text-xs text-muted-foreground">This is a real allocation. Only the selected contract receives these funds.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={busy || !canStart(review)} onClick={() => void send(review, false)}>Confirm Treasury allocation</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setReview(null)}>Back to editing</Button>
        </div>
      </div> : markets.length > 0 && initial.safe && <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">
          Contract
          <select value={symbol} onChange={(event) => setSymbol(event.target.value)} className="rounded-md border border-input bg-background px-3 h-9">
            <option value="">Select a contract</option>
            {markets.map((market) => <option key={market.symbol} value={market.symbol}>{market.symbol}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs">
          Amount (BI2XUSD)
          <Input inputMode="decimal" autoComplete="off" aria-describedby={`${id}-amount-hint`} className="h-9 w-40"
            maxLength={20} value={draftAmount} onChange={(event) => setDraftAmount(event.target.value)} />
        </label>
        <Button type="button" variant="outline" size="sm" disabled={!amount || !canStart({ symbol, amount })}
          onClick={() => { if (amount && canStart({ symbol, amount })) { setFeedback(""); setReview({ symbol, amount }); } }}>
          Review Treasury allocation
        </Button>
        <p id={`${id}-amount-hint`} className="w-full text-xs text-muted-foreground">
          Enter a positive amount with up to six decimal places.
          {maximum && ` The current approved maximum is ${maximum} BI2XUSD.`}
        </p>
      </div>}
    </section>
  );
}
