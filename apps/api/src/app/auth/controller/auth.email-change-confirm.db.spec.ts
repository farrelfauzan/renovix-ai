import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { ConfigService } from "@nestjs/config";
import type { LightMyRequestResponse } from "fastify";
import * as jwt from "jsonwebtoken";
import { AuthModule } from "../auth.module";
import { createAppLogger } from "../../../common/utils/create-app-logger";
import { EmailScheduler } from "../../email/scheduler/email.scheduler";
import { EmailJobService } from "../../email/service/email-job.service";
import { EmailJobRepository } from "../../email/repository/email-job.repository";
import type { EmailService } from "../../email/service/email.service";
import { EmailTemplateService } from "../../email/service/email-template.service";
import { BetterAuthTestApp, startBetterAuthApp } from "../../../../test/better-auth-app";
import { captureOutput } from "../../../../test/capture-output";
import { resetDatabase } from "../../../../test/test-database";

// RNX-345: the email-change mail links to the chat's confirm page, which calls Better Auth's verify-email with the
// signed-in session. Real Better Auth (lib/auth.ts) and the real AuthModule on the test database. Made-up email
// addresses, passwords and tokens only.
jest.mock("better-auth", () => require("../../../../test/real-better-auth").requireNative("better-auth"));
jest.mock("better-auth/adapters/prisma", () =>
  require("../../../../test/real-better-auth").requireNative("better-auth/adapters/prisma"),
);
jest.mock("../../../lib/auth", () => require("../../../../test/real-better-auth").loadLibAuth());

/** The chat origin the mail links to (made up; the hook reads APP_BASE_URL when it queues the mail). */
const APP_BASE_URL = "http://chat.rnx345.test";
process.env.APP_BASE_URL = APP_BASE_URL;
const PASSWORD = "rnx345-made-up-password";
/** A trusted origin in test (CORS_ORIGIN unset: the local origins); Better Auth checks it on a cookie POST. */
const CHAT_ORIGIN = "http://localhost:3000";
const OLD_EMAIL = "rnx345-old@renovix.test";
const NEW_EMAIL = "rnx345-new@renovix.test";

/** The name=value pairs of every cookie a response set. */
const cookiesOf = (res: LightMyRequestResponse): string => {
  const header = res.headers["set-cookie"];
  const lines = header === undefined ? [] : Array.isArray(header) ? header : [header];
  return lines.map((line) => line.split(";")[0]).join("; ");
};

describe("RNX-345: the email-change link opens the chat's confirm page (Fastify, real Better Auth, test database)", () => {
  let started: BetterAuthTestApp;
  let app: NestFastifyApplication;

  beforeAll(async () => {
    started = await startBetterAuthApp({ imports: [AuthModule] });
    app = started.app;
    app.useLogger(createAppLogger({ NODE_ENV: "development" }));
  });

  beforeEach(() => resetDatabase(started.prisma));

  afterAll(() => app?.close());

  const post = (url: string, payload: object, cookie?: string) =>
    app.inject({ method: "POST", url, payload, headers: cookie ? { cookie, origin: CHAT_ORIGIN } : {} });
  const get = (url: string, cookie?: string) => app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const signUp = (email: string) => post("/api/auth/better/sign-up/email", { email, password: PASSWORD, name: "RNX-345" });
  const signIn = async (email: string): Promise<string> =>
    cookiesOf(await post("/api/auth/better/sign-in/email", { email, password: PASSWORD }));
  /** Better Auth's verify-email with the token, as the chat's confirm page calls it (with `cookie`, if given). */
  const verifyEmail = (token: string, cookie?: string) =>
    get(`/api/auth/better/verify-email?token=${encodeURIComponent(token)}`, cookie);
  const emailOf = async (userId: string): Promise<string> =>
    (await started.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } })).email;
  const sessionCount = (userId: string): Promise<number> => started.prisma.session.count({ where: { userId } });
  const userIdOf = async (email: string): Promise<string> =>
    (await started.prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id;

  /** Sends the queued mails through EmailScheduler to a fake mailer; the mails it built. */
  const sendQueuedMails = async (): Promise<{ to: string; html: string; text: string }[]> => {
    const sent: { to: string; html: string; text: string }[] = [];
    const fakeMailer = { send: async (mail: { to: string; html: string; text: string }) => (sent.push(mail), { messageId: "rnx345-fake" }) };
    const noConfig = { get: (_key: string, fallback?: unknown) => fallback } as unknown as ConfigService;
    await new EmailScheduler(
      new EmailJobService(new EmailJobRepository(started.prisma)),
      fakeMailer as unknown as EmailService,
      new EmailTemplateService(noConfig),
    ).processEmailJobs();
    return sent;
  };

  /** The owner signs up, signs in and asks to change OLD_EMAIL to NEW_EMAIL; the owner's id, cookie and the mail's link. */
  const requestEmailChange = async (): Promise<{ userId: string; cookie: string; link: URL; mail: { html: string; text: string } }> => {
    await signUp(OLD_EMAIL);
    const cookie = await signIn(OLD_EMAIL);
    const requested = await post("/api/auth/better/change-email", { newEmail: NEW_EMAIL }, cookie);
    expect(requested.statusCode).toBe(200);
    const [mail] = await sendQueuedMails();
    const link = new URL(mail.text.match(/https?:\/\/\S+/)?.[0] ?? "");
    return { userId: await userIdOf(OLD_EMAIL), cookie, link, mail };
  };

  /** A change-email-verification token for OLD_EMAIL to NEW_EMAIL signed with `secret`, expiring at `exp` (seconds). */
  const signToken = (secret: string, exp: number): string =>
    jwt.sign({ email: OLD_EMAIL, updateTo: NEW_EMAIL, requestType: "change-email-verification", exp }, secret, { algorithm: "HS256" });

  it("AC1: the queued mail links to APP_BASE_URL's confirm page with the token, never to Better Auth's verify-email", async () => {
    const expectedPage = `${APP_BASE_URL}/settings/confirm-email`;

    const { link, mail } = await requestEmailChange();

    expect(`${link.origin}${link.pathname}`).toBe(expectedPage);
    expect(link.searchParams.get("token")).toEqual(expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/));
    expect(mail.html).toContain(`href="${link.href}"`);
    expect(mail.html).not.toContain("/api/auth/better/verify-email");
    expect(mail.text).not.toContain("/api/auth/better/verify-email");
  });

  it("AC2: a browser with no session that follows the mail's link gets no session, and the email is unchanged", async () => {
    const { userId, link } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await get(`${link.pathname}${link.search}`);

    expect(await sessionCount(userId)).toBe(sessionsBefore);
    expect(await emailOf(userId)).toBe(OLD_EMAIL);
    expect(await started.prisma.user.count({ where: { email: NEW_EMAIL } })).toBe(0);
    expect(cookiesOf(actualResponse)).not.toContain("session_token");
  });

  it("control (why the mail never links there): Better Auth's own verify-email, with the token and no session, signs the browser in and changes the email", async () => {
    const { userId, link } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await verifyEmail(link.searchParams.get("token") ?? "");

    expect(actualResponse.statusCode).toBe(200);
    expect(await sessionCount(userId)).toBe(sessionsBefore + 1);
    expect(await emailOf(userId)).toBe(NEW_EMAIL);
    expect(cookiesOf(actualResponse)).toContain("better-auth.session_token=");
  });

  it("AC3: signed in as the owner, verify-email with the token changes the email and creates no session", async () => {
    const { userId, cookie, link } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await verifyEmail(link.searchParams.get("token") ?? "", cookie);

    expect([actualResponse.statusCode, actualResponse.json().user.email]).toEqual([200, NEW_EMAIL]);
    expect(await emailOf(userId)).toBe(NEW_EMAIL);
    expect(await sessionCount(userId)).toBe(sessionsBefore);
    expect((await get("/api/auth/me", cookie)).json().email).toBe(NEW_EMAIL);
  });

  it("AC4: signed in as another user, verify-email is refused (INVALID_USER) and neither account changes", async () => {
    const { userId, link } = await requestEmailChange();
    await signUp("rnx345-other@renovix.test");
    const otherCookie = await signIn("rnx345-other@renovix.test");
    const otherId = await userIdOf("rnx345-other@renovix.test");
    const sessionsBefore = [await sessionCount(userId), await sessionCount(otherId)];

    const actualResponse = await verifyEmail(link.searchParams.get("token") ?? "", otherCookie);

    expect([actualResponse.statusCode, actualResponse.json().code]).toEqual([401, "INVALID_USER"]);
    expect([await emailOf(userId), await emailOf(otherId)]).toEqual([OLD_EMAIL, "rnx345-other@renovix.test"]);
    expect([await sessionCount(userId), await sessionCount(otherId)]).toEqual(sessionsBefore);
  });

  it.each([
    ["an expired token", "TOKEN_EXPIRED", () => signToken(process.env.BETTER_AUTH_SECRET ?? "", Math.floor(Date.now() / 1000) - 60)],
    ["a token signed with another secret", "INVALID_TOKEN", () => signToken("rnx345-not-the-secret", Math.floor(Date.now() / 1000) + 3600)],
    ["a token that is not a JWT", "INVALID_TOKEN", () => "rnx345-not-a-token"],
  ])("AC5: signed in as the owner, %s is refused (%s) and nothing changes", async (_name, expectedCode, makeToken) => {
    const { userId, cookie } = await requestEmailChange();
    const sessionsBefore = await sessionCount(userId);

    const actualResponse = await verifyEmail(makeToken(), cookie);

    expect([actualResponse.statusCode, actualResponse.json().code]).toEqual([401, expectedCode]);
    expect(await emailOf(userId)).toBe(OLD_EMAIL);
    expect(await sessionCount(userId)).toBe(sessionsBefore);
  });

  describe("AC6: the token never reaches the output (AppLogger at every level, stdout, stderr, console)", () => {
    /**
     * The whole flow while the output is captured: the change request, the mail, the link followed without a session,
     * another user's call, an expired token and the owner's call. `plant` runs inside the capture with the token (the
     * control). Returns the token and the captured lines that hold it.
     */
    const runCaptured = async (plant: (token: string) => void = () => undefined) => {
      const output = captureOutput();
      try {
        const { cookie, link } = await requestEmailChange();
        const token = link.searchParams.get("token") ?? "";
        await get(`${link.pathname}${link.search}`);
        await signUp("rnx345-other@renovix.test");
        await verifyEmail(token, await signIn("rnx345-other@renovix.test"));
        await verifyEmail(signToken(process.env.BETTER_AUTH_SECRET ?? "", Math.floor(Date.now() / 1000) - 60), cookie);
        await verifyEmail(token, cookie);
        plant(token);
        return { token, leaked: output.lines.filter((line) => line.includes(token)) };
      } finally {
        jest.restoreAllMocks();
      }
    };

    it("no line printed during the flow holds the token", async () => {
      const { token, leaked } = await runCaptured();

      expect(token.length).toBeGreaterThan(20);
      expect(leaked).toEqual([]);
    });

    it("control: a planted console.log(token) is caught", async () => {
      const { leaked } = await runCaptured((token) => console.log(`verify ${token}`));

      expect(leaked).toHaveLength(1);
    });
  });
});
