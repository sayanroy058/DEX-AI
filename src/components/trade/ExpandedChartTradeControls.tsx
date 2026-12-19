import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { GripVertical, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TradePanel, type MarketMode, type Side } from "@/components/trade/TradePanel";
import type { useOrders } from "@/lib/useOrders";
import type { OptionChainEntry } from "@/lib/apiClient";

type Position = { x: number; y: number };
type Bounds = { width: number; height: number; controlsWidth: number; controlsHeight: number };
type Drag = Position & { pointerId: number; startX: number; startY: number };

const EDGE = 8;
const PANEL_GAP = 8;
const PANEL_WIDTH = 320;
const CONTROL_STEP = 16;

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function constrain(position: Position, bounds: Bounds): Position {
  return {
    x: clamp(position.x, EDGE, bounds.width - bounds.controlsWidth - EDGE),
    y: clamp(position.y, EDGE, bounds.height - bounds.controlsHeight - EDGE),
  };
}

export function ExpandedChartTradeControls({
  symbol, price, mode, onModeChange, selectedOption, orders,
}: {
  symbol: string;
  price: number;
  mode?: MarketMode;
  onModeChange?: (mode: MarketMode) => void;
  selectedOption?: OptionChainEntry | null;
  orders: ReturnType<typeof useOrders>;
}) {
  const [openSide, setOpenSide] = useState<Side | null>(null);
  const [dragging, setDragging] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);

  useLayoutEffect(() => {
    const area = areaRef.current;
    const controls = controlsRef.current;
    if (!area || !controls) return;
    const measure = () => {
      const next = {
        width: area.clientWidth, height: area.clientHeight,
        controlsWidth: controls.offsetWidth, controlsHeight: controls.offsetHeight,
      };
      if (next.width > 0 && next.height > 0 && next.controlsWidth > 0) setBounds(next);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(area);
      observer.observe(controls);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // The pair starts at its previous top-right offset every time Maximize opens.
  // Base positioning on live dimensions so resize can't strand the grip offscreen.
  const current = bounds ? constrain(position ?? {
    x: bounds.width - bounds.controlsWidth - (bounds.width >= 640 ? 80 : EDGE), y: 56,
  }, bounds) : null;

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!current || dragRef.current || !event.isPrimary || event.button !== 0) return;
    dragRef.current = {
      ...current, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
    };
    setDragging(true);
  };

  useLayoutEffect(() => {
    if (!dragging || !bounds) return;
    const move = (event: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      setPosition(constrain({
        x: drag.x + event.clientX - drag.startX,
        y: drag.y + event.clientY - drag.startY,
      }, bounds));
    };
    const stop = () => {
      dragRef.current = null;
      setDragging(false);
    };
    const end = (event: globalThis.PointerEvent) => {
      if (dragRef.current?.pointerId === event.pointerId) stop();
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      window.removeEventListener("blur", stop);
    };
  }, [bounds, dragging]);

  const handleMoveKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Home") {
      event.preventDefault();
      setPosition(null);
      return;
    }
    const factors: Record<string, Position> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    };
    const direction = factors[event.key];
    if (!direction || !bounds || !current) return;
    event.preventDefault();
    setPosition(constrain({
      x: current.x + direction.x * CONTROL_STEP,
      y: current.y + direction.y * CONTROL_STEP,
    }, bounds));
  };

  // Keep the card next to the controls while clamping its full width; flip it
  // above the grips near the bottom and scroll internally instead of clipping.
  const panelLayout = (() => {
    if (!bounds || !current) return undefined;
    const below = bounds.height - current.y - bounds.controlsHeight - PANEL_GAP - EDGE;
    const above = current.y - PANEL_GAP - EDGE;
    const useAbove = below < Math.min(360, bounds.height * 0.7) && above > below;
    const width = Math.min(PANEL_WIDTH, Math.max(0, bounds.width - EDGE * 2));
    return {
      width,
      left: clamp(current.x + bounds.controlsWidth - width, EDGE, bounds.width - width - EDGE),
      ...(useAbove
        ? { bottom: bounds.height - current.y + PANEL_GAP }
        : { top: current.y + bounds.controlsHeight + PANEL_GAP }),
      maxHeight: `min(70vh, ${Math.max(0, useAbove ? above : below)}px)`,
    };
  })();

  return (
    <div ref={areaRef} className="pointer-events-none absolute inset-0 z-10">
      {/* The chart's iframe is a separate event tree. Shield it only
          during a drag so the outer window receives pointer movement. */}
      {dragging && <div aria-hidden="true" className="pointer-events-auto fixed inset-0 z-[5] cursor-grabbing" />}
      <div
        ref={controlsRef}
        className="pointer-events-auto absolute z-10 flex w-max items-center gap-2"
        style={current ? { left: current.x, top: current.y } : { right: 80, top: 56 }}
      >
        <Button
          type="button" variant="outline" size="icon"
          aria-label="Move Buy and Sell buttons"
          title="Drag to move Buy and Sell; arrow keys move, Home resets"
          className="h-11 w-7 shrink-0 cursor-grab touch-none select-none bg-background/90 active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onKeyDown={handleMoveKey}
        >
          <GripVertical className="h-4 w-4" />
        </Button>
        <Button
          type="button" aria-pressed={openSide === "buy"}
          onClick={() => setOpenSide(side => side === "buy" ? null : "buy")}
          className="bg-gradient-buy text-buy-foreground hover:shadow-glow-buy h-11 px-6 font-bold shadow-lg"
        >
          Buy
        </Button>
        <Button
          type="button" aria-pressed={openSide === "sell"}
          onClick={() => setOpenSide(side => side === "sell" ? null : "sell")}
          variant="destructive" className="h-11 px-6 font-bold shadow-lg"
        >
          Sell
        </Button>
      </div>
      {openSide && (
        <div
          className="pointer-events-auto absolute glass-strong rounded-xl border border-border/50 shadow-xl overflow-y-auto"
          style={panelLayout ?? { top: 108, right: 80, width: 320, maxHeight: "70vh" }}
        >
          <div className="flex items-center justify-between px-3 py-2 border-b border-border/40">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Place Order</span>
            <button type="button" aria-label="Close order panel" onClick={() => setOpenSide(null)} className="text-muted-foreground hover:text-foreground">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <TradePanel
            symbol={symbol} price={price} selectedOption={selectedOption}
            mode={mode} onModeChange={onModeChange} orders={orders}
            side={openSide} onSideChange={setOpenSide}
          />
        </div>
      )}
    </div>
  );
}
