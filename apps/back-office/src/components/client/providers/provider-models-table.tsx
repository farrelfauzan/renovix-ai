"use client";

import type { CatalogModel } from "@/lib/providers/catalog-model";
import type { OpenModelForm } from "@/lib/providers/open-model-form";
import type { ProviderModel } from "@/lib/providers/provider-model";
import { ProviderModelRow } from "./provider-model-row";

type ProviderModelsTableProps = {
  readonly models: readonly ProviderModel[];
  readonly catalog: readonly CatalogModel[];
  readonly canWrite: boolean;
  readonly openForm: OpenModelForm | null;
  readonly onEdit: (model: ProviderModel) => void;
  readonly onOrderFallbacks: (model: ProviderModel) => void;
};

/** The provider's models, active or not; a wide table scrolls inside its box on a phone. */
export function ProviderModelsTable({ models, catalog, canWrite, openForm, onEdit, onOrderFallbacks }: ProviderModelsTableProps) {
  if (models.length === 0) return <p className="text-sm text-rx-muted">This provider has no model yet.</p>;
  const nameOf = (id: string): string => catalog.find((entry) => entry.id === id)?.modelName ?? id;
  return (
    <div className="relative overflow-x-auto rounded-rx border border-rx-line">
      <table className="w-full min-w-[56rem] text-left text-sm">
        <thead className="bg-rx-surface text-rx-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Model</th>
            <th className="px-3 py-2 font-medium">Tier</th>
            <th className="px-3 py-2 font-medium">In $/1M</th>
            <th className="px-3 py-2 font-medium">Cached</th>
            <th className="px-3 py-2 font-medium">Out</th>
            <th className="px-3 py-2 font-medium">Active</th>
            <th className="px-3 py-2 font-medium">Fallbacks</th>
            <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {models.map((model) => (
            <ProviderModelRow key={model.id} model={model} fallbackNames={model.fallbackModelIds.map(nameOf)} canWrite={canWrite}
              isEditing={openForm?.mode === "edit" && openForm.modelId === model.id} isOrdering={openForm?.mode === "fallbacks" && openForm.modelId === model.id}
              onEdit={() => onEdit(model)} onOrderFallbacks={() => onOrderFallbacks(model)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
