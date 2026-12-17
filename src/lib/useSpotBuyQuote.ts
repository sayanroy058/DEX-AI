import { useEffect, useState } from "react";
import { ApiError, getSpotBuyQuote, type SpotBuyQuote } from "./apiClient";

const quoteMaxAge = 8000;
const noExecutableBudgetQuote = "No executable Spot liquidity within your budget and exchange minimum.";

function isUnfillableBudgetPreview(err: unknown) {
  if (!(err instanceof ApiError) || err.status !== 400 || err.code) return false;
  // The gateway wraps the engine's plain preview rejection as { error }.
  try {
    return JSON.parse(err.message)?.error === noExecutableBudgetQuote;
  } catch {
    return err.message.trim() === noExecutableBudgetQuote;
  }
}
const decimal = /^\d+(?:\.\d+)?$/;

export function useSpotBuyQuote(account: string | undefined, symbol: string, maxSpend: string, feeVersion: string | undefined, legacySlippageBps?: string) {
  const key = JSON.stringify([account, symbol, maxSpend, feeVersion, legacySlippageBps]);
  const [state, setState] = useState<{ key: string; quote?: SpotBuyQuote; error?: string; quotedAt: number }>();
  useEffect(() => {
    if (!account || !symbol || Number(maxSpend) <= 0) return;
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout>;
    async function refresh() {
      const request = new AbortController();
      const timeout = setTimeout(() => request.abort(), 4000);
      const cleanup = () => request.abort();
      controller.signal.addEventListener("abort", cleanup, { once: true });
      try {
        const quote = await getSpotBuyQuote(symbol, maxSpend, legacySlippageBps === undefined ? "budget" : { slippageBps: legacySlippageBps }, request.signal);
        if (controller.signal.aborted) return;
        const values = [quote.bestAsk, quote.maxSpend, quote.qty, quote.orderValue, quote.fee, quote.reserved];
        if (legacySlippageBps === undefined && quote.mode !== "budget") {
          throw new Error("Spot budget buys are unavailable. Please try again shortly.");
        }
        if (legacySlippageBps !== undefined && (quote.mode === "budget" || typeof quote.maxPrice !== "string" ||
          !decimal.test(quote.maxPrice) || !Number.isFinite(Number(quote.maxPrice)) || Number(quote.maxPrice) < Number(quote.bestAsk))) {
          throw new Error("The fixed-quantity Spot buy quote could not be verified.");
        }
        if (quote.accountId !== account || values.some(v => typeof v !== "string" || !decimal.test(v) || !Number.isFinite(Number(v))) ||
            Number(quote.maxSpend) !== Number(maxSpend) || Number(quote.qty) <= 0 ||
            Number(quote.bestAsk) <= 0 || Number(quote.orderValue) <= 0 ||
            Number(quote.reserved) <= 0 || Number(quote.reserved) > Number(maxSpend)) {
          throw new Error("The Spot buy quote could not be verified.");
        }
        setState({ key, quote, quotedAt: Date.now() });
      } catch (err) {
        if (!controller.signal.aborted) {
          const emptyBudgetPreview = legacySlippageBps === undefined && isUnfillableBudgetPreview(err);
          setState({
            key, quotedAt: Date.now(), error: emptyBudgetPreview ? undefined
              : err instanceof Error && err.name !== "AbortError" ? err.message : "Spot buy quote unavailable. Please try again.",
          });
        }
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener("abort", cleanup);
        if (!controller.signal.aborted) poll = setTimeout(refresh, 2500);
      }
    }
    poll = setTimeout(refresh, 120);
    return () => { controller.abort(); clearTimeout(poll); };
  }, [account, symbol, maxSpend, feeVersion, legacySlippageBps, key]);

  const current = state?.key === key && Date.now() - state.quotedAt < quoteMaxAge ? state : undefined;
  return {
    key,
    quote: current?.quote,
    error: current?.error,
    isFresh: () => !!current?.quote && Date.now() - current.quotedAt < quoteMaxAge,
  };
}
