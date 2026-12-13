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

function Details({
  data,
  refresh,
}: {
  data: RewardResult;
  refresh: () => void;
}) {
  const { offers, entries = [] } = data;
  const [history, showHistory] = useState(false);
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
      <section className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-blue-700 via-indigo-600 to-violet-600 p-6 sm:p-9 text-white">
        <Gift
          aria-hidden
          className="absolute -right-4 -bottom-12 -z-10 rotate-12 opacity-10"
          size={240}
          strokeWidth={1.3}
        />
        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight">
          Rewards
        </h1>
        <p className="mt-2 text-indigo-50">
          Activate multiple offers and earn USDC for your Spot wallet.
        </p>
        <ol className="mt-6 grid grid-cols-2 sm:flex gap-3 sm:gap-6 text-sm font-medium">
          {["Activate", "Deposit", "Trade futures", "Claim USDC"].map(
            (step, i) => (
              <li key={step} className="flex items-center gap-2">
                <span className="grid place-items-center rounded-full bg-white/20 h-6 w-6">
                  {i + 1}
                </span>
                {step}
              </li>
            ),
          )}
        </ol>
      </section>
      <div className="flex gap-6 border-b">
        {[false, true].map((h) => (
          <button
            key={String(h)}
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
      {!history && active.length > 0 && (
        <h2 className="text-xl font-semibold">My rewards · {active.length}</h2>
      )}
      {history && !past.length && <p>No claimed or expired rewards yet.</p>}
      <div className="grid gap-4 md:grid-cols-2 empty:hidden">
        {(history ? past : active).map((p) => {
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
                    Deposit range {format(t.Min)}–{format(t.Max)}{" "}
                    {p.Offer.Asset} · Qualifying deposit {format(p.Deposit)} ·
                    Bonus {format(p.Bonus)} USDC
                  </p>
                  <progress
                    className="w-full accent-primary"
                    value={Number(p.Volume)}
                    max={Number(t.Volume)}
                  />
                  <p>
                    {format(p.Volume)} / {format(t.Volume)} BI2XUSD futures
                    volume
                  </p>
                  <p>
                    {p.ClaimBy ? "Claim deadline" : "Trading deadline"} ·{" "}
                    {new Date(p.ClaimBy || p.TradeBy).toLocaleString()}
                  </p>
                  {p.Status === "Ready to claim" && (
                    <Button
                      disabled={busy}
                      onClick={() => act("claim", p.Offer)}
                    >
                      Claim {format(p.Bonus)} USDC
                    </Button>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>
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
              <p>No more offers available right now.</p>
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
