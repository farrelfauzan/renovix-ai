"use client";

import { useState } from "react";
import type { AdminListEntry } from "@/lib/admins/admin-list-entry";
import type { AdminsApi } from "@/lib/admins/admins-api";
import type { ReasonRequest } from "@/lib/admins/reason-request";
import { AdminActionButton } from "./admin-action-button";
import { ReasonDialog } from "./reason-dialog";

type AdminDetailActionsProps = {
  readonly entry: AdminListEntry;
  readonly api: AdminsApi;
  readonly onAct: (action: () => Promise<unknown>, actionLabel: string) => void;
  readonly onResend: (id: string, reason: string, actionLabel: string) => void;
};

/**
 * The account actions of an admin's detail (`admins:write`), by status: an invitation has Resend and Revoke only.
 * Each asks for its reason in the reason dialog first (RNX-370); nothing is sent until it is confirmed. The dialog's
 * title also names the write in the re-authentication prompt. Suspend is the danger style, its trigger and its Confirm
 * (RNX-380, D570).
 */
export function AdminDetailActions({ entry, api, onAct, onResend }: AdminDetailActionsProps) {
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const ask = (verb: string, write: (reason: string, actionLabel: string) => void, isDestructive = false) => () => {
    const title = `${verb} ${entry.email}`;
    const actionLabel = title.charAt(0).toLowerCase() + title.slice(1);
    setRequest({ title, isDestructive, confirm: (reason) => write(reason, actionLabel) });
  };
  if (entry.status === "invited") {
    return (
      <div className="flex flex-wrap gap-2">
        <AdminActionButton label="Resend" onClick={ask("Resend the invitation of", (reason, actionLabel) => onResend(entry.id, reason, actionLabel))} />
        <AdminActionButton label="Revoke" onClick={ask("Revoke the invitation of", (reason, actionLabel) => onAct(() => api.revokeInvitation(entry.id, reason), actionLabel))} />
        {request && <ReasonDialog request={request} onClose={() => setRequest(null)} />}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      {entry.status === "active" && <AdminActionButton label="Suspend / remove access" isDestructive onClick={ask("Suspend", (reason, actionLabel) => onAct(() => api.suspend(entry.id, reason), actionLabel), true)} />}
      {entry.status === "suspended" && <AdminActionButton label="Reactivate" onClick={ask("Reactivate", (reason, actionLabel) => onAct(() => api.reactivate(entry.id, reason), actionLabel))} />}
      <AdminActionButton label="Reset MFA" onClick={ask("Reset the MFA of", (reason, actionLabel) => onAct(() => api.resetMfa(entry.id, reason), actionLabel))} />
      <AdminActionButton label="Force password reset" onClick={ask("Force a password reset for", (reason, actionLabel) => onAct(() => api.forcePasswordReset(entry.id, reason), actionLabel))} />
      {request && <ReasonDialog request={request} onClose={() => setRequest(null)} />}
    </div>
  );
}
