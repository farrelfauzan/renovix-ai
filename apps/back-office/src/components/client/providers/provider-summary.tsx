"use client";

import type { Provider } from "@/lib/providers/provider";
import { PROVIDER_TYPE_LABELS } from "@/lib/providers/provider-type-labels";
import { ProviderStatusPill } from "./provider-status-pill";
import { ProviderTestResult } from "./provider-test-result";

/** The provider page's facts: type, base URL, the key's last 4 characters only, model count and the last test. */
export function ProviderSummary({ provider }: { readonly provider: Provider }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">Status</dt>
        <dd><ProviderStatusPill status={provider.status} /></dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">Type</dt>
        <dd>{PROVIDER_TYPE_LABELS[provider.type] ?? provider.type}</dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">Base URL</dt>
        <dd className="break-all font-mono text-xs">{provider.baseUrl}</dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">API key</dt>
        <dd className="font-mono text-xs">••••{provider.apiKeyHint}</dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">Models</dt>
        <dd className="font-mono">{provider.modelCount}</dd>
      </div>
      <div className="flex flex-col gap-1">
        <dt className="text-xs text-rx-muted">Last test</dt>
        <dd><ProviderTestResult lastTestResult={provider.lastTestResult} lastTestedAt={provider.lastTestedAt} /></dd>
      </div>
    </dl>
  );
}
