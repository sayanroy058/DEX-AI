import { useEffect, useRef, useState } from "react";
import { getSpotFeeQuote, type SpotFeeQuote } from "./apiClient";

const pollMs = 5000;
export type SpotRates = { maker: number; taker: number };

function parseSpotRates(quote: SpotFeeQuote, account: string): SpotRates | null {
  if (quote.accountId !== account) return null;
  const parse = (rate: string) =>
    typeof rate === "string" && /^\d+(?:\.\d+)?$/.test(rate) ? Number(rate) : NaN;
  const maker = parse(quote.makerRate);
  const taker = parse(quote.takerRate);
  return maker >= 0 && maker <= 0.05 && taker >= 0 && taker <= 0.05 ? { maker, taker } : null;
}

async function fetchRates(account: string, controller: AbortController) {
  const timeout = setTimeout(() => controller.abort(), pollMs);
  try {
    return parseSpotRates(await getSpotFeeQuote(controller.signal), account);
  } finally {
    clearTimeout(timeout);
  }
}

export function useSpotFeeQuote(account: string | undefined) {
  const [quote, setQuote] = useState<{ account: string; rates: SpotRates | null }>();
  const current = useRef(account);
  current.current = account;
  const requestID = useRef(0);
  const rates = account && quote?.account === account ? quote.rates : null;

  useEffect(() => {
    setQuote(undefined);
    if (!account) return;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function poll() {
      if (stopped || !account) return;
      const seq = ++requestID.current;
      controller = new AbortController();
      let next = null;
      try { next = await fetchRates(account, controller); } catch { /* clear stale quote */ }
      if (stopped || current.current !== account) return;
      if (seq === requestID.current) setQuote({ account, rates: next });
      timer = setTimeout(poll, pollMs);
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
  }, [account]);

  // Check again immediately before submitting. If a fee or tier changed,
  // refresh the estimate and let the person review it before placing.
  async function refreshForSubmit(): Promise<"ready" | "changed" | "unavailable"> {
    if (!account || !rates || current.current !== account) return "unavailable";
    const seq = ++requestID.current;
    let next = null;
    try { next = await fetchRates(account, new AbortController()); } catch { /* fail closed */ }
    if (current.current !== account) return "unavailable";
    // A newer polling request already owns state, but it must not cause an
    // otherwise verified quote to be overwritten by an older response.
    if (seq === requestID.current) setQuote({ account, rates: next });
    if (!next) return "unavailable";
    return next.maker === rates.maker && next.taker === rates.taker ? "ready" : "changed";
  }
  return { rates, refreshForSubmit };
}
