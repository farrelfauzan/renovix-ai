/** RNX-338, RNX-352: the times one claim of email jobs runs with (EmailJobRepository.claimDueJobs). */
export interface EmailJobClaimWindow {
  /** How many jobs the claim takes at most. */
  readonly limit: number;
  /** The claim's time: a pending job due at or before it is taken, and a "sending" job whose lease ended before it. */
  readonly now: Date;
  /** The end of the lease each claimed job gets. */
  readonly claimedUntil: Date;
  /** A "sending" job without a lease (claimed before RNX-352) last updated before this time is taken again. */
  readonly unleasedClaimExpiredBefore: Date;
}
