"use client";

import { useState, type FormEvent } from "react";
import { MAX_REASON_LENGTH } from "@/lib/admins/max-reason-length";
import type { KeyRotationInput } from "@/lib/providers/key-rotation-input";
import type { Provider } from "@/lib/providers/provider";
import { REASON_REQUIRED_MESSAGE } from "@/lib/providers/reason-required-message";
import { LabeledInput } from "../form/labeled-input";
import { FormButtons } from "./form-buttons";

type RotateKeyFormProps = {
  readonly provider: Provider;
  /** Saves the rotation; answers the API's refusal text, or null when it was saved. */
  readonly onSave: (input: KeyRotationInput, reason: string) => Promise<string | null>;
  readonly onClose: () => void;
};

/**
 * Rotates a provider's key (RX-177): the current key shows only its last 4 characters, the new one is sent once and
 * never shown. A changed base URL is sent with it (D197: a new base URL needs the key again). The provider becomes
 * inactive and untested, so it is tested and activated again.
 */
export function RotateKeyForm({ provider, onSave, onClose }: RotateKeyFormProps) {
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reason.trim() === "") return setError(REASON_REQUIRED_MESSAGE);
    setIsSubmitting(true);
    const isNewUrl = baseUrl.trim() !== provider.baseUrl;
    const message = await onSave(isNewUrl ? { apiKey, baseUrl: baseUrl.trim() } : { apiKey }, reason.trim());
    setIsSubmitting(false);
    if (message === null) return onClose();
    setError(message);
  };
  return (
    <form role="dialog" aria-label={`Rotate the key of ${provider.name}`} onSubmit={submit} className="flex max-w-md flex-col gap-3 rounded-rx border border-rx-line p-4">
      <p className="text-sm">Current key: <span className="font-mono">••••{provider.apiKeyHint}</span>. The new key is stored encrypted and never shown again. The provider becomes inactive until it is tested and activated.</p>
      <LabeledInput label="New API key" name="apiKey" type="password" isRequired value={apiKey} onChange={setApiKey} />
      <LabeledInput label="Base URL" name="baseUrl" isRequired value={baseUrl} onChange={setBaseUrl} />
      <LabeledInput label="Reason (required, audited)" name="reason" isRequired maxLength={MAX_REASON_LENGTH} value={reason} onChange={setReason} />
      {error && <p role="alert" className="text-sm text-rx-red-bar">{error}</p>}
      <FormButtons submitLabel="Rotate key" isSubmitting={isSubmitting} onCancel={onClose} />
    </form>
  );
}
