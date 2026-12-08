"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { defaultAdminsApi } from "@/lib/admins/default-admins-api";
import type { ReauthCredentials } from "@/lib/admins/reauth-credentials";
import { useReauthGate } from "@/lib/admins/use-reauth-gate";
import type { CatalogModel } from "@/lib/providers/catalog-model";
import { defaultProvidersApi } from "@/lib/providers/default-providers-api";
import { loadModelCatalog } from "@/lib/providers/load-model-catalog";
import type { Provider } from "@/lib/providers/provider";
import type { ProviderModel } from "@/lib/providers/provider-model";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import type { RunWrite } from "@/lib/providers/run-write";
import { defaultSessionApi } from "@/lib/session/default-session-api";
import type { SessionApi } from "@/lib/session/session-api";
import { useAdminProfile } from "@/lib/session/use-admin-profile";
import { describeFailure } from "@/lib/sign-in/describe-failure";
import { ReauthPrompt } from "../admins/reauth-prompt";
import { SectionMessage } from "../usage/section-message";
import { ProviderDetailActions } from "./provider-detail-actions";
import { ProviderModelsSection } from "./provider-models-section";
import { ProviderSummary } from "./provider-summary";

type ProviderDetailScreenProps = {
  readonly providerId: string;
  /** Replaced in tests only. */
  readonly api?: ProvidersApi;
  readonly sessionApi?: SessionApi;
  readonly reauth?: (credentials: ReauthCredentials) => Promise<void>;
};

/**
 * One provider's page (RNX-433): its facts and last test (providers:read), its writes (providers:write), and its models
 * with their fallback order (models:read, models:write). Every write goes through one re-authentication gate, whose
 * prompt shows here, and the page is read again after a write the API accepted. Visibility only: the API enforces
 * every permission.
 */
export function ProviderDetailScreen({ providerId, api = defaultProvidersApi, sessionApi = defaultSessionApi, reauth = defaultAdminsApi.reauth }: ProviderDetailScreenProps) {
  const profile = useAdminProfile(sessionApi);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [models, setModels] = useState<readonly ProviderModel[]>([]);
  const [catalog, setCatalog] = useState<readonly CatalogModel[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { perform, prompt } = useReauthGate(reauth);
  const has = (permission: string): boolean => profile?.permissions.includes(permission) ?? false;
  const canReadProviders = has("providers:read");
  const canReadModels = has("models:read");
  const load = useCallback(async () => {
    try {
      setProvider(await api.getProvider(providerId));
      if (canReadModels) {
        const [list, all] = await Promise.all([api.listModels(providerId), loadModelCatalog(api)]);
        setModels(list);
        setCatalog(all);
      }
      setLoadError(null);
    } catch (err) {
      setLoadError(describeFailure(err));
    }
  }, [api, providerId, canReadModels]);
  useEffect(() => {
    if (canReadProviders) load();
  }, [canReadProviders, load]);
  const run: RunWrite = async (write, actionLabel) => {
    const outcome = await perform(write, actionLabel);
    if (outcome.ok) await load();
    return outcome;
  };
  const defaultSlug = (models.find((model) => model.active) ?? models[0])?.slug ?? "";
  const back = (
    <Link href="/models-and-providers" className="flex w-fit items-center gap-1.5 text-sm text-rx-accent hover:text-rx-accent-hover">
      <ArrowLeft aria-hidden className="size-4" /> All providers
    </Link>
  );
  if (!profile || !canReadProviders) return <div className="flex flex-col gap-4">{back}<SectionMessage text={profile ? "Your role has no access to providers." : "Loading…"} /></div>;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {back}
      {loadError && <SectionMessage text={loadError} isError />}
      {provider && (
        <section aria-label={`Provider ${provider.name}`} className="flex flex-col gap-4 rounded-rx border border-rx-line p-[18px] narrow:p-3.5">
          <h2 className="break-words text-[15px] font-semibold">{provider.name}</h2>
          <ProviderSummary provider={provider} />
          {prompt && <ReauthPrompt prompt={prompt} />}
          {has("providers:write") && <ProviderDetailActions provider={provider} defaultSlug={defaultSlug} api={api} run={run} />}
        </section>
      )}
      {provider && canReadModels && <ProviderModelsSection providerId={provider.id} models={models} catalog={catalog} api={api} run={run} canWrite={has("models:write")} />}
    </div>
  );
}
