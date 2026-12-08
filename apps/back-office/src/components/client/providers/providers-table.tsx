"use client";

import type { Provider } from "@/lib/providers/provider";
import { ProviderRow } from "./provider-row";

type ProvidersTableProps = {
  readonly providers: readonly Provider[];
  readonly canWrite: boolean;
  readonly onToggleStatus: (provider: Provider) => void;
};

/** The providers (RX-177), oldest first as the API lists them; a wide table scrolls inside its box on a phone. */
export function ProvidersTable({ providers, canWrite, onToggleStatus }: ProvidersTableProps) {
  if (providers.length === 0) return <p className="text-sm text-rx-muted">No provider yet.</p>;
  return (
    <div className="relative overflow-x-auto rounded-rx border border-rx-line">
      <table className="w-full min-w-[52rem] text-left text-sm">
        <thead className="bg-rx-surface text-rx-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Name</th>
            <th className="px-3 py-2 font-medium">Type</th>
            <th className="px-3 py-2 font-medium">Base URL · key</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">Models</th>
            <th className="px-3 py-2 font-medium">Last test</th>
            <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {providers.map((provider) => (
            <ProviderRow key={provider.id} provider={provider} canWrite={canWrite} onToggleStatus={() => onToggleStatus(provider)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
