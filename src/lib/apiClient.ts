import { authHeader, clearSession } from "./Auth";

// Public market-data endpoints remain on the matching engine. Account-scoped
// trading actions use Dex-Backend, which authenticates the wallet session and
// derives the account server-side.
const ENGINE_API_URL = import.meta.env.VITE_ENGINE_API_URL ?? import.meta.env.VITE_API_URL ?? "http://localhost:8080";
const TRADE_API_URL = import.meta.env.VITE_AUTH_API_URL ?? "http://localhost:8081";

/**
 * ApiError carries the HTTP status alongside the message so callers (and the
 * UI) can react to *why* a request failed instead of treating every failure as
 * an opaque string. Previously every non-2xx response became a bare Error, so a
 * 401 (session expired), a 429 (rate limited), a 400 (engine rejected the order
 * — bad price/insufficient balance) and a 503 (engine down) were all
 * indistinguishable, and the app could not, e.g., log the user out on expiry or
 * back off on a rate limit.
 */
export class ApiError extends Error {
  status: number;
  /** True for transient failures where a retry may succeed (5xx / network). */
  retryable: boolean;
  /** True when the server rejected auth (expired/invalid session). */
  isAuthError: boolean;
  /** True when rate-limited (HTTP 429). */
  isRateLimited: boolean;
  /** Seconds the server asked us to wait before retrying (from Retry-After). */
  retryAfter?: number;

  /** Stable machine-readable code from the JSON body `{"code": ...}`, if any. */
  code?: string;

  constructor(status: number, message: string, retryAfter?: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    // status === 0 is our sentinel for "the fetch itself threw" (offline / DNS /
    // CORS), which is always worth retrying.
    this.retryable = status === 0 || status >= 500;
    this.isAuthError = status === 401 || status === 403;
    this.isRateLimited = status === 429;
    this.retryAfter = retryAfter;
  }
}

/** Registered callback invoked once whenever a request fails auth (401/403). */
let onAuthExpired: (() => void) | null = null;
export function setAuthExpiredHandler(fn: (() => void) | null) {
  onAuthExpired = fn;
}

export type SpotFeeQuote = { accountId: string; makerRate: string; takerRate: string };

export function getSpotFeeQuote(signal?: AbortSignal) {
  return tradeReq<SpotFeeQuote>("/trade/spot-fees", { signal, cache: "no-store" });
}

export type FuturesFeeLockPolicy = {
  version: string;
  enabled: boolean;
  marginMode: "ISOLATED";
  reserveRate: string;
  reserveBasis: "entry-notional";
  reservationMode?: "preview-only";
  bankruptcyFeeRate: string;
  bankruptcyFeeBasis: "entry-notional";
  riskTriggerPolicy: "maintenance-only";
};

export type FuturesFeeQuote = {
  accountId: string;
  symbol: string;
  makerRate: string;
  takerRate: string;
  liquidationRate: string;
  maintenanceMarginRate: string;
  isolatedTriggerPolicy: "maintenance-only" | "fee-aware";
  feeLockPolicy?: FuturesFeeLockPolicy;
};

export function getFuturesFeeQuote(symbol: string, signal?: AbortSignal) {
  const q = new URLSearchParams({ symbol });
  return tradeReq<FuturesFeeQuote>(`/trade/futures-fees?${q}`, { signal, cache: "no-store" });
}

export type SpotBuyQuote = {
  mode?: "budget"; accountId: string; bestAsk: string; maxPrice?: string; maxSpend: string; qty: string;
  orderValue: string; fee: string; reserved: string;
};

export function getSpotBuyQuote(symbol: string, maxSpend: string, sizing: "budget" | { slippageBps: string }, signal?: AbortSignal) {
  const q = new URLSearchParams({ symbol, maxSpend });
  if (sizing === "budget") q.set("mode", "budget");
  else q.set("slippageBps", sizing.slippageBps);
  return tradeReq<SpotBuyQuote>(`/trade/spot-buy-quote?${q}`, { signal, cache: "no-store" });
}

export type DepthLevel = { price: string; size: string; total: string };
export type DepthResponse = { symbol: string; market: string; bids: DepthLevel[]; asks: DepthLevel[] };

export type TradeDTO = {
  id: string;
  symbol: string;
  market: string;
  price: string;
  quantity: string;
  side: "BUY" | "SELL";
  timestamp: number;
};
export type TradesResponse = { symbol: string; market: string; trades: TradeDTO[] };

export type OrderResponse = {
  orderId: string;
  status: string;
  filled: string;
  trades: number;
  // Set only by /trade/attached-order (TRD-M1): groupId is present only if
  // the entry actually activated a protection group; takeProfitId/stopLossId
  // are each present only if that specific leg was placed. Previously these
  // were returned by the backend but never typed or checked here, so a leg
  // that silently failed to place (the shared reservation failing, e.g.)
  // still showed a plain "order placed" toast with no indication that no
  // TP/SL was actually attached.
  groupId?: string;
  takeProfitId?: string;
  stopLossId?: string;
  protectionPending?: boolean;
};

export type BalanceResponse = {
  account: string;
  asset: string;
  balance: string;
  reserved: string;
  available: string;
};

function parseRetryAfter(res: Response): number | undefined {
  const h = res.headers.get("Retry-After");
  if (!h) return undefined;
  const secs = Number(h);
  return Number.isFinite(secs) ? secs : undefined;
}

async function doFetch<T>(baseURL: string, path: string, opts?: RequestInit, includeCredentials = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${baseURL}${path}`, {
      ...opts,
      ...(includeCredentials ? { credentials: "include" as const } : {}),
      headers: { ...authHeader(), ...(opts?.headers ?? {}) },
    });
  } catch (e) {
    // Network-level failure (offline, DNS, CORS): surface as retryable status 0.
    throw new ApiError(0, e instanceof Error ? e.message : "network error");
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const message = text || `${res.status} ${res.statusText}`;
    let code: string | undefined;
    try {
      const parsed = JSON.parse(text) as { code?: unknown };
      if (typeof parsed?.code === "string") code = parsed.code;
    } catch {
      // Non-JSON error bodies carry no code.
    }
    const err = new ApiError(res.status, message, parseRetryAfter(res), code);
    if (err.isAuthError) {
      // Session expired or was revoked server-side: drop the stale token and
      // let the app react (redirect to login) exactly once.
      clearSession();
      onAuthExpired?.();
    }
    throw err;
  }
  // 204/empty bodies: don't blow up trying to JSON-parse nothing.
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/**
 * req wraps doFetch with a small bounded retry for transient failures (5xx and
 * network errors) using exponential backoff, honoring Retry-After on 429. Auth
 * errors and 4xx (client/engine rejections) are NOT retried — they won't
 * succeed on retry and doing so would, e.g., re-submit a rejected order.
 */
async function req<T>(path: string, opts?: RequestInit, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    opts?.signal?.throwIfAborted();
    try {
      return await doFetch<T>(ENGINE_API_URL, path, opts);
    } catch (e) {
      lastErr = e;
      if (opts?.signal?.aborted || !(e instanceof ApiError)) throw e;
      const isLast = i === attempts - 1;
      if (e.isRateLimited) {
        if (isLast) throw e;
        await sleep((e.retryAfter ?? 1) * 1000);
        continue;
      }
      if (e.retryable && !isLast) {
        await sleep(Math.min(2 ** i * 250, 2000));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

// Account-scoped operations are deliberately not retried: successful order
// placement/cancellation can be followed by a dropped response, and retrying
// would create a second action. Dex-Backend authenticates using dex_session.
async function tradeReq<T>(path: string, opts?: RequestInit): Promise<T> {
  return doFetch<T>(TRADE_API_URL, path, opts, true);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function getDepth(symbol: string, market: string, levels = 20, opts?: Pick<RequestInit, "signal">) {
  const params = new URLSearchParams({ symbol, market, levels: String(levels) });
  // The book scheduler owns retry/backoff; bypass the browser's HTTP cache.
  return req<DepthResponse>(`/depth?${params}`, { ...opts, cache: "no-store" }, 1);
}

// Real order-book-derived and settlement-derived numbers — no 24h
// high/low/volume (the engine doesn't track rolling windows; use
// useIndexPrice for that). indexPrice/fundingRatePct/maintenanceMarginRatePct
// are only present for FUTURES.
export type TickerResponse = {
  openInterestQuantity?: string;
  symbol: string;
  market: string;
  bestBid: string;
  bestAsk: string;
  midPrice: string;
  markPrice: string;
  indexPrice?: string;
  spread: string;
  fundingRatePct?: string;
  makerFeePct?: string;
  takerFeePct?: string;
  maintenanceMarginRatePct?: string;
};

export function getTicker(symbol: string, market: string) {
  const params = new URLSearchParams({ symbol, market });
  return req<TickerResponse>(`/ticker?${params}`);
}

export type MarketSummaryResponse = {
  symbol: string;
  market: string;
  price: string;
  change24hPct?: string;
  volume24h?: string;
  has24hData: boolean;
  updatedAt: string;
};

export function getMarketSummary(symbol: string, market: string) {
  const params = new URLSearchParams({ symbol, market });
  return req<MarketSummaryResponse>(`/market-summary?${params}`);
}

/**
 * All registered symbols' summaries in ONE batched request — the engine's
 * /market-summary returns every book when called without params. This is the
 * fallback path for the market list; the primary path is the WS TICKER
 * stream (see useMarkets), which needs no HTTP at all.
 */
export function getAllMarketSummaries() {
  return req<MarketSummaryResponse[]>(`/market-summary`);
}

export type MarketMetadata = {
  displaySymbol: string;
  symbol: string;
  market: string;
  baseCurrency: string;
  quoteCurrency: string;
  tickSize: string;
  lotSize: string;
  minNotional: string;
  maxPrice: string;
  maxQuantity: string;
  makerFeePct: string;
  takerFeePct: string;
  maintenanceMarginRatePct?: string;
  maxLeverage?: number;
  enabledOrderTypes: string[];
};

export function getMarkets(opts?: Pick<RequestInit, "cache" | "signal">) {
  return req<MarketMetadata[]>("/markets", opts);
}

export function getTrades(symbol: string, market: string, limit = 50, opts?: Pick<RequestInit, "signal">) {
  const params = new URLSearchParams({ symbol, market, limit: String(limit) });
  return req<TradesResponse>(`/trades?${params}`, opts);
}

export function getBalance(account: string, asset: string) {
  void account; // Account identity is derived from the wallet session server-side.
  const params = new URLSearchParams({ asset });
  return tradeReq<BalanceResponse>(`/trade/balance?${params}`);
}

export type SubmitOrderParams = {
  account: string;
  symbol: string;
  market: string;
  side: "BUY" | "SELL";
  type?: "LIMIT" | "MARKET" | "IOC" | "FOK" | "POST_ONLY" | "STOP";
  price?: string;
  qty: string;
  // STOP / STOP-LIMIT: the trigger price. A STOP order with `price` also set
  // becomes a stop-limit (rests as a limit once triggered); without `price`
  // it becomes a stop-market.
  stopPrice?: string;
  // Futures-only: reject the order instead of letting it increase or flip
  // the position (enforced server-side against the live position).
  reduceOnly?: boolean;
  // MARKET-only: caps how far a market order may walk the book from the
  // best opposite quote, in basis points. The engine converts the order to
  // an equivalent slippage-bounded IOC limit. Omit for uncapped (legacy)
  // market-order behaviour.
  slippageBps?: number;
  // Hard caps from the Spot market-buy quote, carried unchanged on retry.
  spotMaxPrice?: string;
  spotMaxSpend?: string;
  // Spot MARKET BUY only: hard quote-currency budget, including fees.
  // qty must be "0" to fail safely even if a legacy gateway ignores this field.
  spotQuoteBudget?: string;
  // Futures-only.
  leverage?: number;
  marginMode?: "ISOLATED" | "CROSS";
  // Options-only.
  optionType?: "CALL" | "PUT";
  strike?: string;
  expiry?: string; // RFC3339
  // Stable caller-generated ID (1-64 chars of [A-Za-z0-9_-]). Reused for every
  // retry of the same user action so the engine can replay the original outcome.
  clientOrderId?: string;
  // Futures MARKET-only: total BI2XUSD to spend, including the opening fee.
  // When set, `qty` must be empty. The engine derives the quantity per fill.
  budget?: string;
};

export function assertClientOrderId(id: string): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new Error("clientOrderId must be 1-64 characters of letters, digits, '_' or '-'");
  }
}

export function submitOrder(p: SubmitOrderParams) {
  const { account: _account, reduceOnly, ...order } = p;
  void _account; // Dex-Backend resolves the account from dex_session.
  if (order.clientOrderId !== undefined) assertClientOrderId(order.clientOrderId);
  if (order.budget !== undefined && order.qty !== "") {
    throw new Error("a budget order must not also specify qty");
  }
  if (order.spotQuoteBudget !== undefined &&
      (order.qty !== "0" || order.market !== "SPOT" || order.side !== "BUY" || order.type !== "MARKET" ||
        order.price !== undefined || order.stopPrice !== undefined ||
        reduceOnly || order.slippageBps !== undefined || order.spotMaxPrice !== undefined ||
        order.spotMaxSpend !== undefined || order.budget !== undefined)) {
    throw new Error("a Spot budget buy must not specify fixed quantity or price terms");
  }
  return tradeReq<OrderResponse>(`/trade/order`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...order,
      ...(reduceOnly ? { reduceOnly: true } : {}),
      type: order.type ?? "LIMIT",
      ...(order.spotQuoteBudget === undefined ? { price: order.price ?? "0" } : {}),
    }),
  });
}

export function submitAttachedOrder(parent: SubmitOrderParams, takeProfit?: SubmitOrderParams, stopLoss?: SubmitOrderParams) {
  // Budgets are not supported on attached orders (parent or legs). Fail
  // explicitly instead of silently converting to a quantity order.
  for (const leg of [parent, takeProfit, stopLoss]) {
    if (leg && (leg.budget !== undefined || leg.spotQuoteBudget !== undefined)) {
      throw new Error("budget orders cannot be attached to take-profit or stop-loss orders");
    }
  }
  if (parent.clientOrderId !== undefined) assertClientOrderId(parent.clientOrderId);
  // The ID identifies the parent order only; legs must not carry one.
  const clean = (order?: SubmitOrderParams, isParent = false) => {
    if (!order) return undefined;
    const { clientOrderId, ...rest } = order;
    return { ...rest, account: undefined, ...(isParent && clientOrderId ? { clientOrderId } : {}) };
  };
  return tradeReq<OrderResponse>(`/trade/attached-order`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parent: clean(parent, true), takeProfit: clean(takeProfit), stopLoss: clean(stopLoss) }),
  });
}

export function cancelOrder(symbol: string, market: string, orderId: string) {
  return tradeReq<OrderResponse>(`/trade/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ symbol, market, orderId }),
  });
}

export function amendOrder(p: { symbol: string; market: string; orderId: string; version: string; price: string; remaining: string }) {
  return tradeReq<OpenOrderDTO>(`/trade/amend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
  });
}

export type FuturesPositionDTO = {
  symbol: string;
  side: "BUY" | "SELL";
  size: string;
  entryPrice: string;
  markPrice: string;
  margin: string;
  leverage: number;
  marginMode?: "ISOLATED" | "CROSS";
  unrealizedPnl: string;
};

export type OptionsPositionDTO = {
  symbol: string;
  optionType: "CALL" | "PUT";
  strikePrice: string;
  expiry: string;
  size: string;
  premium: string;
};

export type PositionsResponse = {
  futures: FuturesPositionDTO[];
  options: OptionsPositionDTO[];
};

export type OpenOrderDTO = {
  amendVersion?: string;
  // Absent on older servers and optimistic rows: never infer these terms
  // from the history projection, price, or the current ticket.
  type?: SubmitOrderParams["type"];
  stopPrice?: string;
  reduceOnly?: boolean;
  leverage?: number;
  marginMode?: SubmitOrderParams["marginMode"];
  hasProtection?: boolean;
  id: string;
  symbol: string;
  market: string;
  side: "BUY" | "SELL";
  price?: string;
  qty: string;
  filled: string;
  status: string;
  // Set only for a take-profit or stop-loss leg belonging to an attached
  // order group; empty for a regular standalone order.
  groupId?: string;
  groupRole?: "TP" | "SL";
};
export type OrdersResponse = { orders: OpenOrderDTO[] };

export function getOrders(account: string, opts?: Pick<RequestInit, "cache" | "signal">) {
  void account;
  return tradeReq<OrdersResponse>(`/trade/orders`, opts);
}

export type OrderHistoryDTO = {
  id: string; symbol: string; market: string; side: "BUY" | "SELL"; type: string;
  price: string; quantity: string; filled: string; status: string;
  rejectReason?: string; avgFillPrice: string; feePaid: string;
  createdAt: string; updatedAt: string;
};
export type OrderHistoryResponse = { orders: OrderHistoryDTO[]; nextCursor?: string };
export type HistoryFilters = { limit?: number; before?: string; after?: string; symbol?: string; market?: string };
export function getOrderHistory(filters: HistoryFilters = {}) {
  const { limit = 50, before, after, symbol, market } = filters;
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set("before", before);
  if (after) params.set("after", after);
  if (symbol) params.set("symbol", symbol);
  if (market) params.set("market", market);
  return tradeReq<OrderHistoryResponse>(`/trade/order-history?${params}`);
}

export type FillDTO = {
  tradeId: string; orderId: string; symbol: string; market: string; side: "BUY" | "SELL";
  price: string; quantity: string; feePaid: string; executedAt: string;
};
export type FillsResponse = { fills: FillDTO[]; nextCursor?: string };
export function getFills(filters: HistoryFilters = {}) {
  const { limit = 50, before, after, symbol, market } = filters;
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set("before", before);
  if (after) params.set("after", after);
  if (symbol) params.set("symbol", symbol);
  if (market) params.set("market", market);
  return tradeReq<FillsResponse>(`/trade/fills?${params}`);
}

export type FundingPaymentDTO = { symbol: string; rate: string; amount: string; createdAt: string };
export type FundingHistoryResponse = {
  payments: FundingPaymentDTO[];
  nextCursor?: string;
  accountId?: string; // Present on owner-bound responses; older servers are cookie scoped.
};
export function getFundingHistory(filters: HistoryFilters = {}, opts?: Pick<RequestInit, "signal">) {
  const { limit = 50, before, after, symbol } = filters;
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set("before", before);
  if (after) params.set("after", after);
  if (symbol) params.set("symbol", symbol);
  return tradeReq<FundingHistoryResponse>(`/trade/funding-history?${params}`, { cache: "no-store", ...opts });
}

export type RealizedPnlDTO = {
  symbol: string; closedQty: string; pnl: string; marginReturned: string;
  isLiquidation: boolean; createdAt: string;
};
export type PnlHistoryResponse = { entries: RealizedPnlDTO[]; nextCursor?: string };
export function getPnlHistory(filters: HistoryFilters = {}) {
  const { limit = 50, before, after, symbol } = filters;
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set("before", before);
  if (after) params.set("after", after);
  if (symbol) params.set("symbol", symbol);
  return tradeReq<PnlHistoryResponse>(`/trade/pnl-history?${params}`);
}

export function getPositions(account: string, opts?: Pick<RequestInit, "cache" | "signal">) {
  void account;
  return tradeReq<PositionsResponse>(`/trade/positions`, opts);
}

export type OptionChainEntry = {
  symbol: string;
  optionType: "CALL" | "PUT";
  strike: string;
  expiry: string;
  bid: string;
  ask: string;
  mid: string;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
};

export type OptionChainResponse = {
  underlying: string;
  spot: string;
  chain: OptionChainEntry[];
  // Real per-instrument fee from the engine's symbol_configs (market=OPTIONS),
  // same percentage-string convention as MarketMetadata.makerFeePct/takerFeePct.
  makerFeePct: string;
  takerFeePct: string;
};

export function getOptionChain(underlying: string) {
  const params = new URLSearchParams({ underlying });
  return req<OptionChainResponse>(`/option-chain?${params}`);
}

// ─── BI2X staking ───────────────────────────────────────────────────────────
// 5% APR, simple interest, no lock-up period, BI2X only. See
// Dex-Backend/internal/api/staking.go for the backend side. The frontend
// computes a LIVE estimate of accrued interest for display (see
// stakingMath.ts) from principalRaw + startedAt alone — no polling needed
// just to watch the number tick up — but the backend always recalculates
// authoritatively at redeem time, so the actual payout never depends on the
// frontend's estimate.

export type StakingPosition = {
  id: string;
  asset: string;
  principalRaw: string;
  aprBps: number;
  startedAt: string;
  status: "active" | "redeemed";
  closedAt?: string;
};

export function getStakingPositions() {
  return tradeReq<{ positions: StakingPosition[] | null }>("/staking/positions");
}

// amount is a human-decimal BI2X string (e.g. "5000"), not raw units.
export function stakeBI2X(amount: string) {
  return tradeReq<{ position: StakingPosition }>("/staking/stake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amount }),
  });
}

// amount omitted (or undefined) redeems the position's full remaining
// principal; a human-decimal string redeems that much of it (partial).
export function redeemStake(positionId: string, amount?: string) {
  return tradeReq<{ position: StakingPosition; principalRaw: string; interestRaw: string; totalRaw: string }>("/staking/redeem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ positionId, amount }),
  });
}

// One entry in the staking history log — every stake and redeem action.
// interestRaw is "0" for a 'stake' event; for a 'redeem' event it's the
// exact interest paid out on that specific redemption (the backend's
// authoritative figure, not a re-derived estimate) — this is what lets the
// redemption history table show interest earned alongside principal.
export type StakingEvent = {
  id: number;
  positionId: string;
  kind: "stake" | "redeem";
  principalRaw: string;
  interestRaw: string;
  createdAt: string;
};

export function getStakingHistory(limit = 100) {
  return tradeReq<{ events: StakingEvent[] | null }>(`/staking/history?limit=${limit}`);
}

// ─── Wallet-area transfers ──────────────────────────────────────────────────
// Each area's balance lives in a different backend store (Spot/Futures are
// partitioned inside the matching-engine's own ledger; Staking/Prediction/
// P2P are separate Postgres-only wallets with their own fund/unfund
// endpoints, modeled on P2P's original pattern — see
// ~/.claude/plans/wallet-separation.md). There is no single "transfer
// anything to anything" backend endpoint: the Portfolio page's transfer UI
// composes these primitives itself (direct for Spot<->Futures, fund/unfund
// for Spot<->{Staking,Prediction,P2P}, and two hops through Spot for any
// other pair, e.g. Futures->Staking).
const transferIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `xfer-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export type WalletTransferResult = { transfer: unknown };

// Direct Spot<->Futures transfer, BI2XUSD only, via the engine's own ledger.
// `amount` is a human-decimal string (e.g. "71" or "71.5"), NOT raw units —
// unlike every fund/unfund wallet-area endpoint below, which take
// amountRaw. The engine's /internal/transfer parses this with Go's
// fixedpoint.FromString, not as a raw integer, so passing a raw-unit
// string here (e.g. from parseBI2XUSDAmount) would be read as an amount
// 1,000,000x too large.
export function walletTransfer(fromMarket: "SPOT" | "FUTURES", toMarket: "SPOT" | "FUTURES", amount: string) {
  return tradeReq<WalletTransferResult>("/wallet/transfer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fromMarket, toMarket, asset: "BI2XUSD", amount }),
  });
}

type WalletAreaBalance = { availableRaw: string; reservedRaw: string; totalRaw: string };

// Staking wallet: BI2X only (it stakes BI2X itself, not a cash balance —
// see Dex-Backend's FundStakingWalletAsset/Staking.Stake, which debit the
// "BI2X" column specifically), main(Spot)<->Staking.
export function getStakingWallet() {
  return tradeReq<{ balance: WalletAreaBalance }>("/staking/wallet");
}
export function fundStakingWallet(amountRaw: string) {
  return tradeReq<{ balance: WalletAreaBalance }>("/staking/wallet/fund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amountRaw, idempotencyKey: transferIdempotencyKey() }),
  });
}
export function unfundStakingWallet(amountRaw: string) {
  return tradeReq<{ balance: WalletAreaBalance }>("/staking/wallet/unfund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amountRaw, idempotencyKey: transferIdempotencyKey() }),
  });
}

// Prediction wallet: BI2XUSD only, main(Spot)<->Prediction.
export function fundPredictionWallet(amountRaw: string) {
  return tradeReq<{ balance: WalletAreaBalance }>("/wallet/prediction/fund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amountRaw, idempotencyKey: transferIdempotencyKey() }),
  });
}
export function unfundPredictionWallet(amountRaw: string) {
  return tradeReq<{ balance: WalletAreaBalance }>("/wallet/prediction/unfund", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ amountRaw, idempotencyKey: transferIdempotencyKey() }),
  });
}

// ─── SIP / SWP ───────────────────────────────────────────────────────────────
// Real scheduled Spot execution: a SIP places a recurring MARKET BUY for a
// fixed USD amount's worth of `asset` on each scheduled date; a SWP places
// the mirror MARKET SELL. See Dex-Backend's internal/api/sipswp.go (the
// background worker) and internal/repo/sipswp.go (the scheduling/next-run-
// date logic) — there is no client-side scheduling here at all, the backend
// worker polls and executes plans on its own regardless of whether this
// page is even open.
export type SipSwpKind = "SIP" | "SWP";
export type SipSwpFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type SipSwpStatus = "active" | "paused" | "cancelled" | "completed";

export type SipSwpPlan = {
  id: string;
  kind: SipSwpKind;
  name: string;
  asset: string;
  quoteAsset: string;
  amountUsdRaw: string;
  frequency: SipSwpFrequency;
  dayOfPeriod?: number;
  startDate: string;
  endDate?: string;
  status: SipSwpStatus;
  nextRunDate: string;
  executionsCompleted: number;
  totalUsdRaw: string;
  createdAt: string;
  updatedAt: string;
};

export type SipSwpExecution = {
  id: string;
  planId: string;
  scheduledDate: string;
  status: "completed" | "skipped" | "failed";
  orderId?: string;
  amountUsdRaw: string;
  qtyRaw?: string;
  price?: string;
  skipReason?: string;
  createdAt: string;
};

export type CreateSipSwpPlanParams = {
  kind: SipSwpKind;
  name?: string;
  asset: string;
  quoteAsset?: string;
  amountUsdRaw: string;
  frequency: SipSwpFrequency;
  dayOfPeriod?: number;
  startDate: string;
  endDate?: string;
};

export function createSipSwpPlan(params: CreateSipSwpPlanParams) {
  return tradeReq<{ plan: SipSwpPlan }>("/sip/plans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export function getSipSwpPlans() {
  return tradeReq<{ plans: SipSwpPlan[] | null }>("/sip/plans");
}

export function getSipSwpPlan(planId: string) {
  return tradeReq<{ plan: SipSwpPlan }>(`/sip/plans/get?planId=${encodeURIComponent(planId)}`);
}

export function getSipSwpExecutions(planId: string, limit = 100) {
  return tradeReq<{ executions: SipSwpExecution[] | null }>(`/sip/plans/executions?planId=${encodeURIComponent(planId)}&limit=${limit}`);
}

function sipSwpPlanAction(path: string, planId: string) {
  return tradeReq<{ status: string }>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ planId }),
  });
}

export const pauseSipSwpPlan = (planId: string) => sipSwpPlanAction("/sip/plans/pause", planId);
export const resumeSipSwpPlan = (planId: string) => sipSwpPlanAction("/sip/plans/resume", planId);
export const cancelSipSwpPlan = (planId: string) => sipSwpPlanAction("/sip/plans/cancel", planId);

// parseSipAmount/formatSipAmount: same raw-unit (6-decimal) convention as
// parseBI2XUSDAmount/formatBI2XUSDAmount in p2pApi.ts, duplicated here
// rather than imported across modules to keep apiClient.ts's SIP/SWP
// section self-contained (p2pApi.ts hits a different base URL entirely —
// VITE_AUTH_API_URL vs this file's TRADE_API_URL — so the two were never
// meant to share runtime state, just this one numeric convention).
export function parseSipAmount(value: string): string {
  if (!/^\d+(\.\d{0,6})?$/.test(value) || Number(value) <= 0) throw new Error("Enter a valid amount with up to 6 decimal places");
  const [whole, fraction = ""] = value.split(".");
  return (BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"))).toString();
}
export function formatSipAmount(raw: string): string {
  const value = BigInt(raw || "0");
  const whole = value / 1_000_000n;
  const fraction = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export type WalletTransaction = { id: string; kind: string; token: string; amount: string; txHash?: string; status: string; createdAt: string; fromArea?: string; toArea?: string };
export function getWalletTransactions(offset = 0, kind = "") {
  return tradeReq<{ transactions: WalletTransaction[]; hasMore: boolean }>(`/wallet/transactions?offset=${offset}&kind=${encodeURIComponent(kind)}&include=all`);
}
