/** RNX-56: a transfer of this company from its owner `fromUserId` to `toUserId`, performed by `actorUserId`. */
export type CompanyOwnershipChange = {
  readonly companyId: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly actorUserId: string;
};
