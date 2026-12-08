"use client";

import { useState } from "react";
import type { CatalogModel } from "@/lib/providers/catalog-model";
import type { ModelChanges } from "@/lib/providers/model-changes";
import type { OpenModelForm } from "@/lib/providers/open-model-form";
import type { ProviderModel } from "@/lib/providers/provider-model";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import type { RunWrite } from "@/lib/providers/run-write";
import { FallbackOrderEditor } from "./fallback-order-editor";
import { ModelForm } from "./model-form";
import { ProviderModelsTable } from "./provider-models-table";

type ProviderModelsSectionProps = {
  readonly providerId: string;
  readonly models: readonly ProviderModel[];
  readonly catalog: readonly CatalogModel[];
  readonly api: ProvidersApi;
  readonly run: RunWrite;
  /** models:write: Edit and Fallback order (visibility only: the API enforces it). */
  readonly canWrite: boolean;
};

/** The provider's models (models:read) with tier, prices, active flag and fallback order; with models:write each can be edited and reordered, with its reason. */
export function ProviderModelsSection({ providerId, models, catalog, api, run, canWrite }: ProviderModelsSectionProps) {
  const [openForm, setOpenForm] = useState<OpenModelForm | null>(null);
  const openModel = models.find((model) => model.id === openForm?.modelId);
  const save = async (model: ProviderModel, changes: ModelChanges, reason: string): Promise<string | null> => {
    const outcome = await run(() => api.updateModel(providerId, model.id, changes, reason), `change ${model.modelName}`);
    return outcome.ok ? null : outcome.message;
  };
  const toggle = (mode: OpenModelForm["mode"], model: ProviderModel) =>
    setOpenForm((open) => (open?.mode === mode && open.modelId === model.id ? null : { mode, modelId: model.id }));
  return (
    <section aria-label="Models" className="flex flex-col gap-3 rounded-rx border border-rx-line p-[18px] narrow:p-3.5">
      <h2 className="text-[15px] font-semibold">Models</h2>
      {openModel && openForm?.mode === "edit" && (
        <ModelForm key={openModel.id} model={openModel} onSave={(changes, reason) => save(openModel, changes, reason)} onClose={() => setOpenForm(null)} />
      )}
      {openModel && openForm?.mode === "fallbacks" && (
        <FallbackOrderEditor key={openModel.id} model={openModel} catalog={catalog}
          onSave={(fallbackModelIds, reason) => save(openModel, { fallbackModelIds }, reason)} onClose={() => setOpenForm(null)} />
      )}
      <ProviderModelsTable models={models} catalog={catalog} canWrite={canWrite} openForm={openForm} onEdit={(model) => toggle("edit", model)} onOrderFallbacks={(model) => toggle("fallbacks", model)} />
    </section>
  );
}
