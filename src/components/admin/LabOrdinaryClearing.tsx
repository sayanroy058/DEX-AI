import { useEffect, useId, useState } from "react";
import { RefreshCw } from "lucide-react";
import { LabTreasuryAllocation } from "@/components/admin/LabTreasuryAllocation";
import { Button } from "@/components/ui/button";
import {
  canViewOrdinaryClearing, getLabOrdinaryClearing, OrdinaryClearingError,
  type OrdinaryClearingSnapshot,
} from "@/lib/labOrdinaryClearingApi";

const amounts = [
  ["prefundedPrincipal", "Prefunded principal"],
  ["outstandingAdvance", "In-use advances"],
  ["remainingPrincipal", "Available principal"],
  ["heldSurplus", "Held surplus"],
  ["totalAvailable", "Total spendable"],
] as const;

function formatAmount(amount: string) {
  const [integer, fraction] = amount.split(".");
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
}

function Amount({ amount }: { amount?: string | null }) {
  return amount == null ? <span className="text-muted-foreground" aria-label="Not available">—</span> : <>{formatAmount(amount)}</>;
}

export function LabOrdinaryClearing() {
  return canViewOrdinaryClearing() ? <OrdinaryClearingView /> : null;
}

function OrdinaryClearingView() {
  const title = useId();
  const caption = useId();
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [state, setState] = useState<
    { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; snapshot: OrdinaryClearingSnapshot }
  >({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    getLabOrdinaryClearing(controller.signal).then((snapshot) => {
      if (!controller.signal.aborted) setState({ kind: "ready", snapshot });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setState({ kind: "error", message: error instanceof OrdinaryClearingError
          ? error.message : "Could not read ordinary Futures clearing." });
      }
    });
    return () => controller.abort();
  }, [refreshIndex]);

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const history = snapshot?.rows.some(row => row.totalAdvanced !== undefined && row.totalRepaid !== undefined);
  const refresh = () => {
    setState({ kind: "loading" });
    setRefreshIndex((n) => n + 1);
  };

  return (
    <>
      <section aria-labelledby={title} className="glass rounded-xl p-4 space-y-3 min-w-0">
        <div className="flex items-start flex-wrap gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Isolated lab · Read-only</div>
            <h2 id={title} className="text-lg font-semibold">Ordinary Futures Clearing</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              View ordinary clearing ledger balances by contract. No balance changes are made by refreshing this snapshot.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" aria-label="Refresh clearing balances"
            disabled={state.kind === "loading"} onClick={refresh}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </Button>
        </div>

        {state.kind === "loading" && <p role="status" className="text-sm text-muted-foreground">Loading clearing balances…</p>}
        {state.kind === "error" && <p role="alert" className="text-sm text-sell">{state.message}</p>}
        {snapshot && (snapshot.rows.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">No ordinary Futures contracts were returned.</p>
        ) : (
          <>
            <p id={caption} className="text-xs text-muted-foreground">
              Amounts in {snapshot.currency}. Unconfigured means no clearing account exists for the contract; it is not a zero balance.
            </p>
            <div role="region" aria-label="Scrollable contract breakdown" tabIndex={0}
              className="overflow-x-auto rounded-md border border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <table className="w-full text-left text-xs whitespace-nowrap" aria-describedby={caption}>
                <caption className="sr-only">Ordinary clearing balances and activity by Futures contract</caption>
                <thead className="bg-muted/40 text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Contract</th>
                    <th scope="col" className="px-3 py-2 font-medium">Status</th>
                    {amounts.map(([key, label]) => <th scope="col" className="px-3 py-2 font-medium text-right" key={key}>{label}</th>)}
                    {history && <>
                      <th scope="col" className="px-3 py-2 font-medium text-right">Total advanced</th>
                      <th scope="col" className="px-3 py-2 font-medium text-right">Total repaid</th>
                    </>}
                    <th scope="col" className="px-3 py-2 font-medium">Last ledger activity (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.rows.map((row) => (
                    <tr className="border-t border-border/60" key={row.symbol}>
                      <th scope="row" className="px-3 py-2.5 font-medium">{row.symbol}</th>
                      <td className="px-3 py-2.5">{row.status === "configured" ? "Configured" : "Unconfigured"}</td>
                      {amounts.map(([key]) => (
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums" key={key}><Amount amount={row[key]} /></td>
                      ))}
                      {history && <>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums"><Amount amount={row.totalAdvanced} /></td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums"><Amount amount={row.totalRepaid} /></td>
                      </>}
                      <td className="px-3 py-2.5">
                        {row.lastActivityAt
                          ? <time dateTime={row.lastActivityAt}>{row.lastActivityAt.replace("T", " ").slice(0, -1)}</time>
                          : <span className="text-muted-foreground">No timestamp</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Amounts are specific to each contract, not a shared fund.
              {history ? " Total advanced and total repaid are lifetime principal movements, not additional spendable funds." : ""}
            </p>
          </>
        ))}
      </section>
      {import.meta.env.DEV && <LabTreasuryAllocation rows={snapshot?.rows} refresh={refresh} />}
    </>
  );
}
