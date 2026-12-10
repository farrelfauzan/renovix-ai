/** RNX-465: the rows one activation wrote or linked: the company, its contract, the pool grant and the owner's purchase snapshot. */
export type EnterpriseActivation = {
  readonly companyId: string;
  readonly contractId: string;
  readonly ledgerEntryId: string;
  readonly snapshotId: string;
};
