import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Shield } from "lucide-react";
import { getMarkets, getOrders, getPositions, type MarketMetadata, type OrdersResponse, type PositionsResponse } from "@/lib/apiClient";
import { getBalancesByArea, me, type AreaBalance } from "@/lib/authApi";
import { formatPrice } from "@/lib/mockData";

const SNAPSHOT_MAX_AGE_MS = 20_000;
const REFRESH_INTERVAL_MS = 15_000;
const RAW_BI2XUSD_SCALE = 1_000_000;

const positive = (n: number) => Number.isFinite(n) && n > 0;
const decimal = (value: string | undefined) => value?.trim() ? Number(value) : NaN;
const rawUnits = (value: string | undefined) => typeof value === "string" && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
const isMultiple = (value: number, step: number) => positive(step) && Math.abs(value / step - Math.round(value / step)) < 1e-7;

type Draft = {
  side: "buy" | "sell";
  limitPrice: number;
  quantity: number;
  leverage: number;
};

type Props = Draft & {
  accountId?: string;
  walletAddress?: string;
  market?: MarketMetadata | null;
  symbol?: string;
  displaySymbol: string;
  orderType: "limit" | "market";
  reduceOnly: boolean;
  hasLocalExposure: boolean;
  balanceVersion?: string;
};

type Snapshot = {
  startedAt: number;
  market?: MarketMetadata;
  futuresBalance?: AreaBalance;
  positions: PositionsResponse;
  openOrders: OrdersResponse;
};

type Estimate = { price: number; note: string } | { price?: never; note: string };
const incomplete = { note: "Futures balance or market risk data is unavailable." };

function draftEligibility(props: Props): string | null {
  if (props.reduceOnly) return "This estimate is for opening a position, not reducing one.";
  if (props.orderType !== "limit") return "Available for Limit orders only. Market fill prices are unknown.";
  if (!props.accountId || !props.walletAddress) return "Sign in to use your available Futures balance.";
  if (props.hasLocalExposure) return "Unavailable while you have open or unconfirmed Futures orders.";
  if (!props.market || props.market.market !== "FUTURES" || props.market.quoteCurrency !== "BI2XUSD" || props.market.symbol !== props.symbol || props.market.displaySymbol !== props.displaySymbol) return incomplete.note;
  if (!positive(props.limitPrice) || !positive(props.quantity)) return "Enter a valid Limit price and size.";
  return null;
}

function estimateFromSnapshot(snapshot: Snapshot, draft: Props): Estimate {
  const { market, futuresBalance, positions, openOrders } = snapshot;
  if (!market || market.quoteCurrency !== "BI2XUSD" || market.tickSize !== draft.market?.tickSize || market.lotSize !== draft.market?.lotSize) return incomplete;
  if (!Array.isArray(positions?.futures) || !Array.isArray(positions?.options) || !Array.isArray(openOrders?.orders)) return incomplete;
  if (positions.futures.length || positions.options.length || openOrders.orders.some(order => order?.market !== "SPOT")) {
    return { note: "Unavailable with other positions or open Futures orders. Cross collateral is shared." };
  }

  const availableRaw = rawUnits(futuresBalance?.availableRaw);
  const reservedRaw = rawUnits(futuresBalance?.reservedRaw);
  const totalRaw = rawUnits(futuresBalance?.totalRaw);
  if (!Number.isFinite(availableRaw) || !Number.isFinite(reservedRaw) || !Number.isFinite(totalRaw) || totalRaw !== availableRaw + reservedRaw) return incomplete;
  if (reservedRaw !== 0) return { note: "Unavailable while Futures funds are reserved." };
  const available = availableRaw / RAW_BI2XUSD_SCALE;

  const { limitPrice, quantity, leverage, side } = draft;
  const notional = limitPrice * quantity;
  if (!positive(notional) || !isMultiple(limitPrice, decimal(market.tickSize)) || !isMultiple(quantity, decimal(market.lotSize)) ||
      !positive(decimal(market.maxPrice)) || limitPrice > decimal(market.maxPrice) ||
      !positive(decimal(market.maxQuantity)) || quantity > decimal(market.maxQuantity) ||
      !positive(decimal(market.minNotional)) || notional < decimal(market.minNotional) ||
      !Number.isInteger(leverage) || leverage < 1 || !market.maxLeverage || leverage > market.maxLeverage ||
      !market.enabledOrderTypes?.includes("LIMIT")) {
    return { note: "Enter a valid Limit price, size, and leverage for this market." };
  }

  const mmr = decimal(market.maintenanceMarginRatePct) / 100;
  const maker = decimal(market.makerFeePct) / 100;
  const taker = decimal(market.takerFeePct) / 100;
  const feeRate = Math.max(maker, taker);
  // When both symbol fees are zero the engine uses global fees, which the
  // public market metadata does not supply. Otherwise using the larger symbol
  // rate before discounts is conservative for either maker or taker fills.
  if (!positive(mmr) || mmr >= 1 || !Number.isFinite(maker) || !Number.isFinite(taker) || maker < 0 || taker < 0 || !positive(feeRate) || feeRate >= 1) return incomplete;

  const openingFee = notional * feeRate;
  const equityBeforePriceMove = available - openingFee;
  if (equityBeforePriceMove < notional / leverage) return { note: "Available Futures funds do not cover the estimated margin and opening fee." };
  if (equityBeforePriceMove < notional * mmr) return { note: "Available Futures equity would be below maintenance at entry." };

  // On a full fill, the posted margin moves out of the available balance and
  // into position margin. Those terms cancel; only the opening fee is lost.
  // Solve the engine's single-position cross threshold:
  // available - opening fee + signed unrealized PnL = mark * quantity * MMR.
  const cashPerUnit = equityBeforePriceMove / quantity;
  const threshold = side === "buy"
    ? (limitPrice - cashPerUnit) / (1 - mmr)
    : (limitPrice + cashPerUnit) / (1 + mmr);
  if (!Number.isFinite(threshold)) return incomplete;
  if (!positive(threshold)) return { note: "No positive liquidation price under this snapshot’s assumptions." };
  return {
    price: threshold,
    note: "Single-position snapshot: assumes a full fill at the Limit price and the higher opening fee before discounts. Funding and balance changes can move the estimate.",
  };
}

export function CrossLiquidationPreview(props: Props) {
  const reason = draftEligibility(props);
  const query = useQuery({
    queryKey: ["cross-liquidation-snapshot", props.accountId, props.walletAddress, props.displaySymbol, props.balanceVersion],
    enabled: reason === null,
    queryFn: async ({ signal }): Promise<Snapshot> => {
      const startedAt = Date.now();
      const request = { signal, cache: "no-store" } as const;
      const [session, balances, positions, openOrders, markets] = await Promise.all([
        me(request), getBalancesByArea(request), getPositions(props.accountId!, request),
        getOrders(props.accountId!, request), getMarkets(request),
      ]);
      if (session.user.id !== props.accountId || session.user.walletAddress?.toLowerCase() !== props.walletAddress?.toLowerCase()) {
        throw new Error("The account changed while fetching the risk snapshot.");
      }
      return {
        startedAt,
        market: markets.find(market => market.symbol === props.symbol && market.displaySymbol === props.displaySymbol && market.market === "FUTURES"),
        futuresBalance: balances.areas?.FUTURES,
        positions,
        openOrders,
      };
    },
    refetchInterval: REFRESH_INTERVAL_MS,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    gcTime: 0,
    retry: false,
  });
  const [expiredSnapshot, setExpiredSnapshot] = useState<number>();
  const startedAt = query.data?.startedAt;
  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = window.setTimeout(() => setExpiredSnapshot(startedAt), Math.max(0, SNAPSHOT_MAX_AGE_MS - (Date.now() - startedAt)));
    return () => window.clearTimeout(timer);
  }, [startedAt]);

  let estimate: Estimate;
  if (reason) estimate = { note: reason };
  else if (query.isError) estimate = incomplete;
  else if (query.data && expiredSnapshot !== startedAt && Date.now() - query.data.startedAt < SNAPSHOT_MAX_AGE_MS) {
    estimate = estimateFromSnapshot(query.data, props);
  } else {
    estimate = { note: query.isFetching ? "Checking Futures balance and exposure…" : "Current Futures data is unavailable." };
  }

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1 text-muted-foreground">
          <Shield className="h-3 w-3" aria-hidden="true" />
          Est. cross liq. price
        </span>
        <span className="font-mono text-warning">
          {estimate.price === undefined ? "—" : `${formatPrice(estimate.price)} BI2XUSD`}
        </span>
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground">{estimate.note}</p>
    </div>
  );
}
