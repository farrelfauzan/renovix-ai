"use client";

import { useState, type FormEvent } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@performa-ai/ui/components/select";
import { MAX_REASON_LENGTH } from "@/lib/admins/max-reason-length";
import { MAX_PROVIDER_NAME_LENGTH } from "@/lib/providers/max-provider-name-length";
import type { NewProviderInput } from "@/lib/providers/new-provider-input";
import { PROVIDER_TYPE_LABELS } from "@/lib/providers/provider-type-labels";
import { REASON_REQUIRED_MESSAGE } from "@/lib/providers/reason-required-message";
import { LabeledInput } from "../form/labeled-input";
import { FormButtons } from "./form-buttons";

type AddProviderFormProps = {
  /** Saves the provider; answers the API's refusal text, or null when it was created. */
  readonly onSave: (input: NewProviderInput, reason: string) => Promise<string | null>;
  readonly onClose: () => void;
};

/**
 * Adds a provider (RX-177): type, name, base URL, API key and the audited reason. It is created inactive, so it is
 * tested and then activated. The key is sent once and never shown again, only its last 4 characters.
 */
export function AddProviderForm({ onSave, onClose }: AddProviderFormProps) {
  const [type, setType] = useState("openai_compatible");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reason.trim() === "") return setError(REASON_REQUIRED_MESSAGE);
    setIsSubmitting(true);
    const message = await onSave({ type, name: name.trim(), baseUrl: baseUrl.trim(), apiKey }, reason.trim());
    setIsSubmitting(false);
    if (message === null) return onClose();
    setError(message);
  };
  return (
    <form role="dialog" aria-label="Add provider" onSubmit={submit} className="flex max-w-md flex-col gap-3 rounded-rx border border-rx-line p-4">
      <p className="text-sm">The provider is created inactive: test it, then activate it. The key is stored encrypted and never shown again, only its last 4 characters.</p>
      <label className="flex flex-col gap-1 text-sm">
        Type
        <Select name="type" value={type} onValueChange={setType}>
          <SelectTrigger className="w-full rounded-rx border-rx-line px-2 py-1 data-[size=default]:h-auto"><SelectValue /></SelectTrigger>
          <SelectContent>
            {Object.entries(PROVIDER_TYPE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <LabeledInput label="Name" name="name" isRequired maxLength={MAX_PROVIDER_NAME_LENGTH} value={name} onChange={setName} />
      <LabeledInput label="Base URL" name="baseUrl" isRequired value={baseUrl} onChange={setBaseUrl} />
      <LabeledInput label="API key" name="apiKey" type="password" isRequired value={apiKey} onChange={setApiKey} />
      <LabeledInput label="Reason (required, audited)" name="reason" isRequired maxLength={MAX_REASON_LENGTH} value={reason} onChange={setReason} />
      {error && <p role="alert" className="text-sm text-rx-red-bar">{error}</p>}
      <FormButtons submitLabel="Add provider" isSubmitting={isSubmitting} onCancel={onClose} />
    </form>
  );
}
