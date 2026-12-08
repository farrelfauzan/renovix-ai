"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@performa-ai/ui/components/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@performa-ai/ui/components/select";
import { MAX_REASON_LENGTH } from "@/lib/admins/max-reason-length";
import type { CatalogModel } from "@/lib/providers/catalog-model";
import { MAX_FALLBACK_MODELS } from "@/lib/providers/max-fallback-models";
import type { ProviderModel } from "@/lib/providers/provider-model";
import { REASON_REQUIRED_MESSAGE } from "@/lib/providers/reason-required-message";
import { LabeledInput } from "../form/labeled-input";
import { FallbackOrderItem } from "./fallback-order-item";
import { FormButtons } from "./form-buttons";

type FallbackOrderEditorProps = {
  readonly model: ProviderModel;
  /** Every model of every provider: a fallback may be on another provider. */
  readonly catalog: readonly CatalogModel[];
  /** Saves the new order; answers the API's refusal text (e.g. a fallback above the model's tier), or null when saved. */
  readonly onSave: (fallbackModelIds: readonly string[], reason: string) => Promise<string | null>;
  readonly onClose: () => void;
};

/**
 * The fallback order of one model (RNX-179, D58): the models a request moves to, in order, when the model's provider
 * fails. Add from any provider (up to 5), move up or down, remove; saved with the audited reason. The API refuses the
 * model itself and a fallback above the model's tier.
 */
export function FallbackOrderEditor({ model, catalog, onSave, onClose }: FallbackOrderEditorProps) {
  const [ids, setIds] = useState<readonly string[]>(model.fallbackModelIds);
  const [candidate, setCandidate] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const find = (id: string): CatalogModel | undefined => catalog.find((entry) => entry.id === id);
  const candidates = catalog.filter((entry) => entry.id !== model.id && !ids.includes(entry.id));
  const move = (index: number, offset: number) => {
    const next = [...ids];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setIds(next);
  };
  const add = () => {
    if (!candidate) return;
    setIds([...ids, candidate]);
    setCandidate("");
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reason.trim() === "") return setError(REASON_REQUIRED_MESSAGE);
    setIsSubmitting(true);
    const message = await onSave(ids, reason.trim());
    setIsSubmitting(false);
    if (message === null) return onClose();
    setError(message);
  };
  return (
    <form role="dialog" aria-label={`Fallback order of ${model.modelName}`} onSubmit={submit} className="flex max-w-lg flex-col gap-3 rounded-rx border border-rx-line p-4">
      <p className="text-sm">When the provider of {model.modelName} fails, a request moves to these models in order.</p>
      {ids.length === 0 && <p className="text-sm text-rx-muted">No fallback: the model is served by its own provider only.</p>}
      <ol aria-label="Fallback models" className="flex flex-col gap-1.5">
        {ids.map((id, index) => (
          <FallbackOrderItem key={id} position={index + 1} name={find(id)?.modelName ?? id} providerName={find(id)?.providerName ?? null} isFirst={index === 0} isLast={index === ids.length - 1}
            onMove={(offset) => move(index, offset)} onRemove={() => setIds(ids.filter((other) => other !== id))} />
        ))}
      </ol>
      {ids.length < MAX_FALLBACK_MODELS && candidates.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            Add a fallback
            <Select name="candidate" value={candidate} onValueChange={setCandidate}>
              <SelectTrigger className="w-full rounded-rx border-rx-line px-2 py-1 data-[size=default]:h-auto"><SelectValue placeholder="Pick a model" /></SelectTrigger>
              <SelectContent>
                {candidates.map((entry) => <SelectItem key={entry.id} value={entry.id}>{`${entry.modelName} · ${entry.providerName} · ${entry.tier}`}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>
          <Button variant="outline" type="button" onClick={add} disabled={!candidate} className="h-auto rounded-rx border border-rx-line bg-transparent px-3 py-1 text-sm font-normal">Add fallback</Button>
        </div>
      )}
      <LabeledInput label="Reason (required, audited)" name="reason" isRequired maxLength={MAX_REASON_LENGTH} value={reason} onChange={setReason} />
      {error && <p role="alert" className="text-sm text-rx-red-bar">{error}</p>}
      <FormButtons submitLabel="Save order" isSubmitting={isSubmitting} onCancel={onClose} />
    </form>
  );
}
