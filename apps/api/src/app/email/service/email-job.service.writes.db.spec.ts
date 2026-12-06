import { TestingModule } from "@nestjs/testing";
import { EmailJobService } from "./email-job.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { EMAIL_JOB_MAX_ATTEMPTS } from "../config/email-job-max-attempts";

const SECOND = 1000;
const FIRST_RETRY_DELAY_MS = 30 * SECOND;
const SECOND_RETRY_DELAY_MS = 120 * SECOND;

// RNX-142: the EmailJobService paths email-job.service.db.spec.ts does not cover (enqueue, the fields markSent writes,
// markFailed's backoff and its last attempt, a job that does not exist), on the test database, written before its
// queries moved into a repository and unchanged after it.
describe("EmailJobService writes (test database, RNX-142)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: EmailJobService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [EmailJobService] }));
    service = moduleRef.get(EmailJobService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  const findJob = (id: string) => prisma.emailJob.findUniqueOrThrow({ where: { id } });

  it("enqueue stores a pending job due now, with no attempt, and returns it", async () => {
    const before = Date.now();

    const actualJob = await service.enqueue({ type: "workspace_invite", recipientEmail: "invitee@example.test", payload: { workspaceName: "Team" } });
    const after = Date.now();

    expect(await findJob(actualJob.id)).toEqual(actualJob);
    expect(actualJob).toMatchObject({
      type: "workspace_invite", recipientEmail: "invitee@example.test", payload: { workspaceName: "Team" }, status: "pending", attempts: 0,
      lastError: null, sentAt: null, claimedUntil: null, provider: null, providerMessageId: null,
    });
    expect(actualJob.nextAttemptAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(actualJob.nextAttemptAt?.getTime()).toBeLessThanOrEqual(after);
  });

  it("markSent stores \"sent\", the send time, the provider ses_smtp and the message id; without a message id it stores none", async () => {
    const withId = await service.enqueue({ type: "workspace_invite", recipientEmail: "a@example.test", payload: {} });
    const withoutId = await service.enqueue({ type: "workspace_invite", recipientEmail: "b@example.test", payload: {} });
    const before = Date.now();

    await service.markSent(withId.id, "provider-message-7");
    await service.markSent(withoutId.id);
    const after = Date.now();

    const actualWithId = await findJob(withId.id);
    expect(actualWithId).toMatchObject({ status: "sent", provider: "ses_smtp", providerMessageId: "provider-message-7", claimedUntil: null, attempts: 0 });
    expect(actualWithId.sentAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(actualWithId.sentAt?.getTime()).toBeLessThanOrEqual(after);
    expect(await findJob(withoutId.id)).toMatchObject({ status: "sent", provider: "ses_smtp", providerMessageId: null });
  });

  it("markFailed with a retryable error retries after 30 s, then after 120 s, and fails on the last attempt", async () => {
    const job = await service.enqueue({ type: "workspace_invite", recipientEmail: "c@example.test", payload: {} });

    const beforeFirst = Date.now();
    await service.markFailed(job.id, "timeout 1", true);
    const afterFirst = Date.now();
    const actualFirst = await findJob(job.id);
    const beforeSecond = Date.now();
    await service.markFailed(job.id, "timeout 2", true);
    const afterSecond = Date.now();
    const actualSecond = await findJob(job.id);
    await service.markFailed(job.id, "timeout 3", true);
    const actualLast = await findJob(job.id);

    expect(actualFirst).toMatchObject({ status: "pending", attempts: 1, lastError: "timeout 1" });
    expect(actualFirst.nextAttemptAt?.getTime()).toBeGreaterThanOrEqual(beforeFirst + FIRST_RETRY_DELAY_MS);
    expect(actualFirst.nextAttemptAt?.getTime()).toBeLessThanOrEqual(afterFirst + FIRST_RETRY_DELAY_MS);
    expect(actualSecond).toMatchObject({ status: "pending", attempts: 2, lastError: "timeout 2" });
    expect(actualSecond.nextAttemptAt?.getTime()).toBeGreaterThanOrEqual(beforeSecond + SECOND_RETRY_DELAY_MS);
    expect(actualSecond.nextAttemptAt?.getTime()).toBeLessThanOrEqual(afterSecond + SECOND_RETRY_DELAY_MS);
    expect(actualLast).toMatchObject({ status: "failed", attempts: EMAIL_JOB_MAX_ATTEMPTS, lastError: "timeout 3", claimedUntil: null });
    expect(actualLast.nextAttemptAt).toEqual(actualSecond.nextAttemptAt);
  });

  it("markFailed with an error that is not retryable fails the job at once and keeps its due time", async () => {
    const job = await service.enqueue({ type: "workspace_invite", recipientEmail: "d@example.test", payload: {} });

    await service.markFailed(job.id, "mailbox unavailable", false);

    expect(await findJob(job.id)).toMatchObject({ status: "failed", attempts: 1, lastError: "mailbox unavailable", nextAttemptAt: job.nextAttemptAt });
  });

  it("markFailed of a job that does not exist rejects and writes nothing", async () => {
    await expect(service.markFailed("no-such-job", "timeout", true)).rejects.toThrow();
    expect(await prisma.emailJob.count()).toBe(0);
  });
});
