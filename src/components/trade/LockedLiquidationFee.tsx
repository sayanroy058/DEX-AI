import { useId, useState } from "react";

export function LockedLiquidationFee({ amount, previewOnly = false }: { amount: string; previewOnly?: boolean }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hovered || focused || pinned);
  return (
    <div className="flex justify-between items-center gap-3">
      <span className="relative text-muted-foreground text-xs">
        Estimated Liquidation Fee{" "}
        <button type="button" aria-label="Locked" aria-expanded={open}
          aria-describedby={open ? id : undefined}
          className="inline-flex min-h-6 items-center rounded px-0.5 underline decoration-dotted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          onPointerEnter={e => {
            if (e.pointerType === "mouse" || e.pointerType === "pen") {
              setHovered(true);
              setDismissed(false);
            }
          }}
          onPointerLeave={() => setHovered(false)}
          onFocus={() => { setFocused(true); setDismissed(false); }}
          onBlur={() => { setFocused(false); setPinned(false); }}
          onClick={() => { setPinned(!pinned); setDismissed(pinned); }}
          onKeyDown={e => {
            if (e.key === "Escape" && open) {
              e.stopPropagation();
              setPinned(false);
              setDismissed(true);
            }
          }}
        >(Locked)</button>
        {open && <span id={id} role="tooltip"
          className="absolute bottom-full left-0 z-30 mb-1 block max-w-[min(15rem,70vw)] w-max whitespace-normal rounded-md border bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-md">
          {previewOnly ? "This is the estimated hold only; no funds are locked in the lab preview. On an active policy, the hold for the closed quantity is automatically released if it closes without liquidation or bankruptcy." : "This amount is held, not charged. The hold for the closed quantity is automatically released if it closes without liquidation or bankruptcy."}
        </span>}
      </span>
      <span className="font-mono text-xs font-medium text-right">{amount}</span>
    </div>
  );
}
