import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, LockKeyhole, CalendarDays } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWallet } from "@/lib/useWallet";
import {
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
  Deadline: "",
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
  "Dates include the full day in UTC. Confirmed deposits of the selected asset during the signup window are added together. One tier applies to the total. Only executed futures trades after the first qualifying deposit count. Self-trades are excluded.";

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
            "Publish these terms? This replaces the current offer and recalculates progress for all users.",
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
          {rules} Editing this campaign recalculates eligibility. Unlocking a
          bonus does not transfer funds.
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
          {(["Start", "End", "Deadline"] as const).map((key, i) => (
            <label key={key}>
              {
                [
                  "Signup and deposits from",
                  "Signup and deposits through",
                  "Trade through",
                ][i]
              }
              <Input
                required
                type="date"
                min={i === 1 ? offer.Start : i === 2 ? offer.End : undefined}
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

function Details({ data }: { data: RewardResult }) {
  const o = data.offer;
  if (!o)
    return (
      <section className="rounded-2xl border bg-card px-6 py-16 text-center">
        <Gift className="mx-auto mb-4 text-primary" size={38} />
        <h2 className="text-xl font-semibold">No active offers</h2>
        <p className="mt-2 text-muted-foreground">
          Check back here for new deposit bonuses.
        </p>
      </section>
    );
  return (
    <section className="space-y-5 rounded-2xl border bg-card p-5 sm:p-8">
      <h2 className="text-2xl font-bold">{o.Title}</h2>
      <p className="flex gap-2 items-center flex-wrap">
        <CalendarDays size={18} />
        Join and deposit {o.Start} – {o.End} · Trade through {o.Deadline} UTC
      </p>
      <div className="rounded-xl bg-primary/5 p-5">
        {data.joined === undefined ? (
          "Sign in to see your progress."
        ) : !data.joined ? (
          "Your signup date falls outside this offer."
        ) : (
          <>
            <p>
              Confirmed deposits · {format(data.deposit)} {o.Asset}
            </p>
            {data.target ? (
              <>
                <p className="my-2 font-semibold">
                  {data.unlocked ? "Unlocked" : "Locked"} bonus ·{" "}
                  {format(data.bonus)} {o.Asset}
                </p>
                <progress
                  className="w-full accent-primary"
                  aria-label="Futures volume"
                  value={Math.min(Number(data.volume), Number(data.target))}
                  max={Number(data.target)}
                />
                <p>
                  {format(data.volume)} / {format(data.target)} BI2XUSD traded
                </p>
                <small>Bonus payouts are currently disabled.</small>
              </>
            ) : (
              "Your deposit total is outside the bonus tiers."
            )}
          </>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {o.Tiers.map((t) => (
          <article key={t.Min} className="rounded-xl border p-5 space-y-2">
            <strong className="text-primary text-2xl">
              {t.Percent}% bonus
            </strong>
            <p>
              Deposit {format(t.Min)} – {format(t.Max)} {o.Asset}
            </p>
            <p className="flex gap-2 items-center">
              <LockKeyhole size={16} />
              Unlock at {format(t.Volume)} BI2XUSD in futures volume
            </p>
          </article>
        ))}
      </div>
      <p className="text-muted-foreground text-sm">
        {rules} Bonus payouts are disabled.
      </p>
    </section>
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
          <Details data={query.data} />
        )}
      </main>
    </Layout>
  );
}
