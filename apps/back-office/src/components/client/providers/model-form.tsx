"use client";

import { useState, type FormEvent } from "react";
import { Checkbox } from "@performa-ai/ui/components/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@performa-ai/ui/components/select";
import { MAX_REASON_LENGTH } from "@/lib/admins/max-reason-length";
import type { ModelChanges } from "@/lib/providers/model-changes";
import { MODEL_TIERS } from "@/lib/providers/model-tiers";
import { NOTHING_TO_SAVE_MESSAGE } from "@/lib/providers/nothing-to-save-message";
import { pickChangedModelFields } from "@/lib/providers/pick-changed-model-fields";
import type { ProviderModel } from "@/lib/providers/provider-model";
import { REASON_REQUIRED_MESSAGE } from "@/lib/providers/reason-required-message";
import { LabeledInput } from "../form/labeled-input";
import { FormButtons } from "./form-buttons";

type ModelFormProps = {
  readonly model: ProviderModel;
  /** Saves the changes; answers the API's refusal text, or null when they were saved. */
  readonly onSave: (changes: ModelChanges, reason: string) => Promise<string | null>;
  readonly onClose: () => void;
};

/**
 * Changes a model's tier, input and output prices (USD per token, as the API stores them) and active flag, with the audited
 * reason. Only the fields changed since the form opened are sent; with none changed it says so and sends nothing.
 */
export function ModelForm({ model, onSave, onClose }: ModelFormProps) {
  const [tier, setTier] = useState(model.tier);
  const [inputPrice, setInputPrice] = useState(model.inputPrice);
  const [outputPrice, setOutputPrice] = useState(model.outputPrice);
  const [active, setActive] = useState(model.active);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changes = pickChangedModelFields(model, { tier, inputPrice: inputPrice.trim(), outputPrice: outputPrice.trim(), active });
    if (Object.keys(changes).length === 0) return setError(NOTHING_TO_SAVE_MESSAGE);
    if (reason.trim() === "") return setError(REASON_REQUIRED_MESSAGE);
    setIsSubmitting(true);
    const message = await onSave(changes, reason.trim());
    setIsSubmitting(false);
    if (message === null) return onClose();
    setError(message);
  };
  return (
    <form role="dialog" aria-label={`Edit ${model.modelName}`} onSubmit={submit} className="flex max-w-md flex-col gap-3 rounded-rx border border-rx-line p-4">
      <p className="text-sm">Edit <span className="font-mono">{model.slug}</span>. Prices are in USD per token.</p>
      <label className="flex flex-col gap-1 text-sm">
        Tier
        <Select name="tier" value={tier} onValueChange={setTier}>
          <SelectTrigger className="w-full rounded-rx border-rx-line px-2 py-1 data-[size=default]:h-auto"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MODEL_TIERS.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <LabeledInput label="Input price (USD per token)" name="inputPrice" isRequired value={inputPrice} onChange={setInputPrice} />
      <LabeledInput label="Output price (USD per token)" name="outputPrice" isRequired value={outputPrice} onChange={setOutputPrice} />
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={active} onCheckedChange={(checked) => setActive(checked === true)} /> Active</label>
      <LabeledInput label="Reason (required, audited)" name="reason" isRequired maxLength={MAX_REASON_LENGTH} value={reason} onChange={setReason} />
      {error && <p role="alert" className="text-sm text-rx-red-bar">{error}</p>}
      <FormButtons submitLabel="Save model" isSubmitting={isSubmitting} onCancel={onClose} />
    </form>
  );
}
