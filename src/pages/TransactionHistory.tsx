import { AppShell } from "@/components/AppShell";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, Gift, History, Clock, CheckCircle2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";

import { useCallback, useEffect, useState } from "react";
import { getWalletTransactions, type WalletTransaction } from "@/lib/apiClient";
import { useWallet } from "@/lib/useWallet";

function formatAmount(raw: string) {
  const digits = raw.replace(/^0+/, "") || "0";
  const padded = digits.padStart(7, "0");
  const whole = padded.slice(0, -6).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = padded.slice(-6).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

const TransactionHistory = () => {
  const wallet = useWallet();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [filter, setFilter] = useState("All");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const load = useCallback(async (page: number, signal: { cancelled: boolean }) => {
    setLoading(true); setError("");
    try {
      const kinds: Record<string, string> = { All: "", Deposit: "deposit", Withdraw: "withdrawal_request", Transfer: "transfer", Reward: "reward" };
      const result = await getWalletTransactions(page, kinds[filter]);
      if (signal.cancelled) return;
      setTransactions(result.transactions); setHasMore(result.hasMore); setOffset(page);
    } catch (e) {
      if (!signal.cancelled) { setTransactions([]); setError(e instanceof Error ? e.message : "Could not load transactions."); }
    } finally { if (!signal.cancelled) setLoading(false); }
  }, [filter]);
  useEffect(() => {
    const signal = { cancelled: false };
    setTransactions([]); setOffset(0); setHasMore(false); setError("");
    if (wallet.connected && wallet.userId) void load(0, signal);
    else setLoading(false);
    return () => { signal.cancelled = true; };
  }, [wallet.connected, wallet.userId, load]);
  const visible = transactions;
  return (
    <AppShell>
      <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-4 sm:space-y-6">
        <div className="flex items-center gap-3">
          <Link to="/portfolio" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="h-4 w-4" /> Back to Portfolio
          </Link>
        </div>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Transaction History</h1>
          <p className="text-muted-foreground text-sm mt-1">Deposits, withdrawals, wallet transfers and claimed rewards</p>
        </div>

        <div className="glass rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-border/50 flex items-center justify-between">
            <h3 className="font-semibold flex items-center gap-2"><History className="h-4 w-4 text-primary" /> All Transactions</h3>
            <div className="flex gap-1">
              {["All", "Deposit", "Withdraw", "Transfer", "Reward"].map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={cn("px-2 py-1 text-[10px] rounded", filter === f ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted/40")}>{f}</button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto scrollbar-none">
            <table className="w-full text-sm min-w-[600px]">
              <thead className="text-[11px] text-muted-foreground uppercase">
                <tr className="border-b border-border/50">
                  <th className="text-left px-4 py-2">Type</th>
                  <th className="text-left">Asset</th>
                  <th className="text-right">Amount</th>
                  <th className="text-right">Network</th>
                  <th className="text-right">Date</th>
                  <th className="text-right pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(t => (
                  <tr key={t.id} className="border-b border-border/30 hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <span className={cn("flex items-center gap-1.5 font-medium text-xs", t.kind === "transfer" ? "text-primary" : t.kind === "withdrawal_request" ? "text-sell" : "text-buy")}>
                        {t.kind === "transfer" ? <ArrowLeftRight className="h-3 w-3" /> : t.kind === "reward" ? <Gift className="h-3 w-3" /> : t.kind === "deposit" ? <ArrowDownToLine className="h-3 w-3" /> : <ArrowUpFromLine className="h-3 w-3" />}
                        {t.kind === "transfer" ? `Transfer · ${t.fromArea ?? "—"} → ${t.toArea ?? "—"}` : t.kind === "reward" ? "Reward" : t.kind === "deposit" ? "Deposit" : "Withdraw"}
                      </span>
                    </td>
                    <td className="font-mono font-semibold">{t.token}</td>
                    <td className={cn("text-right font-mono font-bold", t.kind === "transfer" ? "text-foreground" : t.kind === "withdrawal_request" ? "text-sell" : "text-buy")}>{t.kind === "transfer" ? "" : t.kind === "withdrawal_request" ? "-" : "+"}{formatAmount(t.amount)}</td>
                    <td className="text-right text-xs text-muted-foreground">—</td>
                    <td className="text-right text-xs text-muted-foreground">{new Date(t.createdAt).toLocaleString()}</td>
                    <td className="text-right pr-4">
                      {t.status === "confirmed" && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-buy bg-buy/10 border border-buy/20 rounded px-2 py-0.5"><CheckCircle2 className="h-2.5 w-2.5" /> Completed</span>}
                      {(t.status === "pending" || t.status === "processing") && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-warning bg-warning/10 border border-warning/20 rounded px-2 py-0.5"><Clock className="h-2.5 w-2.5" /> Pending</span>}
                      {(t.status === "failed" || t.status === "rejected") && <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-sell bg-sell/10 border border-sell/20 rounded px-2 py-0.5"><XCircle className="h-2.5 w-2.5" /> Failed</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!wallet.connected && <p className="p-6 text-center text-muted-foreground">Connect your wallet to view transactions.</p>}
            {wallet.connected && !wallet.userId && <p className="p-6 text-center text-muted-foreground">Sign in with your wallet to view transactions.</p>}
            {loading && <p className="p-6 text-center text-muted-foreground">Loading transactions...</p>}
            {error && <div className="p-6 text-center text-destructive">Could not load transaction history. <button className="underline" onClick={() => void load(offset, { cancelled: false })}>Try again</button></div>}
            {!loading && !error && wallet.userId && visible.length === 0 && <p className="p-6 text-center text-muted-foreground">No transactions found on this page.</p>}
            {(offset > 0 || hasMore) && <div className="flex justify-end gap-3 p-4"><button disabled={loading || offset === 0} onClick={() => void load(Math.max(0, offset - 50), { cancelled: false })}>Previous</button><button disabled={loading || !hasMore} onClick={() => void load(offset + 50, { cancelled: false })}>Next</button></div>}
          </div>
        </div>
      </div>
    </AppShell>
  );
};

export default TransactionHistory;
