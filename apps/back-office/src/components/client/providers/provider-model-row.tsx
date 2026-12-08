"use client";

import { ListOrdered, Pencil } from "lucide-react";
import { IconActionButton } from "@performa-ai/ui/components/icon-action-button";
import { formatPerMillion } from "@/lib/providers/format-per-million";
import type { ProviderModel } from "@/lib/providers/provider-model";

type ProviderModelRowProps = {
  readonly model: ProviderModel;
  /** The fallback models' names, in order. */
  readonly fallbackNames: readonly string[];
  readonly canWrite: boolean;
  readonly isEditing: boolean;
  readonly isOrdering: boolean;
  readonly onEdit: () => void;
  readonly onOrderFallbacks: () => void;
};

/** One model of the provider: tier, prices in USD per million tokens, active flag and fallback order; with models:write its icon-only actions (D406). */
export function ProviderModelRow({ model, fallbackNames, canWrite, isEditing, isOrdering, onEdit, onOrderFallbacks }: ProviderModelRowProps) {
  return (
    <tr className="border-t border-rx-line align-top">
      <td className="px-3 py-2">
        <span className="flex flex-col">
          <span className="font-medium">{model.modelName}</span>
          <span className="font-mono text-xs text-rx-muted">{model.slug}</span>
        </span>
      </td>
      <td className="px-3 py-2">{model.tier}</td>
      <td className="px-3 py-2 font-mono">{formatPerMillion(model.inputPrice)}</td>
      <td className="px-3 py-2 font-mono">{model.cachedInputPrice === null ? "–" : formatPerMillion(model.cachedInputPrice)}</td>
      <td className="px-3 py-2 font-mono">{formatPerMillion(model.outputPrice)}</td>
      <td className="px-3 py-2">{model.active ? "on" : "off"}</td>
      <td className="px-3 py-2">{fallbackNames.length === 0 ? <span className="text-rx-muted">none</span> : fallbackNames.join(" → ")}</td>
      <td className="px-3 py-2">
        {canWrite && (
          <div className="flex gap-2">
            <IconActionButton title="Edit" label={`Edit ${model.modelName}`} icon={Pencil} isExpanded={isEditing} onClick={onEdit} />
            <IconActionButton title="Fallback order" label={`Fallback order of ${model.modelName}`} icon={ListOrdered} isExpanded={isOrdering} onClick={onOrderFallbacks} />
          </div>
        )}
      </td>
    </tr>
  );
}
