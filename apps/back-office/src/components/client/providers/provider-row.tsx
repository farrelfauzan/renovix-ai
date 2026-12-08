"use client";

import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { IconActionButton } from "@performa-ai/ui/components/icon-action-button";
import type { Provider } from "@/lib/providers/provider";
import { PROVIDER_TYPE_LABELS } from "@/lib/providers/provider-type-labels";
import { ProviderStatusPill } from "./provider-status-pill";
import { ProviderTestResult } from "./provider-test-result";

type ProviderRowProps = {
  readonly provider: Provider;
  readonly canWrite: boolean;
  /** Pauses an active provider, or activates an inactive one; each asks for its reason first. */
  readonly onToggleStatus: () => void;
};

/** One provider: its name (a link to its page), type, base URL with the key's last 4 characters, status, models and last test. */
export function ProviderRow({ provider, canWrite, onToggleStatus }: ProviderRowProps) {
  const isActive = provider.status === "active";
  const verb = isActive ? "Pause" : "Activate";
  return (
    <tr className="border-t border-rx-line align-top">
      <td className="px-3 py-2 font-medium">
        <Link href={`/models-and-providers/${encodeURIComponent(provider.id)}`} className="text-rx-accent hover:text-rx-accent-hover">{provider.name}</Link>
      </td>
      <td className="px-3 py-2">{PROVIDER_TYPE_LABELS[provider.type] ?? provider.type}</td>
      <td className="px-3 py-2">
        <span className="flex flex-col">
          <span className="whitespace-nowrap font-mono text-xs">{provider.baseUrl}</span>
          <span className="font-mono text-xs text-rx-muted">key ••••{provider.apiKeyHint}</span>
        </span>
      </td>
      <td className="px-3 py-2"><ProviderStatusPill status={provider.status} /></td>
      <td className="px-3 py-2 font-mono">{provider.modelCount}</td>
      <td className="px-3 py-2"><ProviderTestResult lastTestResult={provider.lastTestResult} lastTestedAt={provider.lastTestedAt} /></td>
      <td className="px-3 py-2">
        {canWrite && <IconActionButton title={verb} label={`${verb} ${provider.name}`} icon={isActive ? Pause : Play} onClick={onToggleStatus} />}
      </td>
    </tr>
  );
}
