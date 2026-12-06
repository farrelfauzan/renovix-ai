import { Injectable } from "@nestjs/common";
import { EMAIL_JOB_CLAIM_LEASE_MS } from "../config/email-job-claim-lease-ms";
import { EMAIL_JOB_MAX_ATTEMPTS } from "../config/email-job-max-attempts";
import { EmailJobRepository } from "../repository/email-job.repository";
import type { EnqueueEmailJobParams } from "../types/enqueue-email-job-params";

@Injectable()
export class EmailJobService {
  constructor(private readonly emailJobs: EmailJobRepository) {}

  async enqueue(params: EnqueueEmailJobParams) {
    return this.emailJobs.createPending(params);
  }

  /**
   * Claims up to `limit` jobs, oldest first, marks them "sending" with a lease until now + EMAIL_JOB_CLAIM_LEASE_MS and
   * returns them. RNX-338: the claim is one statement that skips rows another API container is claiming (FOR UPDATE SKIP
   * LOCKED), so a job goes to exactly one container. It takes due pending jobs and, RNX-352, "sending" jobs whose lease
   * has ended (a "sending" job without a lease, claimed before RNX-352, counts as leased from its updatedAt). Taking a
   * "sending" job again counts the lost try as an attempt; a job that has then used EMAIL_JOB_MAX_ATTEMPTS is "failed"
   * with "claim lease expired", in the same statement, and is not returned.
   */
  async claimPendingJobs(limit = 10) {
    const now = new Date();
    const claimedUntil = new Date(now.getTime() + EMAIL_JOB_CLAIM_LEASE_MS);
    const unleasedClaimExpiredBefore = new Date(now.getTime() - EMAIL_JOB_CLAIM_LEASE_MS);

    const claimed = await this.emailJobs.claimDueJobs({ limit, now, claimedUntil, unleasedClaimExpiredBefore });
    const sendingIds = claimed.filter((job) => job.status === "sending").map((job) => job.id);

    if (sendingIds.length === 0) return [];

    return this.emailJobs.findByIds(sendingIds);
  }

  async markSent(jobId: string, providerMessageId?: string) {
    await this.emailJobs.markSent(jobId, providerMessageId);
  }

  async markFailed(jobId: string, error: string, retryable: boolean) {
    const job = await this.emailJobs.findByIdOrThrow(jobId);

    const attempts = job.attempts + 1;

    if (retryable && attempts < EMAIL_JOB_MAX_ATTEMPTS) {
      // Exponential backoff: 30s, 120s, 480s
      const delayMs = 30000 * Math.pow(4, attempts - 1);
      const nextAttemptAt = new Date(Date.now() + delayMs);

      await this.emailJobs.markForRetry(jobId, { attempts, lastError: error }, nextAttemptAt);
    } else {
      await this.emailJobs.markFailed(jobId, { attempts, lastError: error });
    }
  }
}
