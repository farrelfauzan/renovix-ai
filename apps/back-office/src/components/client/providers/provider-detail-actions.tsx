"use client";

import { useState } from "react";
import type { ReasonRequest } from "@/lib/admins/reason-request";
import type { KeyRotationInput } from "@/lib/providers/key-rotation-input";
import type { Provider } from "@/lib/providers/provider";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import type { RunWrite } from "@/lib/providers/run-write";
import type { SectionNotice } from "@/lib/providers/section-notice";
import { ReasonDialog } from "../admins/reason-dialog";
import { SectionMessage } from "../usage/section-message";
import { RotateKeyForm } from "./rotate-key-form";
import { SectionActionButton } from "./section-action-button";
import { TestProviderForm } from "./test-provider-form";

type ProviderDetailActionsProps = {
  readonly provider: Provider;
  /** The slug the test form starts with: the provider's first active model, or empty. */
  readonly defaultSlug: string;
  readonly api: ProvidersApi;
  readonly run: RunWrite;
};

/**
 * The provider page's writes (providers:write, visibility only): Test, Rotate key, and Pause or Activate. Each write but
 * the test asks for its reason; the API asks for the re-authentication. A refusal shows the API's message.
 */
export function ProviderDetailActions({ provider, defaultSlug, api, run }: ProviderDetailActionsProps) {
  const [form, setForm] = useState<"test" | "rotate" | null>(null);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const [notice, setNotice] = useState<SectionNotice | null>(null);
  const isActive = provider.status === "active";
  const verb = isActive ? "Pause" : "Activate";
  const runTest = async (slug: string) => {
    const outcome = await run(() => api.testProvider(provider.id, slug), `test ${provider.name}`);
    setForm(null);
    if (!outcome.ok) return setNotice({ text: outcome.message, isError: true });
    setNotice(outcome.value.isSuccessful ? { text: "The test passed.", isError: false } : { text: `The test failed: ${outcome.value.reason ?? "no reason given"}`, isError: true });
  };
  const rotate = async (input: KeyRotationInput, reason: string): Promise<string | null> => {
    const outcome = await run(() => api.rotateKey(provider.id, input, reason), `rotate the key of ${provider.name}`);
    return outcome.ok ? null : outcome.message;
  };
  const toggleStatus = async (reason: string) => {
    const write = () => (isActive ? api.pauseProvider(provider.id, reason) : api.activateProvider(provider.id, reason));
    const outcome = await run(write, `${verb.toLowerCase()} ${provider.name}`);
    if (!outcome.ok) setNotice({ text: outcome.message, isError: true });
  };
  const open = (next: "test" | "rotate") => {
    setNotice(null);
    setForm(next);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <SectionActionButton label="Test…" onClick={() => open("test")} />
        <SectionActionButton label="Rotate key…" onClick={() => open("rotate")} />
        <SectionActionButton label={`${verb}…`} isPrimary={!isActive} onClick={() => setRequest({ title: `${verb} ${provider.name}`, isDestructive: isActive, confirm: (reason) => void toggleStatus(reason) })} />
      </div>
      {form === "test" && <TestProviderForm providerName={provider.name} defaultSlug={defaultSlug} onRun={runTest} onClose={() => setForm(null)} />}
      {form === "rotate" && <RotateKeyForm provider={provider} onSave={rotate} onClose={() => setForm(null)} />}
      {notice && <SectionMessage text={notice.text} isError={notice.isError} />}
      {request && <ReasonDialog request={request} onClose={() => setRequest(null)} />}
    </div>
  );
}
