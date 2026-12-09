/** RNX-56 (D616): a company's snapshots handed from its previous owner to its new owner, by the transfer's actor. */
export type SnapshotTransferInput = {
  readonly companyId: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly actorUserId: string;
};
