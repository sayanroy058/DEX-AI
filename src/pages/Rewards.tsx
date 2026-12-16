import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Gift,
  CalendarDays,
  Check,
  Lock,
  Clock,
  ArrowRight,
  Wallet,
  TrendingUp,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWallet, wallet as walletStore } from "@/lib/useWallet";
import {
  rewardAction,
  getRewards,
  saveRewards,
  type RewardOffer,
  type RewardResult,
  type RewardTier,
} from "@/lib/adminApi";

const tier = (): RewardTier => ({ Min: "", Max: "", Percent: "", Volume: "" });
const blank: RewardOffer = {
  Title: "",
  Start: "",
  End: "",
  ID: "",
  TradeDays: 7,
  ClaimDays: 7,
  Asset: "USDC",
  Revision: 0,
  Published: false,
  Tiers: [tier()],
};
const labels = {
  Min: "Minimum deposit",
  Max: "Maximum deposit",
  Percent: "Bonus (%)",
  Volume: "Futures volume (BI2XUSD)",
};
const format = (value?: string) =>
  Number(value).toLocaleString("en-US", { maximumFractionDigits: 6 });
const rules =
  "Choose one tier per campaign. Your first confirmed on-chain deposit within that range after activation sets your bonus. Only futures fills after that deposit count. Self-trades are excluded. Claim your voucher to receive USDC in your Spot wallet.";

function Manager({
  offers,
  refresh,
}: {
  offers: RewardOffer[];
  refresh: () => Promise<unknown>;
}) {
  const [id, select] = useState(offers[0]?.ID ?? "");
  return (
    <>
      <div className="flex gap-3 flex-wrap">
        <select
          aria-label="Choose campaign"
          className="min-w-0 flex-1 rounded-lg border bg-card px-3"
          value={id}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">New campaign</option>
          {offers.map((o) => (
            <option key={o.ID} value={o.ID}>
              {o.Title} · {o.ID} · {o.Published ? "Published" : "Draft"}
            </option>
          ))}
        </select>
        <Button onClick={() => select("")}>+ New campaign</Button>
      </div>
      <Editor
        key={id}
        initial={offers.find((o) => o.ID === id)}
        onSave={async (saved) => {
          await refresh();
          select(saved.ID);
        }}
      />
    </>
  );
}
function Editor({
  initial,
  onSave,
}: {
  initial?: RewardOffer;
  onSave: (o: RewardOffer) => Promise<void>;
}) {
  const [offer, set] = useState(initial ?? blank);
  const [busy, pending] = useState(false);
  const [message, notify] = useState("");
  function edit(change: Partial<RewardOffer>) {
    set({ ...offer, ...change });
    notify("");
  }
  return (
    <form
      className="space-y-5 rounded-xl border bg-card p-6"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          offer.Published &&
          !window.confirm(
            "Publish these terms? Other campaigns stay unchanged. Existing activations keep their terms.",
          )
        )
          return;
        pending(true);
        try {
          const saved = await saveRewards(offer);
          set(saved);
          await onSave(saved);
          notify(
            saved.Published
              ? "Offer published."
              : "Draft saved. This offer is hidden.",
          );
        } catch (err) {
          notify(err instanceof Error ? err.message : "Unable to save offer.");
        } finally {
          pending(false);
        }
      }}
    >
      <fieldset disabled={busy} className="space-y-5 min-w-0">
        <h2 className="font-semibold text-xl">Deposit bonus</h2>
        <p className="text-sm text-muted-foreground">
          {rules} Use a new campaign ID to allow another activation. Dates are
          inclusive in UTC.
        </p>
        <label className="block">
          Offer title
          <Input
            required
            maxLength={80}
            value={offer.Title}
            onChange={(e) => edit({ Title: e.target.value })}
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            Campaign ID
            <Input
              required
              pattern="[a-z0-9\-]{1,48}"
              readOnly={offer.Revision > 0}
              value={offer.ID}
              onChange={(e) => edit({ ID: e.target.value })}
            />
          </label>
          {(["TradeDays", "ClaimDays"] as const).map((k) => (
            <label key={k}>
              {k === "TradeDays"
                ? "Days from activation"
                : "Days to claim after completion"}
              <Input
                type="number"
                required
                min={1}
                max={365}
                value={offer[k] || ""}
                onChange={(e) => edit({ [k]: Number(e.target.value) })}
              />
            </label>
          ))}
          {(["Start", "End"] as const).map((key, i) => (
            <label key={key}>
              {
                ["Signup and activation from", "Signup and activation through"][
                  i
                ]
              }
              <Input
                required
                type="date"
                min={i === 1 ? offer.Start : undefined}
                value={offer[key]}
                onChange={(e) => edit({ [key]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Deposit asset
            <select
              className="block w-full rounded-md border bg-background p-2"
              value={offer.Asset}
              onChange={(e) => edit({ Asset: e.target.value })}
            >
              <option>USDC</option>
              <option>USDT</option>
            </select>
          </label>
        </div>
        {offer.Tiers.map((row, i) => (
          <div
            key={i}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end rounded-lg border p-4"
          >
            {(Object.keys(labels) as (keyof RewardTier)[]).map((k) => (
              <label key={k} className="text-sm">
                {labels[k]}
                <Input
                  type="number"
                  required
                  min="0.000001"
                  step="0.000001"
                  max={k === "Percent" ? 100 : undefined}
                  value={row[k]}
                  onChange={(e) =>
                    edit({
                      Tiers: offer.Tiers.map((t, j) =>
                        i === j ? { ...t, [k]: e.target.value } : t,
                      ),
                    })
                  }
                />
              </label>
            ))}
            {offer.Tiers.length > 1 && (
              <Button
                variant="outline"
                type="button"
                onClick={() =>
                  edit({ Tiers: offer.Tiers.filter((_, j) => i !== j) })
                }
              >
                Remove tier {i + 1}
              </Button>
            )}
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          disabled={offer.Tiers.length >= 30}
          onClick={() => edit({ Tiers: [...offer.Tiers, tier()] })}
        >
          Add tier
        </Button>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={offer.Published}
            onChange={(e) => edit({ Published: e.target.checked })}
          />
          Publish on the Rewards page
        </label>
        <Button type="submit">
          {busy
            ? "Saving…"
            : offer.Published
              ? "Save and publish"
              : "Save and hide offer"}
        </Button>
        <p role="status">{message}</p>
      </fieldset>
    </form>
  );
}

type Entry = NonNullable<RewardResult["entries"]>[number];

function DepositTracker({
  entry: p,
  busy,
  claim,
}: {
  entry: Entry;
  busy: boolean;
  claim: () => void;
}) {
  const o = p.Offer,
    t = o.Tiers[p.Tier];
  const ready = p.Status === "Ready to claim";
  const deposited = Number(p.Deposit) > 0;
  const current = ready ? 2 : deposited ? 1 : 0;
  const volume = Number(p.Volume),
    target = Number(t.Volume);
  const percent = ready
    ? 100
    : Math.min(99.99, Math.floor((volume / target) * 10000) / 100);
  const deadline = new Date(ready ? p.ClaimBy! : p.TradeBy);
  const steps = [
    {
      label: "Deposit",
      icon: Wallet,
      value: deposited
        ? format(p.Deposit) + " " + o.Asset
        : format(t.Min) + " – " + format(t.Max) + " " + o.Asset,
      hint: deposited
        ? "Confirmed on-chain"
        : "First qualifying on-chain deposit",
    },
    {
      label: "Trade futures",
      icon: TrendingUp,
      value: format(p.Volume) + " / " + format(t.Volume),
      hint: "BI2XUSD filled volume",
    },
    {
      label: "Claim",
      icon: Gift,
      value: deposited
        ? format(p.Bonus) + " USDC"
        : format(t.Percent) + "% bonus",
      hint: ready
        ? "Claim to your Spot wallet"
        : "Unlock after the trading target",
    },
  ];
  return (
    <article className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-5 sm:px-7">
        <div className="flex items-center gap-3">
          <span className="rounded-xl bg-primary/10 p-3 text-primary">
            <Gift size={22} />
          </span>
          <div>
            <h2 className="font-semibold text-lg">{o.Title}</h2>
            <p className="text-sm text-muted-foreground">
              {format(t.Percent)}% deposit bonus
            </p>
          </div>
        </div>
        <span className="rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">
          Step {current + 1} of 3 · {p.Status}
        </span>
      </header>
      <ol className="grid gap-6 p-5 sm:p-7 md:grid-cols-[1fr_1.4fr_1fr]">
        {steps.map(({ label, icon: Icon, value, hint }, i) => {
          const done = i < current,
            locked = i > current;
          return (
            <li
              key={label}
              aria-current={i === current ? "step" : undefined}
              className="min-w-0"
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span
                  className={
                    "grid h-8 w-8 shrink-0 place-items-center rounded-full " +
                    (done
                      ? "bg-emerald-500 text-white"
                      : locked
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary text-primary-foreground ring-4 ring-primary/10")
                  }
                >
                  {done ? (
                    <Check size={17} />
                  ) : locked ? (
                    <Lock size={15} />
                  ) : (
                    <Icon size={16} />
                  )}
                </span>
                {label}
                {i < 2 && (
                  <span
                    className={
                      "mx-2 hidden h-0.5 flex-1 md:block " +
                      (done ? "bg-emerald-400" : "bg-border")
                    }
                  />
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-1">
                <p
                  className={
                    "font-semibold tabular-nums break-all " +
                    (locked ? "text-muted-foreground" : "text-foreground")
                  }
                >
                  {value}
                </p>
                {i === 1 && deposited && (
                  <span className="text-sm font-semibold text-primary">
                    {percent}%
                  </span>
                )}
              </div>
              {i === 1 && (
                <div
                  role="progressbar"
                  aria-label="Futures trading volume"
                  aria-valuenow={percent}
                  className="my-2 h-2 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: percent + "%" }}
                  />
                </div>
              )}
              <p className="mt-1 text-sm text-muted-foreground">
                {locked ? "Locked · " : ""}
                {hint}
              </p>
              {i === 1 && current === 1 && (
                <p className="mt-1 text-sm text-primary">
                  {format(String(Math.max(0, target - volume)))} BI2XUSD
                  remaining
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t bg-muted/30 px-5 py-4 sm:px-7">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock size={16} />
          {ready ? "Claim" : "Complete trading"} by{" "}
          {deadline.toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </span>
        {ready ? (
          <Button disabled={busy} onClick={claim}>
            Claim {format(p.Bonus)} USDC
          </Button>
        ) : (
          <Button asChild>
            <a href={deposited ? "/trade" : "/portfolio"}>
              {deposited ? "Go to trade" : "Go to portfolio"}
              <ArrowRight size={16} className="ml-2" />
            </a>
          </Button>
        )}
      </footer>
    </article>
  );
}

function OffersEmptyState({
  hasActiveRewards,
  onViewHistory,
}: {
  hasActiveRewards: boolean;
  onViewHistory?: () => void;
}) {
  return (
    <section
      aria-labelledby="rewards-empty-heading"
      className="flex flex-col items-center rounded-2xl border border-border/60 bg-card bg-gradient-to-b from-primary/5 to-transparent px-5 py-9 text-center shadow-sm sm:px-8 sm:py-12"
    >
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-primary/10 text-primary">
        <Gift size={24} aria-hidden="true" />
      </span>
      <h3 id="rewards-empty-heading" className="mt-4 text-lg font-semibold text-foreground">
        No offers available right now
      </h3>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">
        {hasActiveRewards
          ? "You can still track your active rewards above."
          : "When offers are available, they’ll appear here."}
      </p>
      {onViewHistory && (
        <Button type="button" variant="outline" size="sm" className="mt-5" onClick={onViewHistory}>
          View reward history
          <ArrowRight size={15} className="ml-2" aria-hidden="true" />
        </Button>
      )}
    </section>
  );
}

function Details({
  data,
  refresh,
}: {
  data: RewardResult;
  refresh: () => void;
}) {
  const { offers, entries = [] } = data;
  const [history, showHistory] = useState(false);
  const historyTab = useRef<HTMLButtonElement>(null);
  const available = offers.filter(
    (o) => !entries.some((p) => p.Offer.ID === o.ID),
  );
  const past = entries.filter((p) => p.Claimed || p.Status.endsWith("expired"));
  const active = entries.filter((p) => !past.includes(p));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(
    action: "activate" | "claim",
    c: RewardOffer,
    index?: number,
  ) {
    if (
      action === "activate" &&
      !window.confirm(
        "Activate this tier now? You cannot switch tiers. Your trading window starts immediately.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      await rewardAction(action, c, index);
      if (action === "claim")
        void walletStore.refreshBalances().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <>
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Rewards</h1>
        <p className="mt-1 text-muted-foreground">
          Track your offers and claim USDC in your Spot wallet.
        </p>
      </header>
      <div className="flex gap-6 border-b">
        {[false, true].map((h) => (
          <button
            key={String(h)}
            ref={h ? historyTab : undefined}
            aria-pressed={history === h}
            onClick={() => showHistory(h)}
            className={
              "border-b-2 pb-3 font-semibold " +
              (history === h
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground")
            }
          >
            {h ? "History (" + past.length + ")" : "Offers & progress"}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {history && !past.length && <p>No claimed or expired rewards yet.</p>}
      {history
        ? past.map((p) => (
            <article key={p.Offer.ID} className="rounded-xl border bg-card p-5">
              <div className="flex flex-wrap justify-between gap-2 font-semibold">
                <h2>
                  {p.Offer.Title} · {format(p.Offer.Tiers[p.Tier].Percent)}%
                </h2>
                <span>{p.Status}</span>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {p.Claimed
                  ? format(p.Bonus) +
                    " USDC credited to Spot · " +
                    new Date(p.Claimed).toLocaleString()
                  : format(p.Volume) +
                    " / " +
                    format(p.Offer.Tiers[p.Tier].Volume) +
                    " BI2XUSD traded · " +
                    new Date(p.ClaimBy || p.TradeBy).toLocaleString()}
              </p>
            </article>
          ))
        : active.map((p) => (
            <DepositTracker
              key={p.Offer.ID}
              entry={p}
              busy={busy}
              claim={() => act("claim", p.Offer)}
            />
          ))}
      {!history && (
        <>
          <div className="space-y-2">
            <h2 className="text-xl font-semibold">
              Available offers · {available.length}
            </h2>
            {available.length ? (
              <p className="text-sm text-muted-foreground">
                Choose one tier per campaign. The same qualifying deposit and
                futures trades can count toward multiple active campaigns.
              </p>
            ) : (
              <OffersEmptyState
                hasActiveRewards={active.length > 0}
                onViewHistory={past.length ? () => {
                  showHistory(true);
                  historyTab.current?.focus();
                } : undefined}
              />
            )}
          </div>
          {available.map((o) => {
            const eligible = data.eligible?.[o.ID];
            return (
              <section
                key={o.ID}
                className="rounded-2xl border bg-card shadow-sm overflow-hidden"
              >
                <header className="p-5 sm:px-6 flex flex-wrap gap-3 items-center justify-between border-b">
                  <h3 className="font-semibold text-lg flex items-center gap-3">
                    <span className="rounded-xl bg-primary/10 p-2 text-primary">
                      <Gift size={21} />
                    </span>
                    {o.Title}
                  </h3>
                  <span className="flex gap-2 items-center text-xs text-muted-foreground">
                    <CalendarDays size={15} />
                    Sign up and activate · {o.Start} – {o.End} UTC
                  </span>
                </header>
                <div className="p-5 sm:p-6 grid gap-4 md:grid-cols-2">
                  {o.Tiers.map((t, i) => (
                    <article
                      key={i}
                      className="rounded-xl border bg-gradient-to-br from-primary/5 to-transparent p-5 space-y-4 only:col-span-full"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-primary text-3xl font-bold">
                          {format(t.Percent)}%{" "}
                          <span className="text-base">bonus</span>
                        </h4>
                        <span className="text-sm font-semibold text-emerald-600">
                          Up to{" "}
                          {format(
                            String(
                              Math.floor(
                                Number(t.Max) * Number(t.Percent) * 10000,
                              ) / 1e6,
                            ),
                          )}{" "}
                          USDC
                        </span>
                      </div>
                      <dl className="text-sm space-y-3">
                        <div className="flex flex-wrap justify-between gap-1">
                          <dt className="text-muted-foreground">
                            First qualifying deposit
                          </dt>
                          <dd className="font-semibold">
                            {format(t.Min)} – {format(t.Max)} {o.Asset}
                          </dd>
                        </div>
                        <div className="flex flex-wrap justify-between gap-1">
                          <dt className="text-muted-foreground">
                            Futures volume
                          </dt>
                          <dd className="font-semibold">
                            {format(t.Volume)} BI2XUSD
                          </dd>
                        </div>
                      </dl>
                      {eligible === true && (
                        <Button
                          className="w-full"
                          disabled={busy}
                          onClick={() => act("activate", o, i)}
                        >
                          Activate {format(t.Percent)}% offer
                        </Button>
                      )}
                    </article>
                  ))}
                </div>
                <footer className="px-6 pb-5 text-sm text-muted-foreground space-y-2">
                  {eligible !== true && (
                    <p className="font-medium text-primary">
                      {eligible === false
                        ? "Your account was created outside this window."
                        : "Sign in with your wallet to activate an offer."}
                    </p>
                  )}
                  <p>
                    Deposit and trade within {o.TradeDays} days of activation.
                    Claim within {o.ClaimDays} days of reaching the target or
                    the voucher expires.
                  </p>
                  <details>
                    <summary className="cursor-pointer text-foreground">
                      Qualifying activity
                    </summary>
                    <p className="mt-2">{rules}</p>
                  </details>
                </footer>
              </section>
            );
          })}
        </>
      )}
    </>
  );
}
export default function Rewards({ admin = false }: { admin?: boolean }) {
  const wallet = useWallet();
  const query = useQuery({
    queryKey: ["rewards", admin, wallet.address, wallet.userId],
    queryFn: () => getRewards(admin),
    refetchInterval: admin ? false : 30000,
    refetchOnWindowFocus: !admin,
    gcTime: 0,
    retry: 1,
  });
  const Layout = admin ? AdminLayout : AppShell;
  return (
    <Layout>
      <main className="mx-auto max-w-6xl px-4 py-8 space-y-6">
        {admin && <h1 className="text-3xl font-bold">Manage rewards</h1>}
        {query.isLoading ? (
          "Loading rewards…"
        ) : query.isError || !query.data ? (
          <Button variant="outline" onClick={() => query.refetch()}>
            Unable to load rewards. Retry
          </Button>
        ) : admin ? (
          <Manager offers={query.data.offers} refresh={query.refetch} />
        ) : (
          <Details
            key={wallet.userId}
            data={query.data}
            refresh={query.refetch}
          />
        )}
      </main>
    </Layout>
  );
}
