"use client";

import { Button } from "@performa-ai/ui/components/button";
import { cn } from "@performa-ai/ui/lib/utils";
import { DANGER_BUTTON_CLASS } from "@/lib/admins/danger-button-class";

type AdminActionButtonProps = {
  readonly label: string;
  readonly onClick: () => void;
  /** A destructive action (suspend) takes the canvas danger style (RNX-380, D570). */
  readonly isDestructive?: boolean;
};

/** One account action of an admin's detail: a text button (the detail is not a table row, so D406 does not apply). */
export function AdminActionButton({ label, onClick, isDestructive = false }: AdminActionButtonProps) {
  return (
    <Button variant="outline" type="button" onClick={onClick} className={cn("h-auto rounded-rx border border-rx-line bg-transparent px-3 py-1 text-sm font-normal whitespace-normal", isDestructive && DANGER_BUTTON_CLASS)}>
      {label}
    </Button>
  );
}
