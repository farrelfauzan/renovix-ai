"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReasonRequest } from "@/lib/admins/reason-request";
import type { ReauthCredentials } from "@/lib/admins/reauth-credentials";
import { useReauthGate } from "@/lib/admins/use-reauth-gate";
import type { NewProviderInput } from "@/lib/providers/new-provider-input";
import type { Provider } from "@/lib/providers/provider";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import type { SectionNotice } from "@/lib/providers/section-notice";
import { describeFailure } from "@/lib/sign-in/describe-failure";
import { ReasonDialog } from "../admins/reason-dialog";
import { ReauthPrompt } from "../admins/reauth-prompt";
import { SectionMessage } from "../usage/section-message";
import { AddProviderForm } from "./add-provider-form";
import { ProvidersTable } from "./providers-table";
import { SectionActionButton } from "./section-action-button";

type ProvidersSectionProps = {
  readonly api: ProvidersApi;
  readonly reauth: (credentials: ReauthCredentials) => Promise<void>;
  /** providers:write: Add provider, Activate and Pause (visibility only: the API enforces it). */
  readonly canWrite: boolean;
};

/**
 * The providers (RX-177, RNX-433): name, type, base URL with the key's last 4 characters, status, model count and last
 * test. With providers:write, Add provider and each row's Activate or Pause, each with its required reason; the API
 * asks for a re-authentication (password and authenticator code), then the write is sent again once. A refusal shows
 * the API's message and the list is reloaded only after a write the API accepted.
 */
export function ProvidersSection({ api, reauth, canWrite }: ProvidersSectionProps) {
  const [providers, setProviders] = useState<readonly Provider[] | null>(null);
  const [notice, setNotice] = useState<SectionNotice | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const { perform, prompt } = useReauthGate(reauth);
  const load = useCallback(async () => {
    try {
      setProviders(await api.listProviders());
    } catch (err) {
      setNotice({ text: describeFailure(err), isError: true });
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);
  const run = async (write: () => Promise<void>, actionLabel: string): Promise<string | null> => {
    setNotice(null);
    const outcome = await perform(write, actionLabel);
    if (!outcome.ok) return outcome.message;
    await load();
    return null;
  };
  const add = (input: NewProviderInput, reason: string) => run(() => api.createProvider(input, reason), `add the provider ${input.name}`);
  const toggleStatus = (provider: Provider) => {
    const isPause = provider.status === "active";
    const verb = isPause ? "Pause" : "Activate";
    const write = (reason: string) => (isPause ? api.pauseProvider(provider.id, reason) : api.activateProvider(provider.id, reason));
    const confirm = async (reason: string) => {
      const message = await run(() => write(reason), `${verb.toLowerCase()} ${provider.name}`);
      if (message !== null) setNotice({ text: message, isError: true });
    };
    setRequest({ title: `${verb} ${provider.name}`, isDestructive: isPause, confirm: (reason) => void confirm(reason) });
  };
  return (
    <section aria-label="Providers" className="flex flex-col gap-3 rounded-rx border border-rx-line p-[18px] narrow:p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Providers</h2>
        {canWrite && !isAdding && <SectionActionButton label="Add provider" isPrimary onClick={() => setIsAdding(true)} />}
      </div>
      {prompt && <ReauthPrompt prompt={prompt} />}
      {isAdding && <AddProviderForm onSave={add} onClose={() => setIsAdding(false)} />}
      {notice && <SectionMessage text={notice.text} isError={notice.isError} />}
      {providers && <ProvidersTable providers={providers} canWrite={canWrite} onToggleStatus={toggleStatus} />}
      <p className="text-xs text-rx-muted">Keys are encrypted at rest and shown only by their last 4 characters. A test sends one minimal request. Pausing a provider takes it out of service until it is activated again; every change is audited.</p>
      {request && <ReasonDialog request={request} onClose={() => setRequest(null)} />}
    </section>
  );
}
