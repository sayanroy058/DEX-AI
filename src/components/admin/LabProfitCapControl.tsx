import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  capRateToPercent, getLabProfitCap, isolatedLabAdminApiOrigin, percentToCapRate, setLabProfitCap,
  type LabProfitCap,
} from "@/lib/labProfitCapApi";

export function LabProfitCapControl() {
  return isolatedLabAdminApiOrigin() ? <LocalLabProfitCapControl /> : null;
}

function LocalLabProfitCapControl() {
  const [policy, setPolicy] = useState<LabProfitCap | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");
  const [needsReload, setNeedsReload] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const action = useRef(false);
  const retry = useRef<{ version: number; rate: string; id: string } | null>(null);
  const begin = () => {
    const c = new AbortController();
    pending.current?.abort();
    pending.current = c;
    action.current = true;
    setBusy(true);
    setError("");
    setSuccess("");
    return c;
  };
  const finish = (c: AbortController) => {
    if (pending.current !== c || c.signal.aborted) return;
    action.current = false;
    setBusy(false);
  };
  const accept = (next: LabProfitCap) => {
    setPolicy(next);
    setDraft(capRateToPercent(next.capRate) ?? "");
    setNeedsReload(false);
  };

  async function load() {
    if (action.current) return;
    const c = begin();
    try {
      const next = await getLabProfitCap(c.signal);
      if (pending.current === c && !c.signal.aborted) {
        retry.current = null;
        accept(next);
      }
    } catch (err) {
      if (!c.signal.aborted) {
        setPolicy(null);
        setError(err instanceof Error ? err.message : "Could not read the lab cap.");
      }
    } finally {
      finish(c);
    }
  }

  useEffect(() => {
    void load();
    return () => {
      pending.current?.abort();
      action.current = false;
    };
    // Lab configuration is static for this mounted development-only page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!policy || needsReload || action.current) return;
    const rate = percentToCapRate(draft.trim());
    if (rate === null) {
      setError("Enter a percentage from 0 to 100 (up to six decimal places).");
      return;
    }
    if (Number(rate) === Number(policy.capRate)) return;
    const c = begin();
    try {
      if (retry.current?.version !== policy.version || retry.current?.rate !== rate) {
        retry.current = { version: policy.version, rate, id: window.crypto.randomUUID() };
      }
      const next = await setLabProfitCap(policy.version, rate, retry.current.id, c.signal);
      if (pending.current === c && !c.signal.aborted) {
        retry.current = null;
        accept(next);
        setSuccess(next.symbol
          ? `Saved for future ${next.symbol} settlement windows. Existing windows are unchanged.`
          : "Saved for future lab incidents. Existing incidents are unchanged.");
      }
    } catch (err) {
      if (!c.signal.aborted) {
        const status = typeof err === "object" && err && "status" in err ? err.status : undefined;
        if (status === 409) setNeedsReload(true);
        setError(err instanceof Error ? err.message : "Could not save the lab cap.");
      }
    } finally {
      finish(c);
    }
  }

  return (
    <section aria-label="Isolated lab eligible-profit recovery cap" className="glass rounded-xl p-4 space-y-3">
      <h2 className="font-semibold">Eligible-profit recovery cap (isolated lab)</h2>
      <p className="text-sm text-muted-foreground">
        Maximum share of eligible positive profit that can be applied to a trading deficit.
        {policy?.symbol ? "Applies to future settlement windows only." : "Applies to future lab incidents only."} Saving a cap does not enable recovery.
      </p>
      {policy?.symbol && <p className="text-sm">Contract: {policy.symbol}</p>}
      {policy && ( <p className="text-xs text-muted-foreground">Policy version {policy.version} · {policy.enabled ? "Enabled" : "Disabled"}</p>)}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {success && <p role="status" className="text-sm">{success}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          Recovery cap (%)
          <Input value={draft} disabled={!policy || busy || needsReload} inputMode="decimal" className="mt-1 w-36"
            onChange={e => { setDraft(e.target.value); setSuccess(""); }} />
        </label>
        <Button type="button" size="sm" disabled={!policy || busy || needsReload ||
          percentToCapRate(draft.trim()) === null || Number(percentToCapRate(draft.trim())) === Number(policy?.capRate)}
          onClick={() => void save()}>Save lab cap</Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void load()}>Reload lab cap</Button>
      </div>
    </section>
  );
}
