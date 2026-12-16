import type { ReactNode } from "react";
import { Portal } from "@radix-ui/react-tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function ComingSoonTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      {/* The wrapper stays focusable while its button remains natively disabled. */}
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          role="group"
          aria-label={`${label} availability`}
          className="inline-flex cursor-not-allowed rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {children}
        </span>
      </TooltipTrigger>
      <Portal>
        <TooltipContent>Coming Soon</TooltipContent>
      </Portal>
    </Tooltip>
  );
}
