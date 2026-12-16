import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { createBot, type BotTemplate, type CreateBotRequest, type BotMarket } from "@/lib/botsApi";
import { useWallet, wallet } from "@/lib/useWallet";
import { registeredFuturesSymbols, registeredSpotSymbols } from "@/lib/backendMarkets";

// DCA frequency choices; the bots service takes the interval in seconds.
// Months/quarters/years use fixed 30/90/365-day lengths.
const DCA_FREQUENCIES: { label: string; seconds: number }[] = [
  { label: "Minutes", seconds: 60 },
  { label: "Hourly", seconds: 3600 },
  { label: "Daily", seconds: 86_400 },
  { label: "Weekly", seconds: 604_800 },
  { label: "Monthly", seconds: 2_592_000 },
  { label: "Quarterly", seconds: 7_776_000 },
  { label: "Yearly", seconds: 31_536_000 },
];

// Keep the minimum in sync with the bots API. BI2XUSD uses six decimal places.
const MIN_GRID_INVESTMENT = 10;

function gridInvestmentError(value: string, available: number | undefined, market: string): string | null {
  if (available === undefined || !Number.isFinite(available)) return `${market} available balance is unavailable.`;
  if (available < MIN_GRID_INVESTMENT) return `At least ${MIN_GRID_INVESTMENT} BI2XUSD must be available in your ${market} wallet.`;
  if (!/^(?:[0-9]+(?:\.[0-9]{0,6})?|\.[0-9]{1,6})$/.test(value)) return "Enter an amount with up to 6 decimal places.";
  const amount = Number(value);
  if (amount < MIN_GRID_INVESTMENT) return `Minimum investment is ${MIN_GRID_INVESTMENT} BI2XUSD.`;
  if (amount > available) return `Investment exceeds your ${market} available balance.`;
  return null;
}

// CreateBotModal renders a template's configurable params and POSTs a new bot.
// `symbol` and `investment` params map to the top-level CreateBotRequest fields;
// every other param is stored in the bot's config map (matching the Go API).
export function CreateBotModal({
  template,
  onClose,
  onCreated,
}: {
  template: BotTemplate | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { balances, balancesByArea } = useWallet();
  const [error, setError] = useState<string | null>(null);

  // Previously a hardcoded binary (Spot -> SPOT, else -> FUTURES), which
  // silently mis-submitted any Options-category template as FUTURES — the
  // backend's validateMarketStrategy then rejected it outright (an
  // "options_" strategy key requires market OPTIONS), so no Options template
  // could ever actually be created from this modal.
  const market: BotMarket | null = !template
    ? null
    : template.category === "Spot" ? "SPOT" : template.category === "Options" ? "OPTIONS" : "FUTURES";

  const walletBalance = market === "FUTURES"
    ? balancesByArea.FUTURES?.available
    : market === "SPOT"
      ? balances.find((b) => b.asset === "BI2XUSD")?.available
      : undefined;
  const walletBalanceLabel = market === "FUTURES" ? "Futures Available"
    : market === "SPOT" ? "Spot Available" : "Wallet Balance";

  // Live list of the exact engine-registered symbols for this template's
  // market — replaces a free-text "Trading Pair" field (which just showed
  // the template's static default, e.g. "BTC-USDT", a pair that was never
  // actually listed) with a dropdown of pairs that genuinely have a live
  // order book right now. Spot/futures only: OPTIONS templates aren't
  // creatable through this modal (see the market mapping above).
  const symbolOptions = useMemo(() => {
    if (market === "SPOT") return registeredSpotSymbols().map((r) => r.symbol);
    if (market === "FUTURES") return registeredFuturesSymbols().map((r) => r.symbol);
    return [];
  }, [market]);

  const capsGridInvestment = template?.key === "spot_grid" || template?.key === "futures_grid";

  const initializedTemplate = useRef<string | null>(null);
  useEffect(() => {
    if (!template) {
      initializedTemplate.current = null;
      return;
    }
    if (initializedTemplate.current === template.key) return;
    initializedTemplate.current = template.key;
    const defaults: Record<string, string> = {};
    for (const p of template.params) {
      if (capsGridInvestment && p.key === "investment") continue;
      defaults[p.key] = p.key === "symbol" ? symbolOptions[0] ?? "" : p.default ?? "";
    }
    if (template.key.endsWith("_dca")) defaults.intervalSec = String(DCA_FREQUENCIES[1].seconds);
    setValues(defaults);
    setName(template.title);
    setError(null);
    // symbolOptions intentionally omitted: it's derived from `market`, which
    // is itself derived from `template` — re-running this effect whenever
    // `template` changes already picks up the right default for the new
    // template's market.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template]);

  if (!template) return null;

  const isDca = template.key.endsWith("_dca");
  const hasMarginMode = template.params.some((p) => p.key === "marginMode");
  // Leverage only applies to Isolated margin; Cross keeps it locked at the default.
  const leverageLocked = hasMarginMode && (values.marginMode ?? "CROSS") !== "ISOLATED";
  const setValue = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const setMarginMode = (mode: string) =>
    setValues((v) => ({
      ...v,
      marginMode: mode,
      ...(mode !== "ISOLATED" ? { leverage: template.params.find((p) => p.key === "leverage")?.default ?? "1" } : {}),
    }));
  // Spot DCA's separate "Total Budget" is only a reference figure, so it's not shown.
  const visibleParams = template.params.filter((p) => !(template.key === "spot_dca" && p.key === "investment"));

  const marketName = market === "FUTURES" ? "Futures" : "Spot";
  const templateInvestment = Number(template.params.find((p) => p.key === "investment")?.default);
  // Derive the untouched default; the first user edit (even blank) takes precedence.
  const defaultGridInvestment = walletBalance !== undefined && walletBalance >= MIN_GRID_INVESTMENT
    && Number.isFinite(walletBalance) && templateInvestment >= MIN_GRID_INVESTMENT
    ? Math.min(templateInvestment, walletBalance).toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 6 })
    : "";
  const gridInvestment = values.investment ?? defaultGridInvestment;
  const gridError = capsGridInvestment ? gridInvestmentError(gridInvestment, walletBalance, marketName) : null;

  const submit = async () => {
    setError(null);
    if (capsGridInvestment) {
      // Recheck the newest wallet snapshot even if React has not repainted yet.
      const latest = wallet.get();
      const available = market === "FUTURES" ? latest.balancesByArea.FUTURES?.available
        : latest.balances.find((b) => b.asset === "BI2XUSD")?.available;
      const issue = gridInvestmentError(gridInvestment, available, marketName);
      if (issue) {
        setError(issue);
        return;
      }
    }
    setSubmitting(true);
    try {
      const config: Record<string, string> = {};
      let symbol = "";
      let investment = "";
      for (const p of template.params) {
        const v = capsGridInvestment && p.key === "investment" ? gridInvestment : values[p.key] ?? "";
        if (p.key === "symbol") symbol = v.toUpperCase();
        else if (p.key === "investment") investment = v;
        else config[p.key] = v;
      }
      if (!name.trim()) throw new Error("Name is required");
      if (!symbol) throw new Error("Trading pair is required");
      if (!investment) investment = "0";
      // market is always set here: it's derived from `template`, which the
      // early return above guarantees is non-null for the rest of this
      // component (including this closure).
      const body: CreateBotRequest = {
        name: name.trim(),
        strategy: template.key,
        market: market as BotMarket,
        symbol,
        investment,
        config,
        isPublic: false,
      };
      await createBot(body);
      onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create bot");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(template)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg border border-border bg-card text-foreground">
        <DialogHeader>
          <DialogTitle className="text-xl font-black">Create {template.title}</DialogTitle>
          <p className="text-sm text-muted-foreground">{template.desc}</p>
        </DialogHeader>

        <div className="space-y-4">
          <Field label="Bot Name">
            <input
              value={name}
              readOnly
              className="h-10 w-full cursor-not-allowed rounded-md border border-input bg-muted/40 px-3 text-sm text-muted-foreground outline-none"
            />
          </Field>

          <div className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-3 py-2 text-sm">
            <span className="text-muted-foreground">{walletBalanceLabel}</span>
            <span className="font-mono font-bold">
              {walletBalance === undefined
                ? "Unavailable"
                : `${walletBalance.toLocaleString(undefined, { maximumFractionDigits: capsGridInvestment ? 6 : 4 })} BI2XUSD`}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {visibleParams.map((p) => (
              <Field
                key={p.key}
                label={p.label}
                help={p.key === "symbol" ? "Only pairs with a live order book are listed" : p.key === "leverage" && leverageLocked ? "Select Isolated margin to set leverage" : p.help}
                required={p.required}
              >
                {p.key === "symbol" ? (
                  <select
                    value={values[p.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [p.key]: e.target.value }))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    {symbolOptions.length === 0 && <option value="">No live pairs available</option>}
                    {symbolOptions.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : isDca && p.key === "intervalSec" ? (
                  <select
                    value={values[p.key] ?? ""}
                    onChange={(e) => setValue(p.key, e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    {DCA_FREQUENCIES.map((f) => (
                      <option key={f.label} value={String(f.seconds)}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                ) : p.key === "side" && p.options ? (
                  <div className="grid h-10 grid-cols-2 gap-1 rounded-md bg-muted/35 p-1">
                    {[{ label: "Long", value: "BUY", on: "bg-buy text-buy-foreground" }, { label: "Short", value: "SELL", on: "bg-sell text-sell-foreground" }].map((o) => (
                      <button
                        key={o.value}
                        type="button"
                        onClick={() => setValue(p.key, o.value)}
                        className={cn("rounded text-sm font-bold transition-colors", values[p.key] === o.value ? o.on : "text-muted-foreground hover:text-foreground")}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                ) : p.type === "select" && p.options ? (
                  <select
                    value={values[p.key] ?? ""}
                    onChange={(e) => (p.key === "marginMode" ? setMarginMode(e.target.value) : setValue(p.key, e.target.value))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                  >
                    {p.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={capsGridInvestment && p.key === "investment" ? gridInvestment : values[p.key] ?? ""}
                    onChange={(e) => setValues((v) => ({ ...v, [p.key]: e.target.value }))}
                    placeholder={capsGridInvestment && p.key === "investment" ? "10 minimum" : p.default}
                    aria-invalid={capsGridInvestment && p.key === "investment" && Boolean(gridError)}
                    aria-describedby={capsGridInvestment && p.key === "investment" ? "grid-investment-help" : undefined}
                    disabled={p.key === "leverage" && leverageLocked}
                    inputMode={p.type === "number" || p.type === "interval" ? "decimal" : "text"}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                )}
              </Field>
            ))}
          </div>

          {capsGridInvestment && (
            <p id="grid-investment-help" className={cn("text-sm", gridError ? "text-sell" : "text-muted-foreground")}>
              {gridError ?? `Investment must be between ${MIN_GRID_INVESTMENT} BI2XUSD and your ${marketName} available balance.`}
            </p>
          )}
          {error && <div className="rounded-md border border-sell/40 bg-sell/10 px-3 py-2 text-sm text-sell">{error}</div>}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={submitting || symbolOptions.length === 0 || Boolean(gridError)}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {submitting ? "Creating…" : "Create Bot"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  help,
  required,
  children,
}: {
  label: string;
  help?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-bold text-muted-foreground">
        {label}
        {required && <span className="ml-0.5 text-primary">*</span>}
      </span>
      {children}
      {help && <span className={cn("block text-[11px] text-muted-foreground/70")}>{help}</span>}
    </label>
  );
}
