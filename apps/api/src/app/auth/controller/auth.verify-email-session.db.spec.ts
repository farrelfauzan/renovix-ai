import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ConfigService } from "@nestjs/config";
import type { LightMyRequestResponse } from "fastify";
import { AuthModule } from "../auth.module";
import { VERIFY_EMAIL_REFUSALS } from "../config/verify-email-refusals";
import { EmailScheduler } from "../../email/scheduler/email.scheduler";
import { EmailJobService } from "../../email/service/email-job.service";
import { EmailJobRepository } from "../../email/repository/email-job.repository";
import type { EmailService } from "../../email/service/email.service";
import { EmailTemplateService } from "../../email/service/email-template.service";
import { BetterAuthTestApp, startBetterAuthApp } from "../../../../test/better-auth-app";
import { resetDatabase } from "../../../../test/test-database";

// RNX-453: Better Auth's verify-email needs a session of the user the token was issued for (lib/auth's before hook).
// Real Better Auth (lib/auth.ts) and the real AuthModule on the test database; the flow and helpers are RNX-345's
// (auth.email-change-confirm.db.spec.ts). Made-up email addresses and passwords only.
jest.mock("better-auth", () => require("../../../../test/real-better-auth").requireNative("better-auth"));
jest.mock("better-auth/adapters/prisma", () =>
  require("../../../../test/real-better-auth").requireNative("better-auth/adapters/prisma"),
);
jest.mock("../../../lib/auth", () => require("../../../../test/real-better-auth").loadLibAuth());

process.env.APP_BASE_URL = "http://chat.rnx453.test";
const PASSWORD = "rnx453-made-up-password";
/** A trusted origin in test (CORS_ORIGIN unset: the local origins); Better Auth checks it on a cookie POST. */
const CHAT_ORIGIN = "http://localhost:3000";
const OLD_EMAIL = "rnx453-old@renovix.test";
const NEW_EMAIL = "rnx453-new@renovix.test";
const OTHER_EMAIL = "rnx453-other@renovix.test";

/** The name=value pairs of every cookie a response set. */
const cookiesOf = (res: LightMyRequestResponse): string => {
  const header = res.headers["set-cookie"];
  const lines = header === undefined ? [] : Array.isArray(header) ? header : [header];
  return lines.map((line) => line.split(";")[0]).join("; ");
};

describe("RNX-453: verify-email needs the token user's session (Fastify, real Better Auth, test database)", () => {
  let started: BetterAuthTestApp;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    started = await startBetterAuthApp({ imports: [AuthModule] });
    app = started.app;
  });

  beforeEach(() => resetDatabase(started.prisma));

  afterAll(() => app?.close());

  const post = (url: string, payload: object, cookie?: string) =>
    app.inject({ method: "POST", url, payload, headers: cookie ? { cookie, origin: CHAT_ORIGIN } : {} });
  const signUp = (email: string) => post("/api/auth/better/sign-up/email", { email, password: PASSWORD, name: "RNX-453" });
  const signIn = async (email: string): Promise<string> =>
    cookiesOf(await post("/api/auth/better/sign-in/email", { email, password: PASSWORD }));
  /** Better Auth's verify-email with the token, as the chat's confirm page calls it (with `cookie`, if given). */
  const verifyEmail = (token: string, cookie?: string) =>
    app.inject({ method: "GET", url: `/api/auth/better/verify-email?token=${encodeURIComponent(token)}`, headers: cookie ? { cookie } : {} });
  const emailOf = async (userId: string): Promise<string> =>
    (await started.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })).email;
  const sessionCount = (userId: string): Promise<number> => started.prisma.session.count({ where: { userId } });
  const userIdOf = async (email: string): Promise<string> =>
    (await started.prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id;

  /** Sends the queued mails through EmailScheduler to a fake mailer; the mails it built. */
  const sendQueuedMails = async (): Promise<{ text: string }[]> => {
    const sent: { text: string }[] = [];
    const fakeMailer = { send: async (mail: { text: string }) => (sent.push(mail), { messageId: "rnx453-fake" }) };
    const noConfig = { get: (_key: string, fallback?: unknown) => fallback } as unknown as ConfigService;
    await new EmailScheduler(
      new EmailJobService(new EmailJobRepository(started.prisma)),
      fakeMailer as unknown as EmailService,
      new EmailTemplateService(noConfig),
    ).processEmailJobs();
    return sent;
  };

  /** The owner signs up, signs in and asks to change OLD_EMAIL to NEW_EMAIL; the owner's id, cookie and the mail's token. */
  const requestEmailChange = async (): Promise<{ userId: string; cookie: string; token: string }> => {
    await signUp(OLD_EMAIL);
    const cookie = await signIn(OLD_EMAIL);
    const requested = await post("/api/auth/better/change-email", { newEmail: NEW_EMAIL }, cookie);
    expect(requested.statusCode).toBe(200);
    const [mail] = await sendQueuedMails();
    const token = new URL(mail.text.match(/https?:\/\/\S+/)?.[0] ?? "").searchParams.get("token") ?? "";
    return { userId: await userIdOf(OLD_EMAIL), cookie, token };
  };

  it("AC1: a valid email-change token and no session is refused: no email change, no session row, no session cookie", async () => {
    const { userId, token } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await verifyEmail(token);

    expect([actualResponse.statusCode, actualResponse.json().code]).toEqual([401, VERIFY_EMAIL_REFUSALS.noSession.code]);
    expect(await emailOf(userId)).toBe(OLD_EMAIL);
    expect(await started.prisma.user.count({ where: { email: NEW_EMAIL } })).toBe(0);
    expect(await sessionCount(userId)).toBe(sessionsBefore);
    expect(cookiesOf(actualResponse)).not.toContain("session_token");
  });

  it("AC2: the same token with the owner's session (as the confirm page sends it) confirms the change with the same session count", async () => {
    const { userId, cookie, token } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await verifyEmail(token, cookie);

    expect([actualResponse.statusCode, actualResponse.json().user?.email]).toEqual([200, NEW_EMAIL]);
    expect(await emailOf(userId)).toBe(NEW_EMAIL);
    expect(await sessionCount(userId)).toBe(sessionsBefore);
  });

  it("AC3: user A's token with user B's session is refused by the hook (before Better Auth's INVALID_USER) and neither account changes", async () => {
    const { userId, token } = await requestEmailChange();
    await signUp(OTHER_EMAIL);
    const otherCookie = await signIn(OTHER_EMAIL);
    const otherId = await userIdOf(OTHER_EMAIL);
    const sessionsBefore = [await sessionCount(userId), await sessionCount(otherId)];

    const actualResponse = await verifyEmail(token, otherCookie);

    expect([actualResponse.statusCode, actualResponse.json()]).toEqual([401, VERIFY_EMAIL_REFUSALS.otherUser]);
    expect([await emailOf(userId), await emailOf(otherId)]).toEqual([OLD_EMAIL, OTHER_EMAIL]);
    expect([await sessionCount(userId), await sessionCount(otherId)]).toEqual(sessionsBefore);
  });
});
