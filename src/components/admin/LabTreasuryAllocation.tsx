import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { OrdinaryClearingRow } from "@/lib/ordinaryClearingSnapshot";
import {
  allocateLabTreasury, canAllocateLabTreasury, exactTreasuryAmount, isTreasuryIntent,
  treasuryIntentStorageKey, TreasuryAllocationError, type TreasuryIntent, type TreasuryReceipt,
} from "@/lib/labTreasuryAllocationApi";

export function LabTreasuryAllocation({ rows, refresh }: {
  rows?: OrdinaryClearingRow[]; refresh: () => void;
}) {
  const key = canAllocateLabTreasury() ? treasuryIntentStorageKey() : null;
  return key ? <TreasuryAllocationForm key={key} storageKey={key} rows={rows} refresh={refresh} /> : null;
}

function getPending(key: string): { intent: TreasuryIntent | null; safe: boolean } {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null) return { intent: null, safe: true };
    const parsed: unknown = JSON.parse(raw);
    return isTreasuryIntent(parsed) ? { intent: parsed, safe: true } : { intent: null, safe: false };
  } catch {
    return { intent: null, safe: false };
  }
}

function TreasuryAllocationForm({ storageKey, rows, refresh }: {
  storageKey: string; rows?: OrdinaryClearingRow[]; refresh: () => void;
}) {
  const id = useId();
  const [prior] = useState(() => getPending(storageKey));
  const [symbol, setSymbol] = useState("");
  const [draftAmount, setDraftAmount] = useState("");
  const [review, setReview] = useState<{symbol: string; amount: string} | null>(null);
  const [pending, setPending] = useState(prior.intent);
  const [receipt, setReceipt] = useState<TreasuryReceipt | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const active = useRef<AbortController | null>(null);
  const eligible = rows?.filter((r) => r.status === "unconfigured") ?? [];
  const amount = exactTreasuryAmount(draftAmount);
  const stillEligible = (market: string) => eligible.some((r) => r.symbol === market);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  const send = async (intent: TreasuryIntent, retry: boolean) => {
    if (active.current || disabled) return;
    try {
      const saved = getPending(storageKey);
      if (!saved.safe || (saved.intent && (
        saved.intent.requestId !== intent.requestId || saved.intent.symbol !== intent.symbol || saved.intent.amount !== intent.amount
      ))) throw new Error();
      sessionStorage.setItem(storageKey, JSON.stringify(intent));
    } catch {
      setError("The request could not be saved safely in this tab. Nothing was sent.");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    active.current = controller;
    setBusy(true);
    setPending(intent);
    setReview(null);
    setError("");
    try {
      const confirmed = await allocateLabTreasury(intent, controller.signal);
      if (active.current !== controller) return;
      // A leftover saved request can only be retried with the same ID.
      try { sessionStorage.removeItem(storageKey); } catch { /* idempotent retry remains safe */ }
      setPending(null);
      setReceipt(confirmed);
      setSymbol("");
      setDraftAmount("");
      refresh();
    } catch (e: unknown) {
      if (active.current !== controller) return;
      if (e instanceof TreasuryAllocationError && e.definite && !retry) {
        try { sessionStorage.removeItem(storageKey); } catch { /* keep existing request for safe inspection */ }
        setPending(null);
        setError(e.message);
        if (e.status === 404 || e.status === 405) setDisabled(true);
      } else {
        const detail = e instanceof TreasuryAllocationError ? `${e.message} ` : "";
        setError(`${detail}The allocation is not confirmed. Retry the same request; do not start a new one.`);
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  const start = () => {
    if (!review || pending || active.current || !stillEligible(review.symbol)) return;
    if (typeof crypto.randomUUID !== "function") {
      setError("A request ID could not be generated safely. Nothing was sent.");
      return;
    }
    try { void send({ ...review, requestId: crypto.randomUUID() }, false); }
    catch { setError("A request ID could not be generated safely. Nothing was sent."); }
  };

  return (
    <section aria-labelledby={id} className="glass rounded-xl p-4 space-y-2 min-w-0">
      <h3 id={id} className="text-sm font-semibold">Allocate from lab Treasury</h3>
      <p className="text-xs text-muted-foreground">
        First allocation for an unconfigured contract only. No top-ups or withdrawals. No live funds are moved.
      </p>
      {!prior.safe && <p role="alert" className="text-sm text-sell">The saved request cannot be verified in this tab. Treasury allocations are blocked.</p>}
      {error && <p role="alert" className="text-sm text-sell">{error}</p>}
      {receipt && (
        <p role="status" className="text-sm" aria-label="Confirmed Treasury allocation">
          Allocated {receipt.amount} BI2XUSD from Treasury to {receipt.symbol}.
          {receipt.replayed && " Previously committed; no second movement."}
          {" "}Request ID: <code className="break-all">{receipt.requestId}</code>.
        </p>
      )}
      {pending ? (
        <div className="space-y-2">
          <p className="text-sm">
            {busy ? "Awaiting confirmation:" : "Pending confirmation:"} {pending.amount} BI2XUSD to {pending.symbol}.
          </p>
          <p className="text-xs text-muted-foreground">Request ID: <code className="break-all">{pending.requestId}</code></p>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void send(pending, true)}>
            Retry same allocation
          </Button>
        </div>
      ) : review ? (
        <div className="rounded-md border border-border/60 p-3 space-y-2">
          <p className="text-sm">Confirm moving <strong>{review.amount} BI2XUSD</strong> from lab Treasury to <strong>{review.symbol}</strong>.</p>
          <p className="text-xs text-muted-foreground">Only the selected contract receives this allocation.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={!stillEligible(review.symbol)} onClick={start}>Confirm Treasury allocation</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setReview(null)}>Back to editing</Button>
          </div>
        </div>
      ) : prior.safe && !disabled && (
        rows === undefined ? <p className="text-xs text-muted-foreground">Load clearing balances before choosing a contract.</p>
        : eligible.length === 0 ? <p className="text-xs text-muted-foreground">No unconfigured contracts are available for a first allocation.</p>
        : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs">
              Contract
              <select value={symbol} onChange={(e) => setSymbol(e.target.value)}
                className="rounded-md border border-input bg-background px-3 h-9">
                <option value="">Select a contract</option>
                {eligible.map(({symbol}) => <option value={symbol} key={symbol}>{symbol}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs">
              Amount (BI2XUSD)
              <Input inputMode="decimal" autoComplete="off" aria-describedby={`${id}-amount-hint`} className="h-9 w-40" maxLength={20}
                value={draftAmount} onChange={(e) => setDraftAmount(e.target.value)} />
            </label>
            <Button type="button" variant="outline" size="sm" disabled={!amount || !stillEligible(symbol)}
              onClick={() => { if (amount && stillEligible(symbol)) { setError(""); setReceipt(null); setReview({symbol, amount}); } }}>
              Review Treasury allocation
            </Button>
            <p id={`${id}-amount-hint`} className="w-full text-xs text-muted-foreground">
              Enter a positive amount with up to six decimal places.
            </p>
          </div>
        )
      )}
    </section>
  );
}
