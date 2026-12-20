import { useEffect, useRef, useState } from "react";
import { getFuturesFeeQuote, type FuturesFeeQuote } from "./apiClient";

const pollMs = 5000;
const staleMs = 12000;

export type FuturesRates = {
  maker: number;
  taker: number;
  liquidation: number;
  maintenance: number;
  policy: "maintenance-only" | "fee-aware";
  feeLock: { version: string; reserveRate: number; bankruptcyRate: number; previewOnly: boolean } | null;
};

export function parseFuturesRates(quote: FuturesFeeQuote, account: string, symbol: string): FuturesRates | null {
  if (quote.accountId !== account || quote.symbol !== symbol) return null;
  const decimal = (rate: string) =>
    typeof rate === "string" && /^\d+(?:\.\d+)?$/.test(rate) ? Number(rate) : NaN;
  const maker = decimal(quote.makerRate);
  const taker = decimal(quote.takerRate);
  const liquidation = decimal(quote.liquidationRate);
  const maintenance = decimal(quote.maintenanceMarginRate);
  const policy = quote.isolatedTriggerPolicy;
  if (!(maker >= 0 && maker <= 0.05 && taker >= 0 && taker <= 0.05 &&
    liquidation >= 0 && liquidation < 1 && maintenance > 0 && maintenance < 1)) return null;
  if (policy !== "maintenance-only" && policy !== "fee-aware") return null;
  if (policy === "fee-aware" && maintenance + liquidation >= 1) return null;
  let feeLock: FuturesRates["feeLock"] = null;
  if (quote.feeLockPolicy !== undefined) {
    const locked = quote.feeLockPolicy;
    if (!locked || typeof locked !== "object" || typeof locked.enabled !== "boolean") return null;
    if (locked.enabled) {
      const reserveRate = decimal(locked.reserveRate);
      const bankruptcyRate = decimal(locked.bankruptcyFeeRate);
      if (typeof locked.version !== "string" || !locked.version.trim() ||
        locked.marginMode !== "ISOLATED" || locked.reserveBasis !== "entry-notional" ||
        locked.bankruptcyFeeBasis !== "entry-notional" || locked.riskTriggerPolicy !== "maintenance-only" ||
        (locked.reservationMode !== undefined && locked.reservationMode !== "preview-only") ||
        policy !== "maintenance-only" || !(bankruptcyRate >= 0 && bankruptcyRate < 1) ||
        !(reserveRate >= Math.max(liquidation, bankruptcyRate) && reserveRate < 1)) return null;
      feeLock = { version: locked.version, reserveRate, bankruptcyRate, previewOnly: locked.reservationMode === "preview-only" };
    }
  }
  return { maker, taker, liquidation, maintenance, policy, feeLock };
}

async function fetchRates(account: string, symbol: string, controller: AbortController) {
  const timeout = setTimeout(() => controller.abort(), pollMs);
  try {
    return parseFuturesRates(await getFuturesFeeQuote(symbol, controller.signal), account, symbol);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function sameRates(a: FuturesRates, b: FuturesRates) {
  return a.maker === b.maker && a.taker === b.taker && a.liquidation === b.liquidation &&
    a.maintenance === b.maintenance && a.policy === b.policy &&
    a.feeLock?.version === b.feeLock?.version &&
    a.feeLock?.reserveRate === b.feeLock?.reserveRate &&
    a.feeLock?.bankruptcyRate === b.feeLock?.bankruptcyRate && a.feeLock?.previewOnly === b.feeLock?.previewOnly;
}

export function useFuturesFeeQuote(account: string | undefined, symbol: string | undefined) {
  const [quote, setQuote] = useState<{ key: string; rates: FuturesRates | null; until: number }>();
  const key = account && symbol ? JSON.stringify([account, symbol]) : undefined;
  const current = useRef(key);
  current.current = key;
  const requestID = useRef(0);
  const live = key && quote?.key === key && Date.now() < quote.until ? quote.rates : null;

  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(() => setQuote(old => old === quote ? undefined : old), Math.max(0, quote.until - Date.now()));
    return () => clearTimeout(timer);
  }, [quote]);

  useEffect(() => {
    setQuote(undefined);
    if (!key || !account || !symbol) return;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    let stopped = false;
    const next = async () => {
      controller = new AbortController();
      const id = ++requestID.current;
      const rates = await fetchRates(account, symbol, controller);
      if (stopped || current.current !== key) return;
      if (id === requestID.current) setQuote({ key, rates, until: Date.now() + staleMs });
      timer = setTimeout(next, pollMs);
    };
    void next();
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [account, symbol, key]);

  // Recheck immediately before a new order can use the preview. Never size
  // or submit a new position with another account's/market's rates.
  async function refreshForSubmit(): Promise<"ready" | "changed" | "unavailable"> {
    if (!live || !key || !account || !symbol || current.current !== key) return "unavailable";
    const id = ++requestID.current;
    const next = await fetchRates(account, symbol, new AbortController());
    if (current.current !== key || id !== requestID.current) return "unavailable";
    setQuote({ key, rates: next, until: Date.now() + staleMs });
    if (!next) return "unavailable";
    return sameRates(next, live) ? "ready" : "changed";
  }

  return { rates: live, refreshForSubmit };
}
