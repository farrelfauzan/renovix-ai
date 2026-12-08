"use client";

import type { PriceDiff } from "@/lib/providers/price-diff";
import { PriceDiffRow } from "./price-diff-row";

/** The pending price diffs, oldest first as the API lists them; prices in USD per million tokens. */
export function PriceDiffTable({ diffs }: { readonly diffs: readonly PriceDiff[] }) {
  return (
    <div className="relative overflow-x-auto rounded-rx border border-rx-line">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-rx-surface text-rx-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Model</th>
            <th className="px-3 py-2 font-medium">Input $/1M</th>
            <th className="px-3 py-2 font-medium">Output $/1M</th>
            <th className="px-3 py-2 font-medium">Alert</th>
          </tr>
        </thead>
        <tbody>
          {diffs.map((diff) => <PriceDiffRow key={diff.id} diff={diff} />)}
        </tbody>
      </table>
    </div>
  );
}
