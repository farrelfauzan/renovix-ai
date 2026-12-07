"use client";

import { Badge } from "@performa-ai/ui/components/badge";
import { cn } from "@performa-ai/ui/lib/utils";
import { ADMIN_PILL_CLASS } from "@/lib/admins/admin-pill-class";
import type { AdminListEntry } from "@/lib/admins/admin-list-entry";
import { describeAdminStatus } from "@/lib/admins/describe-admin-status";

/** The colours of each status text, from the shared tokens as the canvas draws them (RNX-380, D570). */
const TONE: Readonly<Record<string, string>> = {
  active: "bg-rx-green-tint text-rx-green",
  invited: "bg-rx-yellow-tint text-rx-yellow-text",
  "invited, expired": "bg-rx-amber-tint text-rx-amber-text",
  suspended: "bg-rx-tag-neutral text-rx-tag-neutral-text",
};

/** An admin's status as a pill: active, invited, "invited, expired" or suspended. */
export function AdminStatusBadge({ entry }: { readonly entry: AdminListEntry }) {
  const status = describeAdminStatus(entry);
  return <Badge className={cn(ADMIN_PILL_CLASS, TONE[status])}>{status}</Badge>;
}
