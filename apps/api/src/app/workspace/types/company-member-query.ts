/** RNX-56: this user as a member of the company workspaces of this owner (their live, non-default workspaces). */
export type CompanyMemberQuery = {
  readonly ownerUserId: string;
  readonly userId: string;
};
