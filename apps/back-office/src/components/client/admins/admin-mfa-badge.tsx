"use client";

import { Badge } from "@performa-ai/ui/components/badge";
import { cn } from "@performa-ai/ui/lib/utils";
import { ADMIN_PILL_CLASS } from "@/lib/admins/admin-pill-class";
import type { AdminListEntry } from "@/lib/admins/admin-list-entry";

/** An admin's MFA as a pill (RNX-380, D570): green when enrolled, amber when not, as the canvas draws them. */
export function AdminMfaBadge({ mfa }: { readonly mfa: AdminListEntry["mfa"] }) {
  const isEnrolled = mfa === "enrolled";
  return <Badge className={cn(ADMIN_PILL_CLASS, isEnrolled ? "bg-rx-green-tint text-rx-green" : "bg-rx-amber-tint text-rx-amber-text")}>{isEnrolled ? "enrolled" : "not enrolled"}</Badge>;
}
