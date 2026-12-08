"use client";

import { useState, type FormEvent } from "react";
import { LabeledInput } from "../form/labeled-input";
import { FormButtons } from "./form-buttons";

type TestProviderFormProps = {
  readonly providerName: string;
  /** The provider's first active model, when there is one: the test sends one minimal request with it. */
  readonly defaultSlug: string;
  readonly onRun: (slug: string) => Promise<void>;
  readonly onClose: () => void;
};

/**
 * Tests a provider (RX-177): one minimal request with a model slug of the provider, and the result is stored. The API
 * takes no reason for a test (it changes no setting) and needs no re-authentication.
 */
export function TestProviderForm({ providerName, defaultSlug, onRun, onClose }: TestProviderFormProps) {
  const [slug, setSlug] = useState(defaultSlug);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setIsSubmitting(true);
    await onRun(slug.trim());
    setIsSubmitting(false);
  };
  return (
    <form role="dialog" aria-label={`Test ${providerName}`} onSubmit={submit} className="flex max-w-md flex-col gap-3 rounded-rx border border-rx-line p-4">
      <p className="text-sm">Sends one minimal request to the provider with this model and stores the result.</p>
      <LabeledInput label="Model slug" name="slug" isRequired value={slug} onChange={setSlug} />
      <FormButtons submitLabel="Run test" isSubmitting={isSubmitting} onCancel={onClose} />
    </form>
  );
}
