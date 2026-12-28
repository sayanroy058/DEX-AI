import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { CrossLiquidationPreview } from "./CrossLiquidationPreview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { formatPrice } from "@/lib/mockData";
import { TrendingUp, TrendingDown, Info, Zap, Shield, Calculator, ChevronDown } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "sonner";
import { backendMarketFor, backendOptionsMarketFor, optionInstrumentSymbol, registeredTradeSymbolFor } from "@/lib/backendMarkets";
import { useOrders } from "@/lib/useOrders";
import { ApiError, getOptionChain, OptionChainEntry, SubmitOrderParams } from "@/lib/apiClient";
import { protectionFeedback, protectionTargetError } from "@/lib/attachedOrderIntent";
import { useWallet } from "@/lib/useWallet";
import { useMarketMetadata } from "@/lib/useMarketMetadata";
import { useIndexPrice } from "@/lib/useIndexPrice";
import { useSpotFeeQuote } from "@/lib/useSpotFeeQuote";
import { useFuturesFeeQuote } from "@/lib/useFuturesFeeQuote";
import { lockedLimitEstimate } from "@/lib/lockedLimitEstimate";
import { LockedLiquidationFee } from "./LockedLiquidationFee";
import { useSpotBuyQuote } from "@/lib/useSpotBuyQuote";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export type Side = "buy" | "sell";
type OrderType = "market" | "limit";
export type LimitPricePicker = (price: number) => void;
export type MarketMode = "spot" | "futures" | "options";
type MarginMode = "isolated" | "cross";
type OptionType = "call" | "put";
type ExitLeg = "take-profit" | "stop-loss";
type ExitPercentDraft = { text: string; entry: number; side: Side };

const isPositivePrice = (value: number) => Number.isFinite(value) && value > 0;
const percentSign = (value: number | null) => value === null || value === 0 ? "" : value > 0 ? "+" : "−";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// Manual numeric inputs: keep digits and a single decimal point only.
function sanitizeDecimal(value: string): string {
  const stripped = value.replace(/[^0-9.]/g, "");
  const dot = stripped.indexOf(".");
  return dot === -1 ? stripped : stripped.slice(0, dot + 1) + stripped.slice(dot + 1).replace(/\./g, "");
}

// Key the form by instrument, not by its live quote. A previous symbol's
// limit, size, protection and confirmation must not carry over.
export function TradePanel(props: React.ComponentProps<typeof TradeTicket>) {
  return <TradeTicket key={props.symbol + ":" + (props.mode ?? "")} {...props} />;
}

const incrementDecimals = (step: number) => step > 0
  ? (step.toFixed(8).replace(/0+$/, "").split(".")[1]?.length ?? 0)
  : 8;

function TradeTicket({
  symbol,
  price,
  selectedOption,
  mode: controlledMode,
  onModeChange,
  orders,
  initialSide,
  side: controlledSide,
  onSideChange,
  onLimitPricePickerChange,
}: {
  symbol: string;
  price: number;
  selectedOption?: OptionChainEntry | null;
  // For the trade page the active registered instrument determines this
  // mode; its Spot/Futures controls select the corresponding instrument.
  mode?: MarketMode;
  onModeChange?: (mode: MarketMode) => void;
  orders: ReturnType<typeof useOrders>;
  // The ordinary ticket manages its side internally. The expanded chart
  // controls it so both the floating buttons and in-ticket tabs stay in sync.
  initialSide?: Side;
  side?: Side;
  onSideChange?: (side: Side) => void;
  onLimitPricePickerChange?: (picker: LimitPricePicker | null) => void;
}) {
  const baseAsset = symbol.split("-")[0] || "BTC";
  const backendMarket = backendMarketFor(symbol);
  // Only BI2X currently has a real Spot order book (every other base asset
  // — BTC, ETH, SOL, etc. — is Futures-only; see backendMarkets.ts's own
  // doc comment on REGISTERED). The Spot tab is disabled for any other
  // base asset instead of letting the user select a mode with no live
  // market behind it.
  const hasSpotMarket = !!registeredTradeSymbolFor(baseAsset, "SPOT");
  const marketMetadata = useMarketMetadata(symbol);
  const indexPrice = useIndexPrice(baseAsset);
  // Splitting the display symbol (e.g. "BTC-PERP") gave "PERP" as the quote
  // asset for every futures market — marketMetadata.quoteCurrency is the
  // backend's actual answer (now BI2XUSD for both spot and futures) and is
  // always right, whatever the display symbol's suffix convention is.
  const quoteAsset = marketMetadata?.quoteCurrency || symbol.split("-")[1] || "BI2XUSD";
  const walletState = useWallet();
  const mode = controlledMode ?? (backendMarket?.market === "FUTURES" ? "futures" : "spot");
  const [localSide, setLocalSide] = useState<Side>(initialSide ?? "buy");
  const side = controlledSide ?? localSide;
  const setSide = (next: Side) => {
    if (controlledSide === undefined) setLocalSide(next);
    onSideChange?.(next);
  };
  const isSpotSell = mode === "spot" && side === "sell";
  const isSpotBuy = mode === "spot" && side === "buy";
  const isOptions = mode === "options";

  const quoteBalance = walletState.balances.find((b) => b.asset === quoteAsset)?.available ?? 0;
  const baseBalance = walletState.balances.find((b) => b.asset === baseAsset)?.available ?? 0;
  // Buys spend quote currency; spot sells spend the purchased base asset.
  const BALANCE = mode === "futures"
    ? walletState.balancesByArea.FUTURES?.available ?? 0
    : isSpotSell ? baseBalance : quoteBalance;
  // Real per-instrument options fee from the engine's /option-chain
  // response (symbol_configs, market=OPTIONS) — previously a hardcoded
  // 0.001 literal disconnected from actual fee configuration. Defaults to
  // that same 0.001 (0.1%) until the chain has loaded once, so there's no
  // flash of a $0 fee before the first fetch resolves.
  const [optionsTakerFeePct, setOptionsTakerFeePct] = useState(0.1);
  const leverageInputRef = useRef<HTMLInputElement>(null);
  const sizeInputRef = useRef<HTMLInputElement>(null);
  const [orderType, setOrderType] = useState<OrderType>("limit");
  const isSpotMarketBuy = isSpotBuy && orderType === "market";
  const [spotMarketBuyMode, setSpotMarketBuyMode] = useState<"budget" | "fixed">("budget");
  const isSpotBudgetBuy = isSpotMarketBuy && spotMarketBuyMode === "budget";
  const [marginMode, setMarginMode] = useState<MarginMode>("isolated");
  const [leverage, setLeverage] = useState(10);
  const [reduceOnly, setReduceOnly] = useState(false);
  // Legacy market-order cap. Not used for quote-budget Spot market buys.
  const slippageBps = "50";
  const spotFees = useSpotFeeQuote(mode === "spot" && walletState.connected ? walletState.userId : undefined);
  const futuresFees = useFuturesFeeQuote(
    mode === "futures" && walletState.connected ? walletState.userId : undefined,
    backendMarket?.market === "FUTURES" ? backendMarket.symbol : undefined,
  );
  const futuresFeeUnavailable = mode === "futures" && walletState.connected && !futuresFees.rates;
  const feeLock = mode === "futures" && marginMode === "isolated" && !reduceOnly ? futuresFees.rates?.feeLock : null;
  // A live indicative mark cannot enforce a fee-inclusive bound on a Market fill.
  const feeLockMarketBlocked = !!feeLock && orderType === "market";
  const feeLockPreviewOnly = mode === "futures" && futuresFees.rates?.feeLock?.previewOnly === true;
  const feeRate = mode === "spot" ? spotFees.rates?.taker ?? 0
    : isOptions ? optionsTakerFeePct / 100 : futuresFees.rates?.taker ?? Number(marketMetadata?.takerFeePct ?? 0) / 100;
  // Reserve the larger of maker/taker fees for limit orders. The engine
  // quotes and enforces the total budget for Spot market buys.
  const holdRate = Math.max(feeRate, mode === "spot" ? spotFees.rates?.maker ?? 0
    : futuresFees.rates?.maker ?? Number(marketMetadata?.makerFeePct ?? 0) / 100);
  const capFactor = orderType === "market" && side === "buy" ? 1 + Number(slippageBps) / 10000 : 1;
  const maxSpendable = isSpotBuy ? (isSpotMarketBuy ? BALANCE : spotFees.rates ? BALANCE / (1 + holdRate) : 0)
    : mode === "futures" && !reduceOnly ? (futuresFeeUnavailable || feeLockMarketBlocked ? 0
      : BALANCE / ((1 + (holdRate + (feeLock?.reserveRate ?? 0)) * leverage) * capFactor))
    : BALANCE;
  const [marketConfirmOpen, setMarketConfirmOpen] = useState(false);
  const [leverageInput, setLeverageInput] = useState("10");
  const [isCustomLeverageOpen, setIsCustomLeverageOpen] = useState(false);
  const [sizePct, setSizePct] = useState(25);
  const [sizeIsManual, setSizeIsManual] = useState(false);
  const sizeDecimals = isSpotMarketBuy || feeLock ? 6 : isSpotSell ? 8 : 2;
  const availableRaw = Math.round(BALANCE * 1e6);
  const percentBudget = useCallback((percent: number) => Math.floor(availableRaw * percent / 100), [availableRaw]);
  const formatPercentSize = useCallback((percent: number) => isSpotMarketBuy
    ? (Math.max(0, percentBudget(percent)) / 1e6).toFixed(6)
    : (maxSpendable * (percent / 100)).toFixed(sizeDecimals), [isSpotMarketBuy, maxSpendable, percentBudget, sizeDecimals]);
  const [sizeInput, setSizeInput] = useState((maxSpendable * 0.25).toFixed(2));
  useEffect(() => {
    if (!sizeIsManual) setSizeInput(formatPercentSize(sizePct));
  }, [formatPercentSize, sizePct, sizeIsManual]);
  useEffect(() => {
    if (!sizeIsManual) return;
    const amount = Number(sizeInput);
    setSizePct(maxSpendable > 0 && Number.isFinite(amount) ? clamp(amount / maxSpendable * 100, 0, 100) : 0);
  }, [sizeInput, maxSpendable, sizeIsManual]);
  useEffect(() => { setSizeIsManual(false); }, [symbol, mode, side]);
  const tickSize = Number(marketMetadata?.tickSize ?? 0);
  const tickDecimals = incrementDecimals(tickSize);
  const [limitPrice, setLimitPrice] = useState(price > 0 ? price.toFixed(tickDecimals) : "");
  // useState(price...) above only reads `price` on first render. `price` is
  // 0 (or a mock value) until the real live-price hook resolves — usually
  // a few hundred ms after mount — so without this effect, limitPrice stays
  // frozen at whatever `price` happened to be at that first render (a stale
  // mock number like $67,432.50 sitting next to a header correctly showing
  // $79,602). Re-sync to the live price automatically UNTIL the user
  // actually edits the field themselves — editedPriceRef flips true the
  // moment they type, so a live price update never clobbers what they
  // typed mid-edit.
  //
  // Fixed 2026-09-15: editedPriceRef used to flip true only inside onChange,
  // leaving a real window — between the user clicking/tabbing into the
  // field and their first keystroke actually committing — during which a
  // live price tick (the SSE index-price stream pushes roughly once a
  // second, see useIndexPrice) could still land and overwrite whatever was
  // there. Reported symptom: typing a price like 5.16 and having it snap
  // back to the live market price (e.g. 5.15) moments later. Flipping the
  // ref on focus too closes that window — the guard is active from the
  // moment the user interacts with the field, not only after their first
  // character registers.
  const editedPriceRef = useRef(false);
  useEffect(() => {
    if (editedPriceRef.current) return;
    setLimitPrice(price > 0 ? price.toFixed(tickDecimals) : "");
  }, [price, tickDecimals]);
  // The sibling order book may edit only the active Limit ticket. Treat a
  // picked level as a manual price so live updates cannot overwrite it.
  useLayoutEffect(() => {
    if (!onLimitPricePickerChange || orderType !== "limit" || isOptions) return;
    onLimitPricePickerChange((level) => {
      if (!isPositivePrice(level)) return;
      editedPriceRef.current = true;
      setLimitPrice(level.toLocaleString("en-US", {
        useGrouping: false,
        minimumFractionDigits: tickSize > 0 ? tickDecimals : 0,
        maximumFractionDigits: 20,
      }));
    });
    return () => onLimitPricePickerChange(null);
  }, [isOptions, onLimitPricePickerChange, orderType, tickDecimals, tickSize]);
  // TP/SL is an optional attachment on any order (Market or Limit), not a
  // separate order type — the user checks Take Profit and/or Stop Loss and
  // enters a price for whichever is enabled. R:R only means anything once
  // BOTH are enabled (a ratio needs two sides), so it's hidden otherwise.
  const [tpEnabled, setTpEnabled] = useState(false);
  const [slEnabled, setSlEnabled] = useState(false);
  // Spot sell entries reject an attached TP/SL server-side (backend only
  // supports TP/SL on spot BUY entries, and on futures); previously the
  // toggles stayed enabled here so a user filled out TP/SL for a spot sell
  // and only found out it was rejected after submitting. Force both off
  // whenever the form is in that state, matching the toggles being hidden.
  useEffect(() => {
    if (isSpotSell) {
      setTpEnabled(false);
      setSlEnabled(false);
    }
  }, [isSpotSell]);
  const [tpTarget, setTp] = useState<string | null>(null);
  const [slTarget, setSl] = useState<string | null>(null);
  // Retain the text while editing a percentage, including its precision.
  // Editing an absolute target instead returns the percentage to being derived.
  const [tpDraft, setTpDraft] = useState<ExitPercentDraft | null>(null);
  const [slDraft, setSlDraft] = useState<ExitPercentDraft | null>(null);
  const exitHelpId = useId();
  const [optType, setOptType] = useState<OptionType>("call");
  const [expiry, setExpiry] = useState("7D");
  const [strike, setStrike] = useState((Math.round(price / 100) * 100).toString());
  const [chain, setChain] = useState<OptionChainEntry[]>([]);
  const editedStrikeRef = useRef(false);

  // TRD-L1: the Options tab's TabsTrigger is disabled (options orders are
  // rejected server-side regardless), but this effect used to still fire
  // from a click in Index.tsx's option-chain table, force-switching into
  // that same disabled mode via setMode/onModeChange — a dead path a user
  // could still reach even though the tab itself was unclickable. Left as
  // prefilling optType/strike only (harmless bookkeeping if this feature is
  // ever re-enabled) without actually forcing the panel into Options mode.
  useEffect(() => {
    if (!selectedOption) return;
    setOptType(selectedOption.optionType === "CALL" ? "call" : "put");
    editedStrikeRef.current = true;
    setStrike(selectedOption.strike);
  }, [selectedOption]);

  // Same staleness bug as limitPrice: the initial useState only reads
  // `price` once, before the real live price has resolved. Keep the
  // suggested strike following the live price until the user picks a real
  // contract from the chain (selectedOption, above) or edits it directly.
  useEffect(() => {
    if (editedStrikeRef.current) return;
    if (price > 0) setStrike((Math.round(price / 100) * 100).toString());
  }, [price]);
  useEffect(() => {
    editedStrikeRef.current = false;
  }, [symbol]);

  useEffect(() => {
    if (!isCustomLeverageOpen) return;
    leverageInputRef.current?.focus();
    leverageInputRef.current?.select();
  }, [isCustomLeverageOpen]);

  useEffect(() => {
    if (mode !== "options") return;
    const backendOptions = backendOptionsMarketFor(baseAsset);
    if (!backendOptions) return;
    let cancelled = false;
    getOptionChain(backendOptions.symbol)
      .then((res) => {
        if (cancelled) return;
        setChain(res.chain);
        const pct = Number(res.takerFeePct);
        if (Number.isFinite(pct) && pct >= 0) setOptionsTakerFeePct(pct);
      })
      .catch(() => { if (!cancelled) setChain([]); });
    return () => { cancelled = true; };
  }, [mode, baseAsset]);

  const isSpot = mode === "spot";
  const isFutures = mode === "futures";
  const isIsolatedMargin = marginMode === "isolated";
  const effLeverage = isSpot ? 1 : leverage;

  // maxSpendable (declared above, near BALANCE) already accounts for the
  // spot-buy fee-inclusive reservation, so sizing off it here keeps this in
  // sync with the sizeInput box without repeating the (1 + feeRate) math.
  const parsedSize = Number(sizeInput);
  const spendAmount = sizeIsManual
    ? (Number.isFinite(parsedSize) ? clamp(parsedSize, 0, maxSpendable) : 0)
    : maxSpendable * (sizePct / 100);
  // Limits work without a live quote. Market orders must use a live
  // exchange quote, never a fallback index estimate.
  const limitEntry = Number(limitPrice);
  // A Spot market-buy input is a quote-currency spend ceiling including fees.
  // Preserve all six wallet digits at 100%, rather than rounding to cents.
  // Split custom input as decimal text so e.g. 1.000001 never loses one
  // wallet unit due to floating-point multiplication. Extra digits round down.
  const [whole = "", fraction = ""] = sizeInput.split(".");
  const customRaw = Number(whole) * 1e6 + Number(fraction.slice(0, 6).padEnd(6, "0"));
  const budgetRaw = sizeIsManual ? Math.min(customRaw, availableRaw) : percentBudget(sizePct);
  const spotBudget = Number.isSafeInteger(budgetRaw) ? (Math.max(0, budgetRaw) / 1e6).toFixed(6) : "0.000000";
  const spotBuy = useSpotBuyQuote(
    isSpotMarketBuy && spotFees.rates && walletState.connected ? walletState.userId : undefined,
    backendMarket?.symbol ?? "", spotBudget, spotFees.rates?.taker.toString(), isSpotBudgetBuy ? undefined : slippageBps,
  );
  const spotOrderQuote = isSpotMarketBuy ? spotBuy.quote : undefined;
  const latestSpotBuy = useRef(spotBuy);
  latestSpotBuy.current = spotBuy;
  const requestedPrice = isSpotMarketBuy ? Number(spotOrderQuote?.bestAsk ?? 0) : orderType === "limit" ? limitEntry : price;
  const sizingPrice = isPositivePrice(requestedPrice) ? requestedPrice : 0;
  const sizeUsd = isSpotSell ? spendAmount * sizingPrice : spendAmount;
  const lotSize = Number(marketMetadata?.lotSize ?? 0);
  // A Spot sell can liquidate dust, down to one wallet unit.
  const quantityStep = isSpotSell ? 0.000001 : lotSize;
  const quantityDecimals = incrementDecimals(quantityStep);
  const rawPositionSize = isSpotSell ? spendAmount : sizingPrice > 0 ? sizeUsd * effLeverage / sizingPrice : 0;
  const units = quantityStep > 0 ? rawPositionSize / quantityStep : 0;
  const lockedSizing = feeLock && !feeLockMarketBlocked && marketMetadata?.market === "FUTURES" &&
    marketMetadata.displaySymbol === symbol && marketMetadata.symbol === backendMarket?.symbol
    ? lockedLimitEstimate({
      wallet: BALANCE, percent: sizePct, desiredMargin: sizeIsManual ? sizeInput : undefined, price: limitPrice,
      tickSize: marketMetadata.tickSize, lotSize: marketMetadata.lotSize,
      maxQuantity: marketMetadata.maxQuantity, maxPrice: marketMetadata.maxPrice,
      leverage: effLeverage, openingRate: holdRate, reserveRate: feeLock.reserveRate,
    }) : null;
  const feeLockInputUnavailable = !!feeLock && !lockedSizing;
  const positionSize = isSpotMarketBuy ? Number(spotOrderQuote?.qty ?? 0)
    : feeLock ? Number(lockedSizing?.quantity ?? 0)
    : Number((Math.floor(units + Number.EPSILON * units) * quantityStep).toFixed(quantityDecimals));
  // The budget quote estimates fills from live asks. The engine derives
  // the actual quantity again when the order is matched.
  const orderValue = isSpotMarketBuy ? Number(spotOrderQuote?.orderValue ?? 0) : lockedSizing?.orderValue ?? positionSize * sizingPrice;
  const margin = lockedSizing?.margin ?? orderValue / effLeverage;
  // The private quote carries the active engine policy. Never add the
  // liquidation fee simply because it is configured. Until an authorized
  // engine rollout changes that policy, its trigger remains maintenance-only.
  const mmr = futuresFees.rates?.maintenance ?? Number(marketMetadata?.maintenanceMarginRatePct ?? 0) / 100;
  const triggerRate = mmr + (futuresFees.rates?.policy === "fee-aware" ? futuresFees.rates.liquidation : 0);
  const hasLivePrice = isPositivePrice(price);
  const hasFreshIndex = indexPrice?.base === baseAsset && indexPrice.fresh && isPositivePrice(indexPrice.lastPrice);
  // Limit previews must never fall back to a market quote when the limit is blank.
  const entryReference = isSpotMarketBuy ? sizingPrice : orderType === "limit"
    ? (isPositivePrice(limitEntry) ? limitEntry : 0)
    : hasLivePrice ? price : hasFreshIndex ? indexPrice.lastPrice : 0;
  const hasMarginRate = (!!futuresFees.rates || marketMetadata?.maintenanceMarginRatePct != null)
    && Number.isFinite(triggerRate) && triggerRate >= 0 && triggerRate < 1;
  const liqPrice = side === "buy"
    ? (entryReference * (1 - 1 / effLeverage)) / (1 - triggerRate)
    : (entryReference * (1 + 1 / effLeverage)) / (1 + triggerRate);
  // At leverage 1 (full notional posted as margin, no borrowing), a long's
  // liq price formula above collapses to exactly entry*(1-1/1)/(1-MMR) = 0 —
  // verified against the backend's real trigger condition directly (not
  // just this simplified formula): margin already equals the full notional,
  // so (margin + PnL) / notional never drops below MMR for any mark price
  // above zero. That $0 is mathematically correct, but shown as a bare
  // number it reads as "you'll be liquidated once price hits zero" (real,
  // if extreme, risk) rather than its true meaning: this position has no
  // liquidation risk at all at 1x. hasLiquidationRisk gates the display so
  // the UI says so directly instead of showing a misleading "$0.00000000".
  const hasLiquidationRisk = effLeverage > 1 || side === "sell";
  // Limits can execute immediately or rest; show the same conservative
  // worst case used for margin plus fee sizing, with no upfront liq. fee.
  const fee = isSpotMarketBuy ? Number(spotOrderQuote?.fee ?? 0)
    : lockedSizing?.openingFee ?? orderValue * ((isSpot || isFutures) && orderType === "limit" ? holdRate : feeRate);
  const emptyBudgetPreview = isSpotBudgetBuy && !spotOrderQuote;
  const feeDisplay = emptyBudgetPreview ? "$0.00"
    : (isSpot && (!spotFees.rates || (isSpotMarketBuy && !spotOrderQuote))) || futuresFeeUnavailable || feeLockInputUnavailable
      ? "Unavailable" : `$${fee.toFixed(4)}`;
  const orderValueLabel = emptyBudgetPreview ? "$0.00"
    : isSpotMarketBuy && !spotOrderQuote ? "Unavailable" : orderValue > 0 && orderValue < 1
    ? `$${orderValue.toLocaleString(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 8 })}`
    : `$${orderValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  const direction = side === "buy" ? 1 : -1;
  const exitPriceFromPercent = (leg: ExitLeg, percent: number) => {
    const sign = leg === "take-profit" ? 1 : -1;
    const computed = entryReference * (1 + direction * sign * percent / 100);
    const target = isPositivePrice(computed) ? computed.toFixed(2) : "";
    return isPositivePrice(Number(target)) ? target : "";
  };
  const tp = tpTarget ?? exitPriceFromPercent("take-profit", 5);
  const sl = slTarget ?? exitPriceFromPercent("stop-loss", 3);
  const distanceFromEntry = (target: string) => {
    const targetPrice = Number(target);
    if (!entryReference || !isPositivePrice(targetPrice)) return null;
    const distance = (targetPrice - entryReference) / entryReference * 100 * direction;
    return Number.isFinite(distance) ? distance : null;
  };
  const tpPct = distanceFromEntry(tp);
  const slPct = distanceFromEntry(sl);
  const formatExitPercent = (draft: ExitPercentDraft | null, value: number | null) => {
    if (draft && draft.entry === entryReference && draft.side === side) return draft.text;
    return value === null ? "" : Math.abs(value).toFixed(1);
  };
  const editExitPercent = (leg: ExitLeg, value: string) => {
    const input = sanitizeDecimal(value);
    const percent = input === "" ? NaN : Number(input);
    const draft = { text: input, entry: entryReference, side };
    const target = exitPriceFromPercent(leg, percent);
    if (leg === "take-profit") {
      setTpDraft(draft);
      setTp(target);
    } else {
      setSlDraft(draft);
      setSl(target);
    }
  };
  const tpError = !tpEnabled || !entryReference ? "" : tpPct === null
    ? "Enter a valid take-profit price."
    : tpPct <= 0 ? `Take profit must be ${side === "buy" ? "above" : "below"} the entry price.` : "";
  const slError = !slEnabled || !entryReference ? "" : slPct === null
    ? "Enter a valid stop-loss price."
    : slPct >= 0 ? `Stop loss must be ${side === "buy" ? "below" : "above"} the entry price.` : "";
  const showRR = !isSpotBudgetBuy && tpEnabled && slEnabled;
  const ratio = tpPct !== null && tpPct > 0 && slPct !== null && slPct < 0 ? tpPct / -slPct : NaN;
  const rr = Number.isFinite(ratio) ? `1 : ${ratio.toFixed(2)}` : "—";

  const strikeNum = parseFloat(strike) || price;
  const days = parseInt(expiry) || 7;
  const intrinsic = optType === "call" ? Math.max(0, price - strikeNum) : Math.max(0, strikeNum - price);
  const timeValue = price * 0.02 * Math.sqrt(days / 30);
  const modeledPremium = intrinsic + timeValue;
  // chainMatch is the single source of truth for "the" contract at the
  // current strike/type — it comes from the same getOptionChain() fetch
  // that populates Index.tsx's chain table (via selectedOption above), so
  // there's no separate selectedOption-vs-chain reconciliation needed.
  const chainMatch = chain.find(
    (c) => c.optionType === optType.toUpperCase() && Math.abs(parseFloat(c.strike) - strikeNum) < 0.000001
  );
  const activeOption = chainMatch ?? null;
  const optionPrice = chainMatch
    ? side === "buy" ? parseFloat(chainMatch.ask) : parseFloat(chainMatch.bid)
    : modeledPremium;
  const optionPriceType = chainMatch ? (side === "buy" ? "Ask" : "Bid") : "Est.";
  // Contracts sized off the dollar amount the user actually dialed in via
  // the shared Size box/slider (sizeUsd, same one spot/futures use) divided
  // by the per-contract cost — previously `sizePct / 10`, a flat formula
  // giving 0.1-10 contracts regardless of account balance, option price, or
  // strike, completely disconnected from what the user could actually
  // afford or what the engine would actually require.
  //
  // Buyer's per-contract cost is the premium itself (optionPrice). Writer
  // (seller) collateral is approximated here as the full cash-secured
  // strike*1 — the same conservative worst case the engine used before the
  // margin-floor model (risk.shortOptionMargin) landed. The floor model can
  // only *reduce* the writer's real requirement from that number depending
  // on live spot/premium the frontend doesn't replicate exactly, so sizing
  // off the conservative floor here never lets the size box promise more
  // contracts than the account can actually afford — it can only be
  // pleasantly surprised that less margin was actually locked.
  const perContractCost = side === "buy" ? optionPrice : strikeNum;
  const contracts = perContractCost > 0 ? sizeUsd / perContractCost : 0;
  const optionTotal = optionPrice * contracts;

  const handleSubmit = async (confirmedMarketOrder = false) => {
    if (isOptions) {
      const backendOptions = backendOptionsMarketFor(baseAsset);
      if (!backendOptions || !chainMatch) {
        toast.error("Option not available", {
          description: "No live contract for this strike/expiry yet.",
        });
        return;
      }
      try {
        const instrumentSymbol = optionInstrumentSymbol(
          baseAsset,
          strikeNum,
          chainMatch.expiry,
          optType.toUpperCase() as "CALL" | "PUT"
        );
        const res = await orders.place({
          symbol: instrumentSymbol,
          market: "OPTIONS",
          side: side === "buy" ? "BUY" : "SELL",
          type: orderType === "market" ? "MARKET" : "LIMIT",
          price: orderType === "market" ? undefined : optionPrice.toFixed(2),
          qty: contracts.toFixed(2),
          optionType: optType.toUpperCase() as "CALL" | "PUT",
          strike: strikeNum.toString(),
          expiry: chainMatch.expiry,
        });
        toast.success(`${side.toUpperCase()} ${optType.toUpperCase()} placed`, {
          description: `Order ${res.orderId.slice(0, 8)} · status ${res.status} · filled ${res.filled}`,
        });
      } catch (err) {
        toast.error("Order failed", { description: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (!backendMarket) {
      // Previously showed a fake success toast here — the order was never
      // submitted anywhere, but the UI told the user it had been placed.
      // Match the options-mode pattern above: an honest "not available"
      // error, not a fabricated fill.
      toast.error(`${symbol} isn't available to trade yet`, {
        description: "This market isn't live on the exchange yet — try BI2X-BI2XUSD, BTC-PERP, or ETH-PERP.",
      });
      return;
    }

    if (feeLockPreviewOnly) return;
    if (feeLockInputUnavailable) {
      toast.error(feeLockMarketBlocked ? "Use a Limit order for a position with a fee lock." :
        "The fee lock estimate is unavailable. Check the price and size.");
      return;
    }

    const ticketMarket = mode === "spot" ? "SPOT" : "FUTURES";
    if (backendMarket.market !== ticketMarket) {
      toast.error("Selected market does not match the trade ticket", {
        description: "Select the instrument again before placing an order.",
      });
      return;
    }

    // The market metadata hook can briefly hold the previous instrument while
    // the selection changes. Never validate one market with another's rules.
    if (!marketMetadata || marketMetadata.market !== ticketMarket
      || marketMetadata.symbol !== backendMarket.symbol || marketMetadata.displaySymbol !== symbol) {
      toast.error("Market configuration unavailable", {
        description: "Order validation is waiting for the exchange market configuration. Please try again shortly.",
      });
      return;
    }

    // Was orderType.toUpperCase(), typed as plain `string` — TypeScript
    // couldn't narrow it to SubmitOrderParams' "LIMIT" | "MARKET" | ... union,
    // which is what made parentOrder below fail to type-check at its two
    // call sites. The ternary form (matching the equivalent cast already
    // used elsewhere in this file) keeps the literal type.
    const engineOrderType: "LIMIT" | "MARKET" = orderType === "market" ? "MARKET" : "LIMIT";
    if (isSpotMarketBuy && !spotBuy.isFresh()) {
      toast.error(spotBuy.error ?? "The Spot buy quote is unavailable. Review the latest quote and try again.");
      return;
    }
    const minNotional = Number(marketMetadata.minNotional);
    const isMultiple = (value: number, increment: number) =>
      increment > 0 && Math.abs(value / increment - Math.round(value / increment)) < 1e-7;
    if (!marketMetadata.enabledOrderTypes.includes(engineOrderType)) {
      toast.error("Order type unavailable", { description: `${engineOrderType} is not enabled for ${symbol}.` });
      return;
    }
    if (!Number.isFinite(requestedPrice) || requestedPrice <= 0 || requestedPrice > Number(marketMetadata.maxPrice)) {
      toast.error("Invalid price", { description: `Enter a price up to ${marketMetadata.maxPrice}.` });
      return;
    }
    if (orderType === "limit" && (!isMultiple(requestedPrice, tickSize) || Number(requestedPrice.toFixed(tickDecimals)) !== requestedPrice)) {
      toast.error("Invalid price increment", { description: `Price must be a multiple of ${marketMetadata.tickSize}.` });
      return;
    }
    const allowsDustSpotSell = isSpot && side === "sell";
    if (!Number.isFinite(positionSize) || positionSize <= 0 || positionSize > Number(marketMetadata.maxQuantity) || (!isSpotMarketBuy && !allowsDustSpotSell && !isMultiple(positionSize, lotSize))) {
      toast.error("Invalid size", { description: `Size must be a multiple of ${marketMetadata.lotSize}.` });
      return;
    }
    if (!isSpotMarketBuy && !allowsDustSpotSell && orderValue < minNotional) {
      toast.error("Order below minimum", { description: `Minimum notional is ${marketMetadata.minNotional}.` });
      return;
    }
    if (isFutures && marketMetadata.maxLeverage && leverage > marketMetadata.maxLeverage) {
      toast.error("Leverage exceeds market maximum", { description: `Maximum leverage is ${marketMetadata.maxLeverage}x.` });
      return;
    }

    const hasTpsl = tpEnabled || slEnabled;
    if (isSpotBudgetBuy && hasTpsl) {
      toast.error("Clear the selected take profit or stop loss before placing a Spot budget buy.");
      return;
    }
    if (hasTpsl && ((isSpot && side === "sell") || (isFutures && reduceOnly))) {
      toast.error("Take profit and stop loss can only be attached to a position entry.");
      return;
    }
    const protectionError = protectionTargetError(
      side, requestedPrice, tpEnabled ? tp : undefined, slEnabled ? sl : undefined,
    );
    if (protectionError) {
      toast.error(protectionError);
      return;
    }
    const isMarketExecution = orderType === "market";
    if (isFutures && isMarketExecution && leverage > 1 && !confirmedMarketOrder) {
      setMarketConfirmOpen(true);
      return;
    }

    const exitSide = side === "buy" ? "SELL" : "BUY";
    const futuresParams = isFutures
      ? { leverage, marginMode: marginMode.toUpperCase() as "ISOLATED" | "CROSS", ...(reduceOnly ? { reduceOnly: true } : {}) }
      : {};

    if (isSpot) {
      const quote = await spotFees.refreshForSubmit();
      if (quote !== "ready") {
        toast.error(quote === "changed" ? "Spot fees changed. Review the updated estimate and submit again."
          : "Spot fees are unavailable. Please try again shortly.");
        return;
      }
    }

    if (isFutures && walletState.connected && !reduceOnly) {
      const quote = await futuresFees.refreshForSubmit();
      if (quote !== "ready") {
        toast.error(quote === "changed" ? "Futures fees changed. Review the updated estimate and submit again."
          : "Futures fees are unavailable. Please try again shortly.");
        return;
      }
    }

    if (isSpotMarketBuy && (latestSpotBuy.current.key !== spotBuy.key || !latestSpotBuy.current.isFresh())) {
      toast.error("Your Spot buy estimate changed or expired. Review it and submit again.");
      return;
    }

    try {
      const parentOrder: SubmitOrderParams = {
        symbol: backendMarket.symbol,
        market: backendMarket.market,
        side: side === "buy" ? "BUY" : "SELL",
        type: engineOrderType,
        price: orderType === "market" ? undefined : requestedPrice.toFixed(tickDecimals),
        qty: isSpotBudgetBuy ? "0" : spotOrderQuote?.qty ?? (lockedSizing?.quantity || positionSize.toFixed(quantityDecimals)), account: "",
        ...(isSpotBudgetBuy ? { spotQuoteBudget: spotBudget }
          : spotOrderQuote ? { spotMaxPrice: spotOrderQuote.maxPrice, spotMaxSpend: spotOrderQuote.maxSpend } : {}),
        ...(!isSpotBudgetBuy && isMarketExecution && Number(slippageBps) >= 0 ? { slippageBps: Math.round(Number(slippageBps)) } : {}),
        ...futuresParams,
      };
      const res = hasTpsl
        ? await orders.placeAttached(parentOrder,
            // Take-profit is a LIMIT leg (it closes at a favorable price the
            // market rises/falls TO, so it can rest as a normal resting
            // order), not a STOP — sending it as { type: "STOP", stopPrice }
            // with no price left the engine's take-profit query param
            // (tpPrice) always empty, so the leg was silently never created:
            // the order succeeded, the toast confirmed it, but no TP ever
            // existed. Stop-loss stays STOP (it closes only once the market
            // moves AGAINST the position past a trigger).
            // qty here is intentionally the parent's requested size, not a
            // placeholder (TRD-M2): the engine always re-sizes a TP/SL leg
            // to the entry's actual filled quantity (see attached.Group's
            // ProtectedQty) regardless of what's sent, but sending the real
            // requested size instead of a "0" stand-in keeps the wire
            // payload self-describing rather than silently-always-ignored.
            tpEnabled ? { ...parentOrder, side: exitSide, type: "LIMIT", price: tp } : undefined,
            slEnabled ? { ...parentOrder, side: exitSide, type: "STOP", stopPrice: sl } : undefined)
        : await orders.place(parentOrder);
      toast.success(`${side.toUpperCase()} ${orderType.toUpperCase()} placed`, {
        description: `Order ${res.orderId.slice(0, 8)} · status ${res.status} · filled ${res.filled}`,
      });

      // TRD-M1: a TP/SL leg can fail to place (e.g. the shared reservation
      // fails) while the entry itself still succeeds — the engine's response
      // only sets takeProfitId/stopLossId for legs that actually activated,
      // so an enabled-but-missing id here means silent, unprotected
      // exposure the success toast above would otherwise hide entirely.
      const protection = protectionFeedback(res, tpEnabled, slEnabled);
      if (protection.pending) {
        if (Number(res.filled) > 0) {
          toast.info("Protection is being set up", {
            description: "The entry filled. Check open orders for confirmed protective exits.",
          });
        } else {
          toast.info("Protection is waiting for an entry fill", {
            description: "No protective exit is active until the entry fills.",
          });
        }
      } else if (protection.missing.length > 0) {
        toast.warning(`${protection.missing.join(" and ")} not attached`, {
          description: Number(res.filled) > 0
            ? "The entry recorded a fill, but these protective legs are not active. Check your open orders."
            : "The entry recorded no fill. These protective legs are not active.",
        });
      }
    } catch (err) {
      const funds = err instanceof ApiError && err.code === "order_rejected"
        ? /^risk: insufficient (\S+): available=([0-9.]+) required=([0-9.]+)$/.exec(err.message) : null;
      if (isSpot && funds) {
        toast.error(`Not enough available ${funds[1]}`, {
          description: `Available: ${funds[2]}. Required for this order: ${funds[3]}.`,
        });
      } else {
        toast.error("Order failed", { description: err instanceof Error ? err.message : String(err) });
      }
    }
  };

  const longLabel = isSpot || isOptions ? "Buy" : "Long";
  const shortLabel = isSpot || isOptions ? "Sell" : "Short";
  const moreOrders = ["OCO", "Trailing Stop", "TWAP", "Iceberg"];
  const setLeverageValue = (value: number) => {
    if (!isIsolatedMargin) return;
    const next = Math.round(clamp(value, 1, marketMetadata?.maxLeverage || 1));
    setLeverage(next);
    setLeverageInput(String(next));
  };
  const handleModeChange = (value: string) => {
    onModeChange?.(value as MarketMode);
  };
  const setSizePercentValue = (value: number) => {
    const next = clamp(value, 0.004, 100);
    setSizeIsManual(false);
    setSizePct(next);
    setSizeInput(formatPercentSize(next));
  };
  const handleLeverageInputChange = (value: string) => {
    if (!isIsolatedMargin) return;
    const cleaned = sanitizeDecimal(value);
    if (cleaned === "") {
      setLeverageInput(cleaned);
      return;
    }
    const numericValue = parseFloat(cleaned);
    if (!Number.isFinite(numericValue)) {
      setLeverageInput(cleaned);
      return;
    }
    const clamped = Math.round(clamp(numericValue, 1, marketMetadata?.maxLeverage || 1));
    setLeverageInput(clamped === numericValue ? cleaned : String(clamped));
    setLeverage(clamped);
  };
  const handleLeverageBlur = () => {
    const numericValue = parseFloat(leverageInput);
    setLeverageValue(Number.isFinite(numericValue) ? numericValue : leverage);
    setIsCustomLeverageOpen(false);
  };
  const handleSizeInputChange = (raw: string) => {
    const value = sanitizeDecimal(raw);
    setSizeIsManual(true);
    setSizeInput(value);
  };
  const handleSizeBlur = () => {
    const numericValue = parseFloat(sizeInput);
    if (!Number.isFinite(numericValue)) return;
    const amount = clamp(numericValue, 0, maxSpendable);
    setSizePct(maxSpendable > 0 ? amount / maxSpendable * 100 : 0);
    if (amount !== numericValue) setSizeInput(String(amount));
  };

  const Row = ({ label, value, valueClass = "" }: { label: React.ReactNode; value: React.ReactNode; valueClass?: string }) => (
    <div className="flex justify-between items-center gap-3">
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className={cn("font-mono text-xs font-medium text-right", valueClass)}>{value}</span>
    </div>
  );

  return (
    <div className="glass rounded-xl flex flex-col h-full overflow-y-auto overflow-x-hidden">
      <div className="px-3 pt-2.5">
        <Tabs value={mode} onValueChange={handleModeChange}>
          {/* Options tab HIDDEN (2026-09-17: same product decision as hiding
              the Forex/Commodity/Stocks market tabs — don't advertise
              unavailable markets). Trading remains disabled engine-side
              (/order rejects OPTIONS orders outright). To restore: re-add
              <TabsTrigger value="options" disabled ...>Options</TabsTrigger>
              and change this grid back to grid-cols-3. */}
          <TabsList className="grid grid-cols-2 h-8 bg-muted/30 w-full rounded-lg p-0.5">
            <TabsTrigger
              value="spot"
              disabled={!hasSpotMarket}
              title={hasSpotMarket ? undefined : `${baseAsset} has no Spot market — Futures only`}
              className="h-7 text-xs font-semibold rounded-md"
            >
              Spot
            </TabsTrigger>
            <TabsTrigger value="futures" className="h-7 text-xs font-semibold rounded-md">Futures</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid grid-cols-2 gap-2 px-3 pt-2">
        <button onClick={() => setSide("buy")} className={cn(
          "h-9 rounded-lg text-sm font-bold transition-all flex items-center justify-center gap-1.5",
          side === "buy" ? "bg-gradient-buy text-buy-foreground shadow-glow-buy" : "glass-strong text-muted-foreground hover:text-buy"
        )}>
          <TrendingUp className="h-3.5 w-3.5" /> {longLabel}
        </button>
        <button onClick={() => setSide("sell")} className={cn(
          "h-9 rounded-lg text-sm font-bold transition-all flex items-center justify-center gap-1.5",
          side === "sell" ? "bg-gradient-sell text-sell-foreground shadow-glow-sell" : "glass-strong text-muted-foreground hover:text-sell"
        )}>
          <TrendingDown className="h-3.5 w-3.5" /> {shortLabel}
        </button>
      </div>

      {isOptions && (
        <div className="grid grid-cols-2 gap-2 px-3 pt-2">
          <button onClick={() => setOptType("call")} className={cn(
            "h-8 rounded-lg text-xs font-semibold border transition-all",
            optType === "call" ? "bg-buy/15 text-buy border-buy/40" : "border-border/50 text-muted-foreground hover:text-buy"
          )}>Call</button>
          <button onClick={() => setOptType("put")} className={cn(
            "h-8 rounded-lg text-xs font-semibold border transition-all",
            optType === "put" ? "bg-sell/15 text-sell border-sell/40" : "border-border/50 text-muted-foreground hover:text-sell"
          )}>Put</button>
        </div>
      )}

      {!isOptions && (
        <div className="px-3 pt-2">
          <Tabs value={orderType} onValueChange={v => setOrderType(v as OrderType)}>
            <TabsList className="grid grid-cols-2 h-8 bg-muted/30 w-full rounded-lg p-0.5">
              <TabsTrigger value="market" className="h-7 text-xs rounded-md">Market</TabsTrigger>
              <TabsTrigger value="limit" className="h-7 text-xs rounded-md">Limit</TabsTrigger>
              {/* "More" order types (OCO, Trailing Stop, TWAP, Iceberg) hidden — not wired up yet
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-7 items-center justify-center gap-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-all hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    More
                    <ChevronDown className="h-3 w-3" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  {moreOrders.map(order => (
                    <DropdownMenuItem
                      key={order}
                      disabled
                      onSelect={() => toast.info(`${order} orders aren't available yet`, {
                        description: "This order type isn't wired up on the exchange yet — use Limit, Market, or TP/SL instead.",
                      })}
                      className="text-xs opacity-60"
                    >
                      {order} <span className="ml-auto text-[10px] text-muted-foreground">soon</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              */}
            </TabsList>
          </Tabs>
        </div>
      )}

      <div className="px-3 pt-2 pb-2 flex flex-col gap-2 flex-1 min-h-0">
        <Row label="Available" value={isSpotSell ? `${BALANCE.toFixed(8)} ${baseAsset}` : `$${BALANCE.toLocaleString()}`} />

        {orderType === "limit" && !isOptions && (
          <div>
            <div className="flex justify-between text-xs text-muted-foreground mb-1">
              <span>Price ({quoteAsset})</span>
              <button
                onClick={() => { editedPriceRef.current = true; setLimitPrice(price > 0 ? price.toFixed(tickDecimals) : ""); }}
                className="text-primary hover:underline font-medium"
              >
                Mid
              </button>
            </div>
            <Input
              value={limitPrice}
              inputMode="decimal"
              aria-label="Order price"
              onFocus={() => { editedPriceRef.current = true; }}
              onChange={e => { editedPriceRef.current = true; setLimitPrice(sanitizeDecimal(e.target.value)); }}
              className="h-9 rounded-lg font-mono text-sm bg-muted/30 border-border px-3"
            />
          </div>
        )}

        {isOptions && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">Strike</div>
              <Input
                value={strike}
                onChange={e => { editedStrikeRef.current = true; setStrike(sanitizeDecimal(e.target.value)); }}
                className="h-10 rounded-xl font-mono text-sm bg-muted/30 border-border px-3"
              />
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">Option Price</div>
              <div
                className="flex h-10 items-center justify-between rounded-xl border border-border bg-muted/30 px-3"
                aria-label={`${optionPriceType} option price $${optionPrice.toFixed(2)}`}
              >
                <span className="font-mono text-sm font-semibold text-primary">
                  ${optionPrice.toFixed(2)}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {optionPriceType}
                </span>
              </div>
            </div>
          </div>
        )}

        {isFutures && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                Leverage
                <Tooltip>
                  <TooltipTrigger><Info className="h-3 w-3" /></TooltipTrigger>
                  <TooltipContent>Higher leverage = higher liquidation risk</TooltipContent>
                </Tooltip>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setMarginMode("isolated")}
                  className={cn(
                    "h-8 rounded-md border px-3 text-xs font-semibold transition-colors",
                    isIsolatedMargin
                      ? "border-primary bg-primary/20 text-primary shadow-[0_0_14px_hsl(var(--primary)/0.35)]"
                      : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                  )}
                  aria-pressed={isIsolatedMargin}
                >
                  Isolate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMarginMode("cross");
                    setIsCustomLeverageOpen(false);
                  }}
                  className={cn(
                    "h-8 rounded-md border px-3 text-xs font-semibold transition-colors",
                    !isIsolatedMargin
                      ? "border-warning/50 bg-warning/10 text-warning"
                      : "border-border bg-muted/30 text-muted-foreground hover:text-foreground"
                  )}
                  aria-pressed={!isIsolatedMargin}
                >
                  Cross
                </button>
              </div>
            </div>
            <Slider
              value={[leverage]}
              min={1}
              max={marketMetadata?.maxLeverage || 1}
              step={1}
              onValueChange={v => setLeverageValue(v[0])}
              disabled={!isIsolatedMargin}
              className={cn("my-1 h-3", !isIsolatedMargin && "opacity-50")}
            />
            <div className="mt-2 flex flex-wrap gap-1">
              {[1, 5, 10, 50, marketMetadata?.maxLeverage || 1].filter((l, i, values) => l <= (marketMetadata?.maxLeverage || 1) && values.indexOf(l) === i).map(l => (
                <button key={l} onClick={() => setLeverageValue(l)} disabled={!isIsolatedMargin}
                  className={cn("h-8 min-w-[4rem] flex-1 text-[11px] rounded-md border transition-colors",
                    !isIsolatedMargin
                      ? "cursor-not-allowed border-border bg-muted/20 text-muted-foreground opacity-50"
                      : leverage === l
                        ? "border-primary bg-primary/20 text-primary shadow-[0_0_14px_hsl(var(--primary)/0.35)]"
                        : "border-border bg-muted/20 text-muted-foreground hover:text-foreground"
                  )}>{l}x</button>
              ))}
              {isCustomLeverageOpen ? (
                <div className="relative min-w-[5.5rem] flex-1">
                  <Input
                    ref={leverageInputRef}
                    value={leverageInput}
                    onChange={e => handleLeverageInputChange(e.target.value)}
                    onBlur={handleLeverageBlur}
                    onKeyDown={e => {
                      if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                    }}
                    inputMode="decimal"
                    className="h-8 w-full rounded-md bg-muted/20 border-border pr-7 font-mono text-[11px]"
                    aria-label="Custom leverage"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground">x</span>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsCustomLeverageOpen(true)}
                  disabled={!isIsolatedMargin}
                  className="h-8 min-w-[5.5rem] flex-1 rounded-md border border-border bg-muted/20 px-3 text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Custom
                </button>
              )}
            </div>
          </div>
        )}

        {isFutures && (
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center gap-2 rounded-md border border-border bg-muted/20 px-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={reduceOnly} onChange={e => setReduceOnly(e.target.checked)} className="accent-primary" />
              Reduce only
            </label>
          </div>
        )}

        {isSpotMarketBuy && (
          <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            Spot market buy mode
            <select
              aria-label="Spot market buy mode"
              className="h-8 rounded-md bg-muted/30 border border-border px-2 text-foreground"
              value={spotMarketBuyMode}
              onChange={e => setSpotMarketBuyMode(e.target.value === "fixed" ? "fixed" : "budget")}
            >
              <option value="budget">Quote budget</option>
              <option value="fixed">Fixed quantity (TP/SL available)</option>
            </select>
          </label>
        )}
        <div>
          <div className="flex justify-between text-xs text-muted-foreground mb-1">
            <span>{isSpotBudgetBuy ? "Max spend (incl. fees)" : feeLock ? "Risk margin" : "Size"}</span>
            <span className="font-mono">
              {isOptions ? `${contracts.toFixed(2)} contracts` : isSpotBudgetBuy
                ? (spotOrderQuote ? `Est. quantity: ${spotOrderQuote.qty} ${baseAsset}` : "Est. quantity: —")
                : `${spotOrderQuote?.qty ?? positionSize.toFixed(quantityDecimals)} ${baseAsset}`}
            </span>
          </div>
          <div className="flex gap-1 mb-1">
            <Input
              ref={sizeInputRef}
              value={sizeInput}
              onChange={e => handleSizeInputChange(e.target.value)}
              onBlur={handleSizeBlur}
              inputMode="decimal"
              className="h-8 flex-1 rounded-md bg-muted/30 border-border font-mono text-xs"
              aria-label={isSpotBudgetBuy ? "Custom quote budget" : "Custom order size"}
            />
            <div
              className="flex h-8 items-center rounded-md border border-border bg-muted/30 px-3 text-xs font-semibold text-foreground"
              aria-label={`Size unit ${isSpotSell ? baseAsset : quoteAsset}`}
            >
              {isSpotSell ? baseAsset : quoteAsset}
            </div>
          </div>
          <Slider value={[sizePct]} min={1} max={100} step={1} onValueChange={v => setSizePercentValue(v[0])}
            className="my-1 h-3" />
          <div className="grid grid-cols-5 gap-1 mt-1">
            {[25, 50, 75, 100].map(p => (
              <button key={p} onClick={() => setSizePercentValue(p)}
                className={cn("h-7 text-xs rounded-md transition-colors font-semibold",
                  sizePct === p ? "bg-primary/20 text-primary" : "bg-muted/30 text-muted-foreground hover:text-foreground"
                )}>{p}%</button>
            ))}
            <button
              type="button"
              onClick={() => sizeInputRef.current?.focus()}
              className="h-7 rounded-md bg-muted/30 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              Custom
            </button>
          </div>
          {isSpotBudgetBuy && <p className="mt-1 text-[11px] text-muted-foreground">There is no price cap. Actual quantity may change with price and liquidity. Unspent funds remain available.</p>}
          {isSpotMarketBuy && !isSpotBudgetBuy && <p className="mt-1 text-[11px] text-muted-foreground">Submits the shown quantity with price protection. Your order may fill in part or not at all.</p>}
          <div className="mt-1 text-[11px] text-muted-foreground">Min. notional {marketMetadata?.minNotional ?? "—"}</div>
        </div>

        {isSpotBudgetBuy && (
          <div className="text-[11px] text-muted-foreground">
            Select Fixed quantity to attach take profit or stop loss.
            {(tpEnabled || slEnabled) && (
              <button type="button" className="ml-1 underline" onClick={() => { setTpEnabled(false); setSlEnabled(false); }}>
                Clear selected TP/SL
              </button>
            )}
          </div>
        )}
        {!isOptions && !isSpotSell && !isSpotBudgetBuy && (
          <div className="space-y-1.5 pt-1.5 border-t border-border/50">
            <span className="text-xs font-semibold">TP/SL (optional)</span>
            <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_minmax(88px,auto)] items-center gap-1.5">
              <input
                type="checkbox"
                checked={tpEnabled}
                onChange={e => setTpEnabled(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-primary"
                aria-label="Enable take profit"
              />
              <span className="text-xs">Take Profit</span>
              <Input disabled={!tpEnabled} value={tp} inputMode="decimal" aria-label="Take profit price"
                aria-invalid={!!tpError} aria-describedby={tpError ? `${exitHelpId}-tp` : undefined}
                onChange={e => { setTpDraft(null); setTp(sanitizeDecimal(e.target.value)); }}
                className="h-7 rounded-md font-mono text-xs text-buy px-2" />
              <div className="flex items-center gap-0.5">
                <span className="text-xs text-buy font-mono">{percentSign(tpPct)}</span>
                <Input
                  disabled={!tpEnabled || !entryReference}
                  value={formatExitPercent(tpDraft, tpPct)}
                  placeholder="—"
                  inputMode="decimal"
                  aria-invalid={!!tpError} aria-describedby={tpError ? `${exitHelpId}-tp` : undefined}
                  onChange={e => editExitPercent("take-profit", e.target.value)}
                  className="h-7 w-16 min-w-0 rounded-md font-mono text-xs text-buy px-1 text-right"
                  aria-label="Take profit percent"
                />
                <span className="text-xs text-buy font-mono">%</span>
              </div>
            </div>
            {tpError && <p id={`${exitHelpId}-tp`} className="text-[11px] text-destructive">{tpError}</p>}
            <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_minmax(88px,auto)] items-center gap-1.5">
              <input
                type="checkbox"
                checked={slEnabled}
                onChange={e => setSlEnabled(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-primary"
                aria-label="Enable stop loss"
              />
              <span className="text-xs">Stop Loss</span>
              <Input disabled={!slEnabled} value={sl} inputMode="decimal" aria-label="Stop loss price"
                aria-invalid={!!slError} aria-describedby={slError ? `${exitHelpId}-sl` : undefined}
                onChange={e => { setSlDraft(null); setSl(sanitizeDecimal(e.target.value)); }}
                className="h-7 rounded-md font-mono text-xs text-sell px-2" />
              <div className="flex items-center gap-0.5">
                <span className="text-xs text-sell font-mono">{percentSign(slPct)}</span>
                <Input
                  disabled={!slEnabled || !entryReference}
                  value={formatExitPercent(slDraft, slPct)}
                  placeholder="—"
                  inputMode="decimal"
                  aria-invalid={!!slError} aria-describedby={slError ? `${exitHelpId}-sl` : undefined}
                  onChange={e => editExitPercent("stop-loss", e.target.value)}
                  className="h-7 w-16 min-w-0 rounded-md font-mono text-xs text-sell px-1 text-right"
                  aria-label="Stop loss percent"
                />
                <span className="text-xs text-sell font-mono">%</span>
              </div>
            </div>
            {slError && <p id={`${exitHelpId}-sl`} className="text-[11px] text-destructive">{slError}</p>}
            {(tpEnabled || slEnabled) && !entryReference && (
              <p className="text-[11px] text-muted-foreground">
                {orderType === "limit" ? "Enter a valid order price" : "A live price is needed"} to calculate TP/SL percentages.
              </p>
            )}
          </div>
        )}

        {isOptions ? (
          <div className="glass-strong rounded-lg border border-border/50 px-3 py-1.5 space-y-0.5">
            <Row label="Type" value={`${optType.toUpperCase()} · ${expiry}`} />
            <Row label="Strike" value={`$${formatPrice(strikeNum)}`} />
            <Row label={`${optionPriceType} price`} value={`$${optionPrice.toFixed(2)}`} valueClass="text-primary" />
            {activeOption && (
              <>
                <Row label="Bid / Ask" value={`$${parseFloat(activeOption.bid).toFixed(2)} / $${parseFloat(activeOption.ask).toFixed(2)}`} />
                <Row label="IV" value={`${activeOption.iv.toFixed(1)}%`} />
              </>
            )}
            <Row label="Contracts" value={contracts.toFixed(2)} />
            <div className="border-t border-border/50 pt-0.5">
              <Row
                label={side === "buy" ? "Total cost" : "Total credit"}
                value={`$${optionTotal.toFixed(2)}`}
                valueClass="font-bold"
              />
            </div>
          </div>
        ) : (
          <div className="glass-strong rounded-lg border border-border/50 px-3 py-1.5 space-y-0.5">
            <Row label={isSpotBudgetBuy ? "Est. order value" : "Order value"} value={orderValueLabel} />
            {isFutures && <Row label={feeLock ? "Risk margin" : "Margin"} value={`$${margin.toFixed(feeLock ? 4 : 2)}`} />}
            {isFutures && (isIsolatedMargin ? (
              <Row
                label={<span className="flex items-center gap-1"><Shield className="h-3 w-3" />Est. liq. price{orderType === "market" && !hasLivePrice && hasFreshIndex ? " (index)" : ""}</span>}
                value={futuresFeeUnavailable || feeLockInputUnavailable || !entryReference || !hasMarginRate || !Number.isFinite(liqPrice) ? "Unavailable" : hasLiquidationRisk ? `$${formatPrice(liqPrice)}` : "No positive trigger at 1x"}
                valueClass="text-warning"
              />
            ) : (
              <CrossLiquidationPreview
                accountId={walletState.connected ? walletState.userId : undefined}
                walletAddress={walletState.address}
                market={marketMetadata}
                symbol={backendMarket?.symbol}
                displaySymbol={symbol}
                orderType={orderType}
                side={side}
                limitPrice={entryReference}
                quantity={quantityDecimals >= 0 && quantityDecimals <= 100 ? Number(positionSize.toFixed(quantityDecimals)) : 0}
                leverage={effLeverage}
                reduceOnly={reduceOnly}
                hasLocalExposure={!!orders.unresolvedError || !!orders.unresolved?.length || !!orders.orders?.some(order => order.market !== "SPOT")}
                balanceVersion={walletState.balancesByArea.FUTURES
                  ? [walletState.balancesByArea.FUTURES.available, walletState.balancesByArea.FUTURES.reserved, walletState.balancesByArea.FUTURES.total].join("|")
                  : undefined}
              />
            ))}
            <Row label={isFutures && !reduceOnly ? (walletState.connected ? "Est. opening fee" : "Base opening fee estimate") : "Est. fee"} value={feeDisplay} />
            {feeLock && lockedSizing && Number(lockedSizing.quantity) > 0 ? (
              <LockedLiquidationFee amount={`$${lockedSizing.reserve.toFixed(4)}`} previewOnly={feeLockPreviewOnly} />
            ) : isFutures && isIsolatedMargin && !reduceOnly && futuresFees.rates && !feeLock ? (
              <Row label="Liq. fee rate (forced close)" value={`${Number((futuresFees.rates.liquidation * 100).toFixed(6))}%`} />
            ) : null}
            {showRR && (
              <div className="border-t border-border/50 pt-0.5">
                <Row
                  label={<span className="flex items-center gap-1"><Calculator className="h-3 w-3" />R:R Ratio</span>}
                  value={rr}
                  valueClass="font-bold text-primary"
                />
              </div>
            )}
          </div>
        )}

        {isSpotMarketBuy && spotBuy.error && <div className="text-xs text-muted-foreground" role="status">{spotBuy.error}</div>}
        {feeLockMarketBlocked && <p className="text-xs text-muted-foreground" role="status">Use a Limit order for positions with a fee lock. Reduce-only Market orders are still available.</p>}
        {feeLockPreviewOnly && <p className="text-xs text-muted-foreground" role="status">Isolated lab preview only: no order will be placed and no funds are locked.</p>}
        <Button onClick={() => void handleSubmit()} disabled={feeLockPreviewOnly || feeLockInputUnavailable || (isFutures && !reduceOnly && futuresFeeUnavailable) || (isSpot && walletState.connected && (!spotFees.rates || ((isSpotMarketBuy && !spotOrderQuote) || (isSpotBudgetBuy && (tpEnabled || slEnabled)))))}
          className={cn(
            "w-full h-8 rounded-lg font-bold text-sm mt-auto",
            side === "buy"
              ? "bg-gradient-buy text-buy-foreground hover:shadow-glow-buy"
              : "bg-gradient-sell text-sell-foreground hover:shadow-glow-sell"
          )}
        >
          <Zap className="h-3.5 w-3.5 mr-1.5" />
          {isOptions
            ? `${side === "buy" ? "Buy" : "Sell"} ${optType.toUpperCase()}`
            : isSpot
              ? `${side === "buy" ? "Buy" : "Sell"} ${symbol.split("-")[0]}`
              : reduceOnly
                ? side === "buy" ? "Reduce Short" : "Reduce Long"
                : `${side === "buy" ? "Open Long" : "Open Short"} ${leverage}x`}
        </Button>
      </div>
      <AlertDialog open={marketConfirmOpen} onOpenChange={setMarketConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{reduceOnly ? "Confirm reduce-only market order" : "Confirm leveraged market order"}</AlertDialogTitle>
            <AlertDialogDescription>
              {reduceOnly
                ? (side === "buy" ? "This order can only reduce a short position." : "This order can only reduce a long position.")
                : ("This " + leverage + "x market order may execute up to " + (slippageBps || "0") + " bps from the best available price.")}
              {reduceOnly && (" Maximum slippage: " + (slippageBps || "0") + " bps.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleSubmit(true)}>Place order</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
