"use client";

import type { PriceDiff } from "@/lib/providers/price-diff";
import { PriceChange } from "./price-change";

/** One pending price diff: the model, its input and output price change, and the alert it raised (RNX-185). */
export function PriceDiffRow({ diff }: { readonly diff: PriceDiff }) {
  return (
    <tr className="border-t border-rx-line align-top">
      <td className="px-3 py-2">
        <span className="flex flex-col">
          <span className="font-medium">{diff.modelName}</span>
          <span className="font-mono text-xs text-rx-muted">{diff.slug}</span>
        </span>
      </td>
      <td className="px-3 py-2"><PriceChange oldPrice={diff.oldInputPrice} newPrice={diff.newInputPrice} /></td>
      <td className="px-3 py-2"><PriceChange oldPrice={diff.oldOutputPrice} newPrice={diff.newOutputPrice} /></td>
      <td className="px-3 py-2">
        {diff.flagged ? (
          <span className="flex flex-col gap-0.5">
            <span className="w-fit whitespace-nowrap rounded-rx-pill bg-rx-amber-tint px-2 py-0.5 font-mono text-[11px] tracking-[0.05em] text-rx-amber-text uppercase">alert</span>
            {diff.flagReasons.map((reason) => <span key={reason} className="text-xs text-rx-amber-text">{reason}</span>)}
          </span>
        ) : (
          <span className="text-rx-muted">–</span>
        )}
      </td>
    </tr>
  );
}
