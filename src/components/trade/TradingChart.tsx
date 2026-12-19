import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { INITIAL_MARKETS } from "@/lib/mockData";
import { CHART_LIBRARY_ROOT, CHART_STANDALONE_URL } from "@/lib/chartAssetPaths";
import { createBinanceDatafeed } from "@/lib/binanceDatafeed";
import { createBI2XDatafeed } from "@/lib/bi2xDatafeed";
import { readTheme, type ThemeMode } from "@/lib/theme";
import { Maximize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TradePanel, type MarketMode, type Side } from "@/components/trade/TradePanel";
import { useOrders } from "@/lib/useOrders";
import type { OptionChainEntry } from "@/lib/apiClient";

function marketFor(symbol: string) {
  return INITIAL_MARKETS.find(m => m.symbol === symbol);
}

// BI2X isn't a Binance ticker (see backendMarkets.ts's comment on this pair)
// — it needs its own datafeed (bi2xDatafeed.ts, backed by the BI2X feed's
// TradingView UDF endpoints via Dex-Backend's CORS-avoiding proxy) instead
// of createBinanceDatafeed(), which would otherwise silently query Binance
// for a "BI2XUSDT" pair that doesn't exist there.
function isBI2X(symbol: string): boolean {
  return (marketFor(symbol)?.base ?? symbol.split("-")[0]).toUpperCase() === "BI2X";
}

function toTradingViewSymbol(symbol: string): string {
  const market = marketFor(symbol);
  // const asset = market?.asset;
  const base = (market?.base ?? symbol.split("-")[0]).toUpperCase();

  // Forex/commodity/stocks charting is DISABLED along with the rest of those
  // asset classes (2026-09-11 product decision: crypto-only for now — see
  // MarketList.tsx's comingSoon flag). MarketList/Markets.tsx no longer let a
  // user select one of these symbols, so this branch is unreachable in
  // practice; commented out rather than deleted so re-enabling those asset
  // classes also restores their charts with no rework here.
  //
  // if (asset === "forex") return `FX:${symbol}`;
  // if (asset === "stocks") {
  //   // market.base carries price-fetcher's exact Redis key casing
  //   // ("AAPL.us") for the index-price lookup elsewhere — TradingView's own
  //   // resolver wants the bare uppercase ticker, so strip the ".us" suffix
  //   // rather than reuse the upper-cased `base` above (which would send the
  //   // nonsensical "NASDAQ:AAPL.US").
  //   const ticker = (market?.base ?? symbol).replace(/\.us$/i, "").toUpperCase();
  //   return `NASDAQ:${ticker}`;
  // }
  // if (asset === "commodity") {
  //   // Keyed against mockData.ts's `base` values (upper-cased above) — only
  //   // GOLD, SILVER, and CrudeOIL are currently real (backed by
  //   // price-fetcher's Live-Rates.com feed); WTI-USD's base is "CrudeOIL",
  //   // not "OIL".
  //   const commodityMap: Record<string, string> = {
  //     GOLD: "TVC:GOLD",
  //     SILVER: "TVC:SILVER",
  //     CRUDEOIL: "TVC:USOIL",
  //   };
  //   return commodityMap[base] ?? `TVC:${base}`;
  // }
  // crypto (perp/spot/options) -> Binance live price feed on TradingView,
  // using the {BASE}USD pair (e.g. BINANCE:BTCUSD).
  return `BINANCE:${base}USD`;
}

declare global {
  interface Window {
    TradingView?: any;
  }
}

// ─── Licensed Advanced Charting Library (crypto pairs) ─────────────────────
//
// The licensed library ships as a static bundle (public/charting_library/,
// copied from the vendor drop — see .gitignore) and, unlike the free tv.js
// embed, has no data of its own: it always needs an explicit `datafeed`.
// Crypto pairs get a small custom datafeed backed by Binance's public REST +
// WS APIs (binanceDatafeed.ts) — the same data source the previous free
// widget used via TradingView's own BINANCE: resolver, just fetched
// ourselves since the licensed library can't resolve TradingView-hosted
// symbols on its own.

// The two libraries both define window.TradingView.widget, and whichever
// loads second overwrites the first's — they cannot coexist on one page. In
// practice a session only ever needs one (all-crypto vs. mixed-asset
// layouts are rare in the same view), but track which is currently loaded
// so a layout that mixes asset classes reloads the right script instead of
// silently reusing the wrong one.
let loadedVariant: "advanced" | "embed" | null = null;
let advancedLibScriptPromise: Promise<void> | null = null;
let embedScriptEl: HTMLScriptElement | null = null;
let advancedLibScriptEl: HTMLScriptElement | null = null;

// The two script tags mutate the same `window.TradingView` global and
// cannot coexist (see note below) — switching asset classes mid-session
// must fully discard whichever variant is currently loaded (both its
// script tag and the cached load promise) before the other can load, or
// the new script's init runs against a global left half-clobbered by the
// old one, corrupting the still-live widget it's replacing (surfaced as
// "FEED [...]: Destroying with not-empty state" from the old widget and a
// "Cannot read properties of null (reading 'parentNode')" crash from the
// new one).
function discardLoadedVariant() {
  window.TradingView = undefined;
  advancedLibScriptPromise = null;
  tvScriptPromise = null;
  advancedLibScriptEl?.remove();
  advancedLibScriptEl = null;
  embedScriptEl?.remove();
  embedScriptEl = null;
  loadedVariant = null;
}

function loadAdvancedChartingLibrary(): Promise<void> {
  if (loadedVariant === "advanced") return advancedLibScriptPromise!;
  if (loadedVariant === "embed") discardLoadedVariant();
  advancedLibScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = CHART_STANDALONE_URL;
    script.async = true;
    script.onload = () => {
      loadedVariant = "advanced";
      resolve();
    };
    script.onerror = reject;
    advancedLibScriptEl = script;
    document.head.appendChild(script);
  });
  return advancedLibScriptPromise;
}

// ─── Free tv.js embed (non-crypto: forex / stocks / commodity) ─────────────
//
// These asset classes are UI-only today (no live backend, mock prices) and
// were previously charted via TradingView's own hosted data through the free
// widget's built-in resolver, which the Binance-only custom datafeed above
// cannot serve. Keeping tv.js for this slice avoids losing that chart
// entirely; swap it to the licensed library once a real data source for
// these asset classes exists.

let tvScriptPromise: Promise<void> | null = null;
function loadTradingViewEmbedScript(): Promise<void> {
  if (loadedVariant === "embed") return tvScriptPromise!;
  if (loadedVariant === "advanced") discardLoadedVariant();
  tvScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://s3.tradingview.com/tv.js";
    script.async = true;
    script.onload = () => {
      loadedVariant = "embed";
      resolve();
    };
    script.onerror = reject;
    embedScriptEl = script;
    document.head.appendChild(script);
  });
  return tvScriptPromise;
}

function ChartPane({ symbol, timeframe }: { symbol: string; timeframe: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<any>(null);
  // Tracks which variant/theme the widget currently live in widgetRef was
  // actually constructed with, so the theme-change effect below can tell
  // "the widget already reflects this theme" (nothing to do — e.g. right
  // after the reconstruction effect just built it with the current theme)
  // apart from "a real toggle happened while the widget was already up".
  const widgetThemeRef = useRef<ThemeMode | null>(null);
  const persistRef = useRef<(() => void) | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readTheme);
  const isCrypto = marketFor(symbol)?.asset === "crypto" || !marketFor(symbol);
  const base = (marketFor(symbol)?.base ?? symbol.split("-")[0]).toUpperCase();
  const tvSymbol = toTradingViewSymbol(symbol);
  // useId gives a stable id across re-renders (unlike a counter/random value
  // generated in the render body) without ever colliding with another
  // ChartPane's id — tv.js's embed widget looks its container up by id
  // string (container_id), not a DOM element reference, so it needs one.
  const reactId = useId();
  const containerId = `tv-embed-${reactId.replace(/:/g, "")}`;

  useEffect(() => {
    const onThemeChange = (event: Event) => {
      setTheme((event as CustomEvent<ThemeMode>).detail);
    };

    window.addEventListener("dex-theme-change", onThemeChange);
    return () => window.removeEventListener("dex-theme-change", onThemeChange);
  }, []);

  // Theme-only updates: call the Advanced Charting Library widget's own
  // changeTheme() API instead of tearing down and rebuilding the whole
  // widget (which the reconstruction effect below still does, but no
  // longer runs for a theme toggle — see this effect's dependency array
  // and the reconstruction effect's, which no longer lists `theme` at
  // all). Toggling dark/light previously reloaded the widget's full price
  // history on every toggle purely to repaint colors — see
  // PERFORMANCE-CODE-REVIEW-FINDINGS.md frontend item #6. Only wired for
  // the crypto/Advanced Charting Library path: the free tv.js embed (the
  // non-crypto asset classes, currently UI-only/unreachable per this
  // file's other comments) has no equivalent live-update API, so it keeps
  // reconstructing on theme change same as before.
  useEffect(() => {
    if (!isCrypto) return;
    if (widgetThemeRef.current === null || widgetThemeRef.current === theme) return;
    const widget = widgetRef.current;
    if (!widget?.changeTheme) return;
    widget.changeTheme(theme === "light" ? "light" : "dark").catch(() => {
      // Best-effort: if the live theme swap fails for any reason, the chart
      // simply keeps its previous colors until the next full reconstruction
      // (e.g. a symbol change) rather than crashing the pane.
    });
    widgetThemeRef.current = theme;
  }, [theme, isCrypto]);

  useEffect(() => {
    let cancelled = false;
    let disposeDatafeed: (() => void) | undefined;
    const container = containerRef.current;
    if (!container) return;
    container.innerHTML = "";

    // Read the CURRENT theme at construction time without listing `theme`
    // in this effect's dependency array — a live theme toggle is handled
    // entirely by the changeTheme effect above instead of tearing this
    // widget down. `theme` is still what a brand-new widget (first mount,
    // or a real reconstruction triggered by symbol/timeframe changing)
    // opens with, since this reads the latest render's value each time the
    // effect actually runs.
    const initialTheme = theme;
    const isLight = initialTheme === "light";

    const commonOptions = {
      autosize: true,
      interval: timeframe,
      timezone: "Etc/UTC",
      theme: isLight ? "light" : "dark",
      style: "1",
      locale: "en",
      enable_publishing: false,
      allow_symbol_change: false,
      save_image: false,
      calendar: false,
      hide_top_toolbar: false,
      hide_legend: false,
      hide_side_toolbar: false,
      // Advanced Charting Library path: pass the DOM element directly
      // (`container` accepts `HTMLElement | string` per
      // charting_library.d.ts). The free tv.js embed path below strips this
      // back out in favor of container_id — a previous container_id attempt
      // failed with "There is no such element - #" only because the id it
      // referenced was never actually set on the container's JSX (see
      // containerId/useId above), not because tv.js can't take an id.
      container,
      disabled_features: [
        "header_fullscreen_button", // Keep the app overlay with Buy/Sell as the expand control.
        "header_compare",
        "compare_symbol",
        "header_symbol_search",
        "symbol_search_hot_key",
        "study_templates",
        "popup_hints",
      ],
    };

    if (isCrypto) {
      const isBi2x = isBI2X(symbol);
      // Keep one shared layout across symbols: chart style, indicators and
      // drawings configured on any crypto pair become the default everywhere.
      const storageKey = "dex-chart-state-v2:crypto-shared";
      const readSavedData = (): object | undefined => {
        try {
          const raw = localStorage.getItem(storageKey);
          return raw ? JSON.parse(raw) : undefined;
        } catch {
          return undefined;
        }
      };
      const persist = () => {
        try {
          widgetRef.current?.save?.((state: object) => {
            try {
              localStorage.setItem(storageKey, JSON.stringify(state));
            } catch {
              // Storage full or blocked — drawings just won't persist.
            }
          });
        } catch {
          // Widget not ready or already torn down.
        }
      };
      persistRef.current = persist;
      loadAdvancedChartingLibrary().then(() => {
        if (cancelled || !window.TradingView) return;
        // The previous symbol's widget persists during teardown. Read only
        // now so that final save is included in this chart's restored state.
        const savedData = readSavedData();
        const reloadHistory = () => {
          const current = widgetRef.current;
          if (cancelled || !current) return;
          void current.chartReady().then(() => {
            if (!cancelled && widgetRef.current === current) current.activeChart().resetData();
          }).catch(() => {});
        };
        const bi2xFeed = isBi2x ? createBI2XDatafeed(reloadHistory) : undefined;
        disposeDatafeed = bi2xFeed?.dispose;
        const widget = new window.TradingView.widget({
          ...commonOptions,
          ...(savedData ? { saved_data: savedData } : {}),
          auto_save_delay: 1,
          symbol: isBi2x ? "BI2X" : base,
          datafeed: bi2xFeed ?? createBinanceDatafeed(),
          library_path: CHART_LIBRARY_ROOT,
          studies_overrides: {},
        });
        widgetRef.current = widget;
        widgetThemeRef.current = initialTheme;
        // Both provisioned Advanced Charting bundles expose chartReady().
        // Capturing the instance also prevents an old chart's promise from
        // subscribing on the replacement chart after a symbol switch.
        void widget.chartReady().then(() => {
          if (cancelled || widgetRef.current !== widget) return;
          widget.subscribe("onAutoSaveNeeded", persist);
        }).catch(() => {});

      });
    } else {
      // tv.js's free embed widget resolves its container by id string at
      // construction time rather than accepting the DOM element directly —
      // pass container_id (and drop the element-based `container` option,
      // which this widget doesn't understand) with the id set on the JSX
      // node below.
      const { container: _container, ...embedOptions } = commonOptions;
      loadTradingViewEmbedScript().then(() => {
        if (cancelled || !window.TradingView) return;
        if (!document.getElementById(containerId)) return;
        widgetRef.current = new window.TradingView.widget({
          ...embedOptions,
          container_id: containerId,
          symbol: tvSymbol,
          studies: ["Volume@tv-basicstudies"],
        });
        widgetThemeRef.current = initialTheme;
      });
    }

    const onUnload = () => persistRef.current?.();
    window.addEventListener("beforeunload", onUnload);

    return () => {
      cancelled = true;
      disposeDatafeed?.();
      window.removeEventListener("beforeunload", onUnload);
      persistRef.current?.();
      persistRef.current = null;
      if (widgetRef.current?.remove && container.isConnected) {
        try {
          widgetRef.current.remove();
        } catch {
          // Widget teardown can throw if its internal DOM node was already
          // detached (e.g. rapid symbol switches); safe to ignore.
        }
      }
      widgetRef.current = null;
      widgetThemeRef.current = null;
    };
    // `theme` is intentionally excluded — a live theme toggle is handled by
    // the changeTheme effect above without tearing this widget down. This
    // effect only reconstructs when the symbol, timeframe, asset-class
    // variant, or container identity actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCrypto, base, tvSymbol, timeframe, containerId]);

  return <div ref={containerRef} id={containerId} className="h-full w-full" />;
}

const LAYOUTS = [
  { id: "1", label: "1", cols: 1, rows: 1 },
  { id: "2v", label: "2 ↔", cols: 2, rows: 1 },
  { id: "2h", label: "2 ↕", cols: 1, rows: 2 },
  { id: "4", label: "4", cols: 2, rows: 2 },
];

function ChartGrid({ symbol }: { symbol: string }) {
  const tf = "15";
  const layout = LAYOUTS[0];
  const panes = layout.cols * layout.rows;

  return (
    <div
      className="flex-1 grid gap-1 p-1 min-h-0"
      style={{
        gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))`,
      }}
    >
      {Array.from({ length: panes }).map((_, i) => (
        <div key={i} className="glass-strong rounded-lg overflow-hidden border border-border/40 min-h-0">
          <ChartPane symbol={symbol} timeframe={tf} />
        </div>
      ))}
    </div>
  );
}

export function TradingChart({
  symbol, price, mode, onModeChange, selectedOption, orders,
}: {
  symbol: string;
  price?: number;
  // Everything below is optional and only used by the maximize overlay's
  // floating Buy/Sell (see MaximizedChartOverlay) — every existing call
  // site that doesn't pass these still renders exactly as before, just
  // without a working Buy/Sell button while maximized (the maximize
  // button itself still always renders). The trade page (Index.tsx) is
  // expected to pass all of these since it already has them in scope for
  // its own TradePanel instance.
  mode?: MarketMode;
  onModeChange?: (mode: MarketMode) => void;
  selectedOption?: OptionChainEntry | null;
  orders?: ReturnType<typeof useOrders>;
}) {
  const [maximized, setMaximized] = useState(false);

  // Esc closes the maximized overlay, same convention as the native
  // Fullscreen API this stands in for (see TradingChart's own file-level
  // comment on why it can't just use that API directly — TradingView's
  // embed widget's own fullscreen button targets its iframe, which would
  // hide our floating buttons entirely).
  useEffect(() => {
    if (!maximized) return;
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") setMaximized(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [maximized]);

  return (
    <div className="glass rounded-b-xl rounded-t-none flex flex-col h-full overflow-hidden relative">
      <Button
        variant="outline"
        size="icon"
        className="absolute top-2 right-2 z-10 h-7 w-7 glass-strong"
        title="Maximize chart"
        onClick={() => setMaximized(true)}
      >
        <Maximize2 className="h-3.5 w-3.5" />
      </Button>
      <ChartGrid symbol={symbol} />
      {maximized && createPortal(
        <MaximizedChartOverlay
          symbol={symbol}
          price={price ?? 0}
          mode={mode}
          onModeChange={onModeChange}
          selectedOption={selectedOption}
          orders={orders}
          onClose={() => setMaximized(false)}
        />,
        document.body
      )}
    </div>
  );
}

// MaximizedChartOverlay fills the viewport (an app-level stand-in for
// native fullscreen — see TradingChart's doc comment) with the chart and a
// floating Buy/Sell pill pair docked bottom-right, matching the reference
// trading-terminal screenshots this was built from. Tapping Buy or Sell
// opens the real TradePanel (the same order-entry logic the non-maximized
// layout already uses, not a reimplementation) as a floating card
// preselected to that side; closing it returns to just the chart +
// buttons, not back out of maximize.
function MaximizedChartOverlay({
  symbol, price, mode, onModeChange, selectedOption, orders, onClose,
}: {
  symbol: string;
  price: number;
  mode?: MarketMode;
  onModeChange?: (mode: MarketMode) => void;
  selectedOption?: OptionChainEntry | null;
  orders?: ReturnType<typeof useOrders>;
  onClose: () => void;
}) {
  const [openSide, setOpenSide] = useState<Side | null>(null);
  const canTrade = orders !== undefined;

  return (
    <div className="fixed inset-0 z-[100] bg-background flex flex-col">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border/50 glass-strong">
        <span className="text-sm font-semibold">{symbol}</span>
        <Button variant="ghost" size="icon" className="h-7 w-7" title="Exit maximized view (Esc)" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 min-h-0 relative flex flex-col">
        <ChartGrid symbol={symbol} />

        {canTrade && (
          <div className="absolute top-14 right-20 z-10 flex flex-col items-end gap-2">
            <div className="flex gap-2">
              <Button
                onClick={() => setOpenSide(openSide === "buy" ? null : "buy")}
                className="bg-gradient-buy text-buy-foreground hover:shadow-glow-buy h-11 px-6 font-bold shadow-lg"
              >
                Buy
              </Button>
              <Button
                onClick={() => setOpenSide(openSide === "sell" ? null : "sell")}
                variant="destructive"
                className="h-11 px-6 font-bold shadow-lg"
              >
                Sell
              </Button>
            </div>
            {openSide && (
              <div className="glass-strong rounded-xl border border-border/50 shadow-xl w-[320px] max-h-[70vh] overflow-y-auto">
                <div className="flex items-center justify-between px-3 py-2 border-b border-border/40">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Place Order</span>
                  <button onClick={() => setOpenSide(null)} className="text-muted-foreground hover:text-foreground">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <TradePanel
                  symbol={symbol}
                  price={price}
                  selectedOption={selectedOption}
                  mode={mode}
                  onModeChange={onModeChange}
                  orders={orders!}
                  initialSide={openSide}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
