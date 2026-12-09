/** RNX-56: this user made an active member with this role of each of these workspaces (a transfer's member rows). */
export type ActiveMemberUpsert = {
  readonly workspaceIds: readonly string[];
  readonly userId: string;
  readonly role: "owner" | "member";
};
