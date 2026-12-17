import { useEffect, useState } from "react";
import { getSpotBuyQuote, type SpotBuyQuote } from "./apiClient";

const quoteMaxAge = 8000;
const decimal = /^\d+(?:\.\d+)?$/;

export function useSpotBuyQuote(account: string | undefined, symbol: string, maxSpend: string, slippageBps: string) {
  const key = JSON.stringify([account, symbol, maxSpend, slippageBps]);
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
        const quote = await getSpotBuyQuote(symbol, maxSpend, slippageBps, request.signal);
        if (controller.signal.aborted) return;
        const values = [quote.bestAsk, quote.maxPrice, quote.maxSpend, quote.qty, quote.orderValue, quote.fee, quote.reserved];
        if (quote.accountId !== account || values.some(v => typeof v !== "string" || !decimal.test(v) || !Number.isFinite(Number(v))) ||
            Number(quote.maxSpend) !== Number(maxSpend) || Number(quote.qty) <= 0 ||
            Number(quote.bestAsk) <= 0 || Number(quote.maxPrice) < Number(quote.bestAsk) ||
            Number(quote.reserved) <= 0 || Number(quote.reserved) > Number(maxSpend)) {
          throw new Error("The Spot buy quote could not be verified.");
        }
        setState({ key, quote, quotedAt: Date.now() });
      } catch (err) {
        if (!controller.signal.aborted) setState({
          key, quotedAt: Date.now(), error: err instanceof Error && err.name !== "AbortError"
            ? err.message : "Spot buy quote unavailable. Please try again.",
        });
      } finally {
        clearTimeout(timeout);
        controller.signal.removeEventListener("abort", cleanup);
        if (!controller.signal.aborted) poll = setTimeout(refresh, 2500);
      }
    }
    poll = setTimeout(refresh, 120);
    return () => { controller.abort(); clearTimeout(poll); };
  }, [account, symbol, maxSpend, slippageBps, key]);

  const current = state?.key === key && Date.now() - state.quotedAt < quoteMaxAge ? state : undefined;
  return {
    quote: current?.quote,
    error: current?.error,
    isFresh: () => !!current?.quote && Date.now() - current.quotedAt < quoteMaxAge,
  };
}
