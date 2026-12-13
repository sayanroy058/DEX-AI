import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, CalendarDays } from "lucide-react";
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

function Editor({ initial }: { initial?: RewardOffer }) {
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
            "Publish these terms? This replaces the current offer for new activations. Existing activations keep their terms.",
          )
        )
          return;
        pending(true);
        try {
          const saved = await saveRewards(offer);
          set(saved);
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

function Details({
  data,
  refresh,
}: {
  data: RewardResult;
  refresh: () => void;
}) {
  const { offer, entries = [] } = data;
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
      if (action === "claim") void walletStore.refreshBalances().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">{rules}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {entries.map((p) => {
        const t = p.Offer.Tiers[p.Tier];
        return (
          <article
            key={p.Offer.ID}
            className="space-y-3 rounded-xl border bg-card p-5"
          >
            <div className="flex flex-wrap justify-between gap-2 font-semibold">
              <h2>
                {p.Offer.Title} · {t.Percent}%
              </h2>
              <span className="text-primary">{p.Status}</span>
            </div>
            {p.Claimed ? (
              <p>
                Credited {format(p.Bonus)} USDC to Spot on{" "}
                {new Date(p.Claimed).toLocaleString()}
              </p>
            ) : (
              <>
                <p>
                  Deposit range {format(t.Min)}–{format(t.Max)} {p.Offer.Asset}{" "}
                  · Qualifying deposit {format(p.Deposit)} · Bonus{" "}
                  {format(p.Bonus)} USDC
                </p>
                <progress
                  className="w-full accent-primary"
                  value={Number(p.Volume)}
                  max={Number(t.Volume)}
                />
                <p>
                  {format(p.Volume)} / {format(t.Volume)} BI2XUSD futures volume
                </p>
                <p>
                  {p.ClaimBy ? "Claim deadline" : "Trading deadline"} ·{" "}
                  {new Date(p.ClaimBy || p.TradeBy).toLocaleString()}
                </p>
                {p.Status === "Ready to claim" && (
                  <Button disabled={busy} onClick={() => act("claim", p.Offer)}>
                    Claim {format(p.Bonus)} USDC
                  </Button>
                )}
              </>
            )}
          </article>
        );
      })}
      {offer && !entries.some((p) => p.Offer.ID === offer.ID) ? (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">{offer.Title}</h2>
          <p className="flex items-center gap-2">
            <CalendarDays size={18} />
            Sign up and activate from {offer.Start} through {offer.End} UTC
          </p>
          <p>
            Deposit and reach the trading target within {offer.TradeDays} days
            of activation. Claim within {offer.ClaimDays} days of reaching the
            target. Miss either deadline and the reward expires.
          </p>
          {!data.joined && (
            <p className="text-primary">
              {data.joined === false
                ? "This account is outside the signup window."
                : "Sign in with your wallet to activate an offer."}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {offer.Tiers.map((t, i) => (
              <article
                key={i}
                className="space-y-3 rounded-xl border bg-card p-6"
              >
                <h3 className="text-2xl font-bold text-primary">
                  {t.Percent}% USDC bonus
                </h3>
                <p>
                  Deposit {format(t.Min)}–{format(t.Max)} {offer.Asset}
                </p>
                <p>Futures target · {format(t.Volume)} BI2XUSD</p>
                <Button
                  disabled={!data.joined || busy}
                  onClick={() => act("activate", offer, i)}
                >
                  Activate offer
                </Button>
              </article>
            ))}
          </div>
        </section>
      ) : (
        !entries.length && <p>No active offers right now.</p>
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
        <header className="rounded-2xl border bg-gradient-to-r from-primary/10 to-violet-500/5 p-6">
          <h1 className="text-3xl font-bold flex items-center gap-3">
            <Gift className="text-primary" />
            {admin ? "Manage rewards" : "Rewards"}
          </h1>
          <p className="mt-2 text-muted-foreground">
            {admin
              ? "Set signup dates, deposit tiers and trading targets."
              : "Explore deposit offers and track your futures trading progress."}
          </p>
        </header>
        {query.isLoading ? (
          "Loading rewards…"
        ) : query.isError || !query.data ? (
          <Button variant="outline" onClick={() => query.refetch()}>
            Unable to load rewards. Retry
          </Button>
        ) : admin ? (
          <Editor initial={query.data.offer} />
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
