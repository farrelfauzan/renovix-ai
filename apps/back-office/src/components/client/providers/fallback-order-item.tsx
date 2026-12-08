"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { IconActionButton } from "@performa-ai/ui/components/icon-action-button";

type FallbackOrderItemProps = {
  /** 1-based place in the order. */
  readonly position: number;
  readonly name: string;
  readonly providerName: string | null;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onMove: (offset: number) => void;
  readonly onRemove: () => void;
};

/** One fallback in the order editor: its place, model and provider, and the icon-only Move up, Move down and Remove (D406). */
export function FallbackOrderItem({ position, name, providerName, isFirst, isLast, onMove, onRemove }: FallbackOrderItemProps) {
  return (
    <li className="flex items-center justify-between gap-2 rounded-rx border border-rx-line px-3 py-2 text-sm">
      <span className="min-w-0">
        <span className="font-mono text-rx-muted">{position}.</span> {name}
        {providerName && <span className="text-rx-muted"> · {providerName}</span>}
      </span>
      <span className="flex gap-1.5">
        <IconActionButton title="Move up" label={`Move ${name} up`} icon={ArrowUp} isDisabled={isFirst} onClick={() => onMove(-1)} />
        <IconActionButton title="Move down" label={`Move ${name} down`} icon={ArrowDown} isDisabled={isLast} onClick={() => onMove(1)} />
        <IconActionButton title="Remove" label={`Remove ${name}`} icon={X} tone="destructive" onClick={onRemove} />
      </span>
    </li>
  );
}
