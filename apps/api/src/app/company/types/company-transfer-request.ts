/** RNX-56: the signed-in owner or second admin hands the company to this member. */
export type CompanyTransferRequest = {
  readonly actorUserId: string;
  readonly toUserId: string;
};
