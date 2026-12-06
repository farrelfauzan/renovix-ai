import { Injectable } from "@nestjs/common";
import type { EmailJob, Prisma } from "@generated/prisma/client.js";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { EMAIL_JOB_MAX_ATTEMPTS } from "../config/email-job-max-attempts";
import type { EmailJobAttempt } from "../types/email-job-attempt";
import type { EmailJobClaimWindow } from "../types/email-job-claim-window";
import type { EnqueueEmailJobParams } from "../types/enqueue-email-job-params";

/** The queries on `email_jobs` (RNX-142): the mail queue EmailJobService fills and EmailScheduler sends. */
@Injectable()
export class EmailJobRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Stores a pending job, due now, and returns it. */
  createPending(params: EnqueueEmailJobParams, tx?: DbTransaction): Promise<EmailJob> {
    return (tx ?? this.prisma).emailJob.create({
      data: {
        type: params.type,
        recipientEmail: params.recipientEmail,
        payload: params.payload as Prisma.InputJsonObject,
        status: "pending",
        nextAttemptAt: new Date(),
      },
    });
  }

  /**
   * RNX-338, RNX-352: in one statement, marks up to `limit` claimable jobs, oldest first, "sending" with a lease until
   * `claimedUntil` (or "failed" with "claim lease expired" when a lost try uses the last of EMAIL_JOB_MAX_ATTEMPTS),
   * skipping rows another container holds locked (FOR UPDATE SKIP LOCKED). Returns the id and new status of each.
   */
  claimDueJobs(
    { limit, now, claimedUntil, unleasedClaimExpiredBefore }: EmailJobClaimWindow,
    tx?: DbTransaction,
  ): Promise<{ id: string; status: string }[]> {
    return (tx ?? this.prisma).$queryRaw<{ id: string; status: string }[]>`
      UPDATE "email_jobs" SET
        "status" = CASE WHEN "status" = 'sending' AND "attempts" + 1 >= ${EMAIL_JOB_MAX_ATTEMPTS} THEN 'failed' ELSE 'sending' END,
        "last_error" = CASE WHEN "status" = 'sending' AND "attempts" + 1 >= ${EMAIL_JOB_MAX_ATTEMPTS} THEN 'claim lease expired' ELSE "last_error" END,
        "claimed_until" = CASE WHEN "status" = 'sending' AND "attempts" + 1 >= ${EMAIL_JOB_MAX_ATTEMPTS} THEN NULL ELSE ${claimedUntil}::timestamptz END,
        "attempts" = CASE WHEN "status" = 'sending' THEN "attempts" + 1 ELSE "attempts" END,
        "updatedAt" = ${now}
      WHERE "id" IN (
        SELECT "id" FROM "email_jobs"
        WHERE ("status" = 'pending' AND "next_attempt_at" <= ${now})
          OR ("status" = 'sending' AND ("claimed_until" < ${now} OR ("claimed_until" IS NULL AND "updatedAt" < ${unleasedClaimExpiredBefore})))
        ORDER BY "createdAt" ASC LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING "id", "status"`;
  }

  /** The jobs with these ids, oldest first. */
  findByIds(ids: readonly string[], tx?: DbTransaction): Promise<EmailJob[]> {
    return (tx ?? this.prisma).emailJob.findMany({
      where: { id: { in: [...ids] } },
      orderBy: { createdAt: "asc" },
    });
  }

  /** One job; throws Prisma's not-found error (P2025) when it does not exist. */
  findByIdOrThrow(jobId: string, tx?: DbTransaction): Promise<EmailJob> {
    return (tx ?? this.prisma).emailJob.findUniqueOrThrow({
      where: { id: jobId },
    });
  }

  /** Marks the job "sent" by ses_smtp now, with the provider's message id (none when undefined), and ends its lease. */
  async markSent(jobId: string, providerMessageId?: string, tx?: DbTransaction): Promise<void> {
    await (tx ?? this.prisma).emailJob.update({
      where: { id: jobId },
      data: {
        status: "sent",
        sentAt: new Date(),
        provider: "ses_smtp",
        providerMessageId,
        claimedUntil: null,
      },
    });
  }

  /** Puts the job back to "pending", due at `nextAttemptAt`, with this try counted, and ends its lease. */
  async markForRetry(jobId: string, attempt: EmailJobAttempt, nextAttemptAt: Date, tx?: DbTransaction): Promise<void> {
    await (tx ?? this.prisma).emailJob.update({
      where: { id: jobId },
      data: {
        status: "pending",
        attempts: attempt.attempts,
        lastError: attempt.lastError,
        nextAttemptAt,
        claimedUntil: null,
      },
    });
  }

  /** Marks the job "failed" with this try counted, and ends its lease. */
  async markFailed(jobId: string, attempt: EmailJobAttempt, tx?: DbTransaction): Promise<void> {
    await (tx ?? this.prisma).emailJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        attempts: attempt.attempts,
        lastError: attempt.lastError,
        claimedUntil: null,
      },
    });
  }
}
