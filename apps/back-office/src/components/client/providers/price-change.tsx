"use client";

import { formatPerMillion } from "@/lib/providers/format-per-million";

/** An old and a new per-token price as USD per million tokens, the new one emphasised when it differs. */
export function PriceChange({ oldPrice, newPrice }: { readonly oldPrice: string; readonly newPrice: string }) {
  if (oldPrice === newPrice) return <span className="font-mono text-rx-muted">{formatPerMillion(oldPrice)}</span>;
  return (
    <span className="whitespace-nowrap font-mono">
      {formatPerMillion(oldPrice)} <span aria-hidden>→</span><span className="sr-only">to</span> <strong className="font-semibold">{formatPerMillion(newPrice)}</strong>
    </span>
  );
}
