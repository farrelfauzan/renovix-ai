"use client";

import type { ReactNode } from "react";
import { defaultAdminsApi } from "@/lib/admins/default-admins-api";
import type { ReauthCredentials } from "@/lib/admins/reauth-credentials";
import { defaultProvidersApi } from "@/lib/providers/default-providers-api";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import { defaultSessionApi } from "@/lib/session/default-session-api";
import type { SessionApi } from "@/lib/session/session-api";
import { useAdminProfile } from "@/lib/session/use-admin-profile";
import { SectionMessage } from "../usage/section-message";
import { PriceDiffSection } from "./price-diff-section";
import { ProvidersSection } from "./providers-section";

type ModelsAndProvidersScreenProps = {
  /** The page heading, shown in the header row. */
  readonly heading: ReactNode;
  /** Replaced in tests only. */
  readonly api?: ProvidersApi;
  readonly sessionApi?: SessionApi;
  readonly reauth?: (credentials: ReauthCredentials) => Promise<void>;
};

/**
 * /models-and-providers (RNX-433, PRD 09 F7): the providers (providers:read) and the pending price changes (models:read),
 * each with its writes for a role holding providers:write or models:write. Visibility only: the API's AccessGuard
 * enforces every permission and asks for the re-authentication.
 */
export function ModelsAndProvidersScreen({ heading, api = defaultProvidersApi, sessionApi = defaultSessionApi, reauth = defaultAdminsApi.reauth }: ModelsAndProvidersScreenProps) {
  const profile = useAdminProfile(sessionApi);
  const has = (permission: string): boolean => profile?.permissions.includes(permission) ?? false;
  const header = <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rx-line pb-3">{heading}</header>;
  if (!profile || !has("providers:read")) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <SectionMessage text={profile ? "Your role has no access to providers." : "Loading…"} />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {header}
      <ProvidersSection api={api} reauth={reauth} canWrite={has("providers:write")} />
      {has("models:read") && <PriceDiffSection api={api} reauth={reauth} canWrite={has("models:write")} />}
    </div>
  );
}
